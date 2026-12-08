import { LOCALES, type Locale, type LocalizedText } from "@/lib/i18n/locales";

/** The per-locale texts of a product that are checked for completeness. */
export const TRANSLATION_FIELDS = ["name", "summary", "description"] as const;
export type TranslationField = (typeof TRANSLATION_FIELDS)[number];

/** complete: nothing missing / partial: something entered, something missing / empty: nothing entered */
export type TranslationState = "complete" | "partial" | "empty";

export type LocaleTranslation = {
  locale: Locale;
  state: TranslationState;
  missing: TranslationField[];
};

type TranslatableProduct = {
  name: LocalizedText | null;
  summary: LocalizedText | null;
  description: LocalizedText | null;
};

/** True when a plain or rich text value has something to show (an empty `<p></p>` does not count, an image does). */
export function hasText(value: string | null | undefined): boolean {
  if (!value) return false;
  if (/<(img|iframe|video)\b/i.test(value)) return true;
  return (
    value
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ")
      .trim().length > 0
  );
}

/**
 * What each language of a product still lacks.
 * The name and the description are expected in every language. The summary is optional,
 * so it only counts as missing when another language has one.
 */
export function translationStatus(product: TranslatableProduct): LocaleTranslation[] {
  const summaryExpected = LOCALES.some((l) => hasText(product.summary?.[l]));
  return LOCALES.map((locale) => {
    const filled: Record<TranslationField, boolean> = {
      name: hasText(product.name?.[locale]),
      summary: hasText(product.summary?.[locale]),
      description: hasText(product.description?.[locale]),
    };
    const missing = TRANSLATION_FIELDS.filter((f) => !filled[f] && (f !== "summary" || summaryExpected));
    const state: TranslationState = !missing.length ? "complete" : Object.values(filled).some(Boolean) ? "partial" : "empty";
    return { locale, state, missing };
  });
}

/** Value of the list filter: every product, any language incomplete, or one language incomplete. */
export type TranslationFilter = "all" | "any" | Locale;

export function parseTranslationFilter(value: string | undefined): TranslationFilter {
  return value === "any" || (LOCALES as readonly string[]).includes(value ?? "") ? (value as TranslationFilter) : "all";
}

export function matchesTranslationFilter(status: LocaleTranslation[], filter: TranslationFilter): boolean {
  if (filter === "all") return true;
  return status.some((s) => s.state !== "complete" && (filter === "any" || s.locale === filter));
}
