"use server";

import { asc, eq, sql } from "drizzle-orm";
import { revalidatePath, updateTag } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { categories, productCategories, products } from "@/db/schema";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import { requireAdmin } from "@/lib/auth/guard";
import { CACHE_TAGS } from "@/lib/cache-tags";
import { categorySnapshot, diffSnapshots, historyLabel, productSnapshot, recordHistory } from "@/lib/history-log";
import { t } from "@/lib/i18n/admin";
import { LOCALES, type LocalizedText } from "@/lib/i18n/locales";
import { descriptionToHtml, IMPORT_CHUNK_SIZE, IMPORT_LIMITS, sameDescription, type ImportRow } from "@/lib/product-import";
import { slugFromName, slugify } from "@/lib/slug";
import { compactLocalized, hasAnyText } from "@/lib/validation/localized";
import { PRODUCT_LIMITS } from "@/lib/validation/product";

const PATH = "/management/products";

const localizedSchema = (max: number) =>
  z
    .object({
      de: z.string().max(max).optional(),
      en: z.string().max(max).optional(),
      "zh-TW": z.string().max(max).optional(),
      "zh-CN": z.string().max(max).optional(),
    })
    .transform((value): LocalizedText => compactLocalized(value));

const rowSchema = z.object({
  line: z.number().int().min(1),
  itemName: z.string().trim().min(1).max(PRODUCT_LIMITS.itemName),
  volume: z.string().trim().max(100),
  category: localizedSchema(IMPORT_LIMITS.category),
  name: localizedSchema(IMPORT_LIMITS.name).refine(hasAnyText),
  summary: localizedSchema(IMPORT_LIMITS.summary),
  description: localizedSchema(IMPORT_LIMITS.description),
});

type ProductRef = { id: string; name: LocalizedText; itemName: string | null };

/**
 * The registered product a sheet row stands for: the one with the same item name; failing that, a product
 * without an item name whose Traditional Chinese name is the same (registered by hand before the first import).
 */
function findExisting(all: ProductRef[], row: { itemName: string; name: LocalizedText }): ProductRef | null {
  const byItemName = all.find((p) => p.itemName === row.itemName);
  if (byItemName) return byItemName;
  const zh = row.name["zh-TW"];
  if (!zh) return null;
  const sameName = all.filter((p) => !p.itemName && p.name["zh-TW"]?.trim() === zh);
  return sameName.length === 1 ? sameName[0] : null;
}

const loadProductRefs = () => db.select({ id: products.id, name: products.name, itemName: products.itemName }).from(products);

type CategoryRef = { id: string; parentId: string | null; name: LocalizedText };
const loadCategoryRefs = (): Promise<CategoryRef[]> =>
  db
    .select({ id: categories.id, parentId: categories.parentId, name: categories.name })
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.createdAt));

/** A category is recognised by its Traditional Chinese name (top-level ones first when a name is used twice). */
function findCategory(all: CategoryRef[], name: LocalizedText): CategoryRef | null {
  const zh = name["zh-TW"];
  if (!zh) return null;
  const hits = all.filter((c) => c.name["zh-TW"]?.trim() === zh);
  return hits.find((c) => !c.parentId) ?? hits[0] ?? null;
}

export type ImportCheck = {
  /** Item name → the product that a row with it would update */
  existing: Record<string, { id: string; label: string }>;
  /** Traditional Chinese category names in the sheet that do not exist yet (they are created by the import) */
  newCategories: string[];
};

/** Preview: which rows update a registered product and which categories would be created. Changes nothing. */
export async function checkProductImport(input: {
  items: { itemName: string; nameZh: string }[];
  categories: string[];
}): Promise<ActionResult<ImportCheck>> {
  await requireAdmin();
  const parsed = z
    .object({
      items: z.array(z.object({ itemName: z.string().max(PRODUCT_LIMITS.itemName), nameZh: z.string().max(IMPORT_LIMITS.name) })).max(IMPORT_LIMITS.rows),
      categories: z.array(z.string().max(IMPORT_LIMITS.category)).max(IMPORT_LIMITS.rows),
    })
    .safeParse(input);
  if (!parsed.success) return fail(t.common.somethingWentWrong);

  const [allProducts, allCategories] = await Promise.all([loadProductRefs(), loadCategoryRefs()]);
  const existing: ImportCheck["existing"] = {};
  for (const item of parsed.data.items) {
    const hit = findExisting(allProducts, { itemName: item.itemName, name: { "zh-TW": item.nameZh || undefined } });
    if (hit) existing[item.itemName] = { id: hit.id, label: historyLabel(hit.name) };
  }
  const newCategories = [...new Set(parsed.data.categories.map((c) => c.trim()).filter(Boolean))].filter(
    (name) => !findCategory(allCategories, { "zh-TW": name }),
  );
  return ok({ existing, newCategories });
}

