/**
 * Excel import of products: the layout of the sheet and how a row becomes a product.
 * Pure functions, no server / drizzle imports: the import screen (client) parses and previews with them,
 * and actions/product-import.ts uses the same types.
 *
 * Layout (first sheet, columns A–S, rows 1–2 are headings):
 *   A 序 · B 分類 · C 品項 · D 分工 (not imported)
 *   E–G  中文   品名 / 簡介 / 內文        (category name of this language: B)
 *   H–K  德文   分類 / 品名 / 簡介 / 內文
 *   L–O  英文   分類 / 品名 / 簡介 / 內文
 *   P–S  簡中   分類 / 品名 / 簡介 / 內文
 */
import { LOCALES, type Locale, type LocalizedText } from "@/lib/i18n/locales";
import { PRODUCT_LIMITS } from "@/lib/validation/product";

/** 0-based column index of each field, per language */
const LOCALE_COLUMNS: Record<Locale, { category: number; name: number; summary: number; description: number }> = {
  "zh-TW": { category: 1, name: 4, summary: 5, description: 6 },
  de: { category: 7, name: 8, summary: 9, description: 10 },
  en: { category: 11, name: 12, summary: 13, description: 14 },
  "zh-CN": { category: 15, name: 16, summary: 17, description: 18 },
};
const SEQ_COLUMN = 0;
const ITEM_NAME_COLUMN = 2;
/** Column S: nothing to the right of it is read */
const LAST_COLUMN = 18;
const HEADING_ROWS = 2;

/** The two heading rows of the sheet (columns A–S). The export writes them, the import checks row 2. */
export const SHEET_HEADINGS: string[][] = [
  ["", "", "", "", "中文", "", "", "", "德文", "", "", "", "英文", "", "", "", "簡中"],
  ["序", "分類", "品項", "分工", "品名", "商品介紹(簡介)", "商品介紹(內文)", "分類", "品名", "商品介紹(簡介)", "商品介紹(內文)", "分類", "品名", "商品介紹(簡介)", "商品介紹(內文)", "分類", "品名", "商品介紹(簡介)", "商品介紹(內文)"],
];

/** Column widths of the exported sheet, in characters (A–S). */
export const SHEET_COLUMN_WIDTHS = [5, 16, 30, 6, 28, 36, 60, 16, 28, 36, 60, 16, 28, 36, 60, 16, 28, 36, 60];

export const IMPORT_LIMITS = { name: 500, summary: PRODUCT_LIMITS.summary, description: 50_000, category: 200, rows: 2000 } as const;

/** Rows sent to the server per request (keeps each request small and gives a progress bar). */
export const IMPORT_CHUNK_SIZE = 10;

export type ImportRow = {
  /** Row number in the Excel sheet (1-based, as Excel shows it) */
  line: number;
  itemName: string;
  /** Taken from the item name ("… 30ml" → "30ml"); empty when it has none */
  volume: string;
  /** Category name per language (the Traditional Chinese one is what an existing category is matched by) */
  category: LocalizedText;
  name: LocalizedText;
  /** Plain text, line breaks kept */
  summary: LocalizedText;
  /** Plain text as typed in the cell; turned into HTML on the server */
  description: LocalizedText;
};

export type ImportSkipReason = "noName" | "noItemName" | "duplicate" | "tooLong";
export type ImportSkipped = { line: number; itemName: string; name: string; reason: ImportSkipReason };

export type ParsedSheet =
  | { ok: true; rows: ImportRow[]; skipped: ImportSkipped[] }
  | { ok: false; error: "format" | "empty" };

/** Cell → text: line endings unified, non-breaking spaces turned into spaces, trimmed. */
function cellText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : String(value);
  if (value instanceof Date) return "";
  return String(value)
    .replace(/\r\n?/g, "\n")
    .replace(/[ 　]/g, " ")
    .trim();
}

/** Names are one line: a line break typed inside the cell becomes a space. */
const singleLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Line breaks are kept, trailing spaces of each line and runs of empty lines are tidied. */
const multiLine = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/**
 * "webner玫瑰精油原液 30ml" → "30ml", "… 5ml*3/盒" → "5ml*3/盒", "… 3ml-3入(含木盒塑封)" → "3ml-3入".
 * Empty when the item name carries no amount.
 */
