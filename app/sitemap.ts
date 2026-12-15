import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { HTML_LANG, PUBLIC_LOCALES } from "@/lib/i18n/locales";
import { localePath } from "@/lib/i18n/paths";
import { getCategoryTree, getPublishedProducts } from "@/lib/queries/public";
import { siteUrl } from "@/lib/site-url";

/**
 * Every indexable public page in every public language, each with its hreflang alternates.
 * Only published products that are already on sale are listed (hidden ones are noindex).
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Built per request: the cached queries below are what keeps it cheap, and new products show up at once.
  await connection();
  const base = siteUrl();
  const [products, tree] = await Promise.all([getPublishedProducts(), getCategoryTree()]);

  const pages: { path: string; lastModified?: Date }[] = [
    { path: "/" },
    { path: "/products" },
    { path: "/about" },
    ...tree.flatMap((c) => [c, ...c.children]).map((c) => ({ path: `/categories/${c.slug}` })),
    ...products.map((p) => ({ path: `/products/${p.slug}`, lastModified: p.updatedAt })),
  ];

  return pages.flatMap(({ path, lastModified }) => {
    const languages = Object.fromEntries(PUBLIC_LOCALES.map((l) => [HTML_LANG[l], `${base}${localePath(l, path)}`]));
    return PUBLIC_LOCALES.map((locale) => ({
      url: `${base}${localePath(locale, path)}`,
      lastModified,
      alternates: { languages },
    }));
  });
}