function uniqueSlug(base: string, taken: Set<string>, volume: string): string {
  if (!taken.has(base)) return base;
  // Two sizes of one product share their names: tell them apart by the size.
  const withVolume = volume ? `${base.slice(0, 80 - 1 - slugify(volume).length)}-${slugify(volume)}` : "";
  if (withVolume && slugify(volume) && !taken.has(withVolume)) return withVolume;
  for (let n = 2; ; n++) {
    const candidate = `${base.slice(0, 76)}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export type ImportRowResult = {
  line: number;
  status: "created" | "updated" | "unchanged" | "failed";
  id?: string;
};

/**
 * Registers one batch of sheet rows (the screen sends the file in batches of IMPORT_CHUNK_SIZE).
 * New products are created as drafts at the end of the list, in the order of the sheet. A registered product is
 * updated: a filled cell replaces the text, an empty cell leaves it; images, videos, status, links stay as they are.
 */
export async function importProducts(input: { rows: ImportRow[] }): Promise<ActionResult<ImportRowResult[]>> {
  const me = await requireAdmin();
  const parsed = z.object({ rows: z.array(z.unknown()).min(1).max(IMPORT_CHUNK_SIZE) }).safeParse(input);
  if (!parsed.success) return fail(t.common.somethingWentWrong);

  const [allProducts, slugRows] = await Promise.all([loadProductRefs(), db.select({ slug: products.slug }).from(products)]);
  let allCategories = await loadCategoryRefs();
  const takenSlugs = new Set(slugRows.map((r) => r.slug));
  const categorySlugs = new Set((await db.select({ slug: categories.slug }).from(categories)).map((r) => r.slug));
  const results: ImportRowResult[] = [];
  let categoriesChanged = false;

  for (const raw of parsed.data.rows) {
    const line = typeof (raw as { line?: unknown })?.line === "number" ? (raw as { line: number }).line : 0;
    const checked = rowSchema.safeParse(raw);
    if (!checked.success) {
      results.push({ line, status: "failed" });
      continue;
    }
    const row = checked.data;

    try {
      // ---- category: the one with this name, created when it does not exist yet
      let category = findCategory(allCategories, row.category);
      if (!category && hasAnyText(row.category) && row.category["zh-TW"]) {
        const slug = uniqueSlug(slugFromName(row.category, "category"), categorySlugs, "");
        const [last] = await db
          .select({ max: sql<number>`coalesce(max(${categories.sortOrder}), -1)` })
          .from(categories)
          .where(sql`${categories.parentId} is null`);
        const [created] = await db
          .insert(categories)
          .values({ name: row.category, slug, parentId: null, sortOrder: Number(last?.max ?? -1) + 1 })
          .returning({ id: categories.id });
        categorySlugs.add(slug);
        categoriesChanged = true;
        const snapshot = await categorySnapshot(created.id);
        await recordHistory({
          action: "category.create",
          actor: me,
          target: { type: "category", id: created.id, label: snapshot?.label ?? historyLabel(row.category) },
          changes: diffSnapshots({}, snapshot?.snapshot ?? {}),
        });
        allCategories = await loadCategoryRefs();
        category = allCategories.find((c) => c.id === created.id) ?? null;
      }

      const description: LocalizedText = {};
      for (const l of LOCALES) if (row.description[l]) description[l] = descriptionToHtml(row.description[l] as string);

      const existing = findExisting(allProducts, row);
      if (existing) {
        // ---- update: filled cells replace, empty cells keep what is there
        const before = await productSnapshot(existing.id);
        const current = await db.query.products.findFirst({
          where: eq(products.id, existing.id),
          with: { categories: { orderBy: [asc(productCategories.sortOrder)] } },
        });
        if (!current) throw new Error("product disappeared");
        // A cell that still reads like the stored description (a sheet exported from here and not edited in that cell)
        // must not replace it: the cell is plain text, the stored HTML may carry formatting, links and images.
        for (const l of LOCALES) {
          if (row.description[l] && sameDescription(row.description[l] as string, current.description?.[l])) delete description[l];
        }

        await db.transaction(async (tx) => {
          await tx
            .update(products)
            .set({
              itemName: row.itemName,
              name: { ...current.name, ...row.name },
              summary: { ...current.summary, ...row.summary },
              description: { ...current.description, ...description },
              ...(row.volume ? { volume: row.volume } : {}),
            })
            .where(eq(products.id, existing.id));

          // The category of the sheet is added in front unless the product already sits in it or in one of its sub-categories
          // (someone has filed it more precisely by hand: leave that alone).
          if (category) {
            const own = new Set(current.categories.map((c) => c.categoryId));
            const family = new Set([category.id, ...allCategories.filter((c) => c.parentId === category.id).map((c) => c.id)]);
            if (![...own].some((id) => family.has(id))) {
              await tx
                .update(productCategories)
                .set({ sortOrder: sql`${productCategories.sortOrder} + 1` })
                .where(eq(productCategories.productId, existing.id));
              await tx.insert(productCategories).values({ productId: existing.id, categoryId: category.id, sortOrder: 0 });
            }
          }
        });
        existing.itemName = row.itemName;

        const after = await productSnapshot(existing.id);
        const changes = diffSnapshots(before?.snapshot ?? {}, after?.snapshot ?? {});
        if (changes.length) {
          await recordHistory({
            action: "product.update",
            actor: me,
            target: { type: "product", id: existing.id, label: after?.label ?? historyLabel(row.name) },
            changes,
          });
          updateTag(CACHE_TAGS.product(existing.id));
        }
        results.push({ line: row.line, status: changes.length ? "updated" : "unchanged", id: existing.id });
        continue;
      }

      // ---- new product: a draft at the end of the list
      const slug = uniqueSlug(slugFromName(row.name, "product"), takenSlugs, row.volume);
      const id = await db.transaction(async (tx) => {
        const [last] = await tx.select({ max: sql<number>`coalesce(max(${products.sortOrder}), -1)` }).from(products);
        const [created] = await tx
          .insert(products)
          .values({
            slug,
            itemName: row.itemName,
            name: row.name,
            summary: row.summary,
            description,
            volume: row.volume || null,
            visibility: "draft",
            sortOrder: Number(last?.max ?? -1) + 1,
          })
          .returning({ id: products.id });
        if (category) await tx.insert(productCategories).values({ productId: created.id, categoryId: category.id, sortOrder: 0 });
        return created.id;
      });
      takenSlugs.add(slug);
      allProducts.push({ id, name: row.name, itemName: row.itemName });

      const after = await productSnapshot(id);
      await recordHistory({
        action: "product.create",
        actor: me,
        target: { type: "product", id, label: after?.label ?? historyLabel(row.name) },
        changes: diffSnapshots({}, after?.snapshot ?? {}),
      });
      results.push({ line: row.line, status: "created", id });
    } catch (error) {
      console.error("[import] row failed", row.line, error);
      results.push({ line: row.line, status: "failed" });
    }
  }

  revalidatePath(PATH);
  updateTag(CACHE_TAGS.products);
  if (categoriesChanged) {
    revalidatePath("/management/categories");
    updateTag(CACHE_TAGS.categories);
  }
  return ok(results);
}

/** One summary line in the history for the whole file (each product also has its own line). */
export async function finishProductImport(input: {
  fileName: string;
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  failed: number;
}): Promise<ActionResult> {
  const me = await requireAdmin();
  const count = z.number().int().min(0).max(IMPORT_LIMITS.rows);
  const parsed = z
    .object({ fileName: z.string().max(300), created: count, updated: count, unchanged: count, skipped: count, failed: count })
    .safeParse(input);
  if (!parsed.success) return fail(t.common.somethingWentWrong);
  const d = parsed.data;
  const n = (value: number) => (value ? String(value) : null);

  await recordHistory({
    action: "product.import",
    actor: me,
    target: { type: "product", label: d.fileName || null },
    changes: diffSnapshots(
      {},
      {
        importFile: d.fileName,
        importCreated: n(d.created),
        importUpdated: n(d.updated),
        importUnchanged: n(d.unchanged),
        importSkipped: n(d.skipped),
        importFailed: n(d.failed),
      },
    ),
  });
  revalidatePath(PATH);
  return ok(undefined);
}