export function extractVolume(itemName: string): string {
  const match = /(\d+(?:\.\d+)?)\s*(ml|g|kg|l)(?![a-z])(\s*[*x×]\s*\d+(?:\s*\/\s*[^\s()（）]+)?|\s*-\s*\d+\s*入)?/i.exec(itemName);
  if (!match) return "";
  const unit = match[2].toLowerCase();
  return `${match[1]}${unit === "l" ? "L" : unit}${(match[3] ?? "").replace(/\s+/g, "")}`;
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Plain text of a cell → the HTML the rich text editor stores: an empty line starts a paragraph, a line break stays a line break. */
export function descriptionToHtml(text: string): string {
  return multiLine(text)
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map(
      (paragraph) =>
        `<p>${paragraph
          .split("\n")
          .map((line) => escapeHtml(line.trim()))
          .join("<br>")}</p>`,
    )
    .join("");
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/**
 * The HTML of a description → the plain text of a cell, the reverse of `descriptionToHtml`:
 * a paragraph (heading, list, quote) becomes a block separated by an empty line, `<br>` a line break,
 * list items get "・". Formatting, links and images do not fit in a cell and are left out —
 * which is why the import keeps the stored HTML when a cell still reads the same (see `sameDescription`).
 */
export function descriptionToText(html: string): string {
  const text = html
    .replace(/\r?\n/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    // The editor wraps the text of a list item in a paragraph: one line per item, not one block.
    .replace(/(<li[^>]*>)\s*<p[^>]*>/gi, "$1")
    .replace(/<\/p>\s*<\/li>/gi, "</li>")
    .replace(/<li[^>]*>/gi, "・")
    .replace(/<\/li>/gi, "\n")
    .replace(/<\/(p|h[1-6]|ul|ol|blockquote|div|pre|table|tr)>/gi, "\n\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
      const point = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    });
  // The same tidying a cell gets when it is read, so an untouched cell compares equal.
  return multiLine(
    cellText(text)
      .split("\n")
      .map((line) => line.trim())
      .join("\n"),
  );
}

/** True when the text of a cell is what the export wrote for this HTML: the cell was not edited, the HTML stays. */
export function sameDescription(cell: string, html: string | null | undefined): boolean {
  return Boolean(html) && descriptionToText(html as string) === descriptionToText(descriptionToHtml(cell));
}

export type ExportProduct = {
  itemName: string | null;
  name: LocalizedText | null;
  summary: LocalizedText | null;
  /** HTML per language */
  description: LocalizedText | null;
  /** Names of the main category (first one), empty when the product has none */
  category: LocalizedText | null;
};

/** Products → the cells of the sheet (headings included), in the layout the import reads. */
export function buildProductSheet(items: ExportProduct[]): string[][] {
  const rows = items.map((item, index) => {
    const row: string[] = Array.from({ length: LAST_COLUMN + 1 }, () => "");
    row[SEQ_COLUMN] = String(index + 1);
    row[ITEM_NAME_COLUMN] = item.itemName ?? "";
    for (const locale of LOCALES) {
      const columns = LOCALE_COLUMNS[locale];
      row[columns.category] = item.category?.[locale] ?? "";
      row[columns.name] = item.name?.[locale] ?? "";
      row[columns.summary] = item.summary?.[locale] ?? "";
      row[columns.description] = descriptionToText(item.description?.[locale] ?? "");
    }
    return row;
  });
  return [...SHEET_HEADINGS, ...rows];
}

function localized(row: unknown[], field: "category" | "name" | "summary" | "description"): LocalizedText {
  const out: LocalizedText = {};
  for (const locale of LOCALES) {
    const raw = cellText(row[LOCALE_COLUMNS[locale][field]]);
    const text = field === "name" || field === "category" ? singleLine(raw) : multiLine(raw);
    if (text) out[locale] = text;
  }
  return out;
}

const tooLong = (text: LocalizedText, max: number) => LOCALES.some((l) => (text[l] ?? "").length > max);

/**
 * Turns the cells of the first sheet into product rows. Rows that cannot become a product (no name in any
 * language, no item name, an item name used twice, a text over its limit) are returned in `skipped` with the reason.
 */
export function parseProductSheet(sheet: unknown[][]): ParsedSheet {
  const heading = sheet[HEADING_ROWS - 1] ?? [];
  const headingOk =
    cellText(heading[ITEM_NAME_COLUMN]).includes("品項") && LOCALES.every((l) => cellText(heading[LOCALE_COLUMNS[l].name]).includes("品名"));
  if (!headingOk) return { ok: false, error: "format" };

  const rows: ImportRow[] = [];
  const skipped: ImportSkipped[] = [];
  const seen = new Set<string>();

  sheet.slice(HEADING_ROWS, HEADING_ROWS + IMPORT_LIMITS.rows).forEach((cells, index) => {
    const row = (cells ?? []).slice(0, LAST_COLUMN + 1);
    // The running number alone (column A) does not make a row: sheets are often numbered ahead.
    if (!row.some((cell, column) => column !== SEQ_COLUMN && cellText(cell))) return;

    const line = index + HEADING_ROWS + 1;
    const itemName = singleLine(cellText(row[ITEM_NAME_COLUMN]));
    const name = localized(row, "name");
    const summary = localized(row, "summary");
    const description = localized(row, "description");
    const category = localized(row, "category");
    const skip = (reason: ImportSkipReason) =>
      skipped.push({ line, itemName, name: name["zh-TW"] ?? name.de ?? name.en ?? name["zh-CN"] ?? "", reason });

    if (!LOCALES.some((l) => name[l])) return skip("noName");
    if (!itemName) return skip("noItemName");
    if (seen.has(itemName)) return skip("duplicate");
    if (
      itemName.length > PRODUCT_LIMITS.itemName ||
      tooLong(name, IMPORT_LIMITS.name) ||
      tooLong(summary, IMPORT_LIMITS.summary) ||
      tooLong(description, IMPORT_LIMITS.description) ||
      tooLong(category, IMPORT_LIMITS.category)
    ) {
      return skip("tooLong");
    }
    seen.add(itemName);
    rows.push({ line, itemName, volume: extractVolume(itemName), category, name, summary, description });
  });

  if (!rows.length && !skipped.length) return { ok: false, error: "empty" };
  return { ok: true, rows, skipped };
}
