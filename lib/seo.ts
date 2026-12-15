import "server-only";
import type { Metadata } from "next";
import { DEFAULT_LOCALE, HTML_LANG, PUBLIC_LOCALES, type Locale } from "@/lib/i18n/locales";
import { localePath } from "@/lib/i18n/paths";
import { getDictionary } from "@/lib/i18n/public";
import { imageSrc } from "@/lib/media-src";
import { getPublicSettings } from "@/lib/queries/public";

/** Open Graph locale codes (language_TERRITORY). */
const OG_LOCALE: Record<Locale, string> = { de: "de_DE", en: "en_US", "zh-TW": "zh_TW", "zh-CN": "zh_CN" };

/** Used for link previews when neither the page nor the settings have a picture. */
const FALLBACK_IMAGE = "/icon.png";

/**
 * hreflang map of one page: every public language plus `x-default` (the default language).
 * Paths are relative; `metadataBase` (locale layout) turns them into absolute URLs.
 */
export function languageAlternates(path = "/"): Record<string, string> {
  return {
    ...Object.fromEntries(PUBLIC_LOCALES.map((l) => [HTML_LANG[l], localePath(l, path)])),
    "x-default": localePath(DEFAULT_LOCALE, path),
  };
}

/**
 * Metadata every indexable public page returns from `generateMetadata`: canonical URL, hreflang,
 * Open Graph and Twitter card. `path` is the page path without the locale ("/", "/products", …).
 *
 * Without `title` the page keeps the default title of the layout (site name – tagline).
 * `image` is the picture for link previews; without it the home hero photo is used, then the built-in icon.
 * Pages that must not be indexed pass `noindex` and get no canonical and no hreflang.
 */
export async function pageMetadata({
  locale,
  path = "/",
  title,
  description,
  image,
  noindex = false,
}: {
  locale: Locale;
  path?: string;
  title?: string;
  description?: string;
  image?: string | null;
  noindex?: boolean;
}): Promise<Metadata> {
  const d = getDictionary(locale);
  const { siteName, heroImageUrl } = await getPublicSettings();
  const fullTitle = title ? `${title} | ${siteName}` : `${siteName} – ${d.meta.tagline}`;
  const text = description || d.meta.description;
  const picture = image || heroImageUrl || null;
  const images = [{ url: picture ? imageSrc(picture) : FALLBACK_IMAGE }];

  return {
    ...(title ? { title } : {}),
    description: text,
    ...(noindex
      ? { robots: { index: false, follow: false } }
      : { alternates: { canonical: localePath(locale, path), languages: languageAlternates(path) } }),
    openGraph: {
      type: "website",
      siteName,
      title: fullTitle,
      description: text,
      url: localePath(locale, path),
      locale: OG_LOCALE[locale],
      alternateLocale: PUBLIC_LOCALES.filter((l) => l !== locale).map((l) => OG_LOCALE[l]),
      images,
    },
    twitter: {
      // The built-in icon is square and small, so it gets the compact card.
      card: picture ? "summary_large_image" : "summary",
      title: fullTitle,
      description: text,
      images: images.map((i) => i.url),
    },
  };
}
