import "server-only";
import { and, asc, count, desc, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { db } from "@/db";
import { categories, productCategories, productImages, productRelations, products, productVideos } from "@/db/schema";
import { CACHE_TAGS } from "@/lib/cache-tags";
import { getSiteSettings } from "@/lib/settings";

/** Published, and the scheduled go-live time (if any) has passed. */
const PUBLISHED = and(
  eq(products.visibility, "published"),
  or(isNull(products.publishAt), lte(products.publishAt, sql`now()`)),
);
/** Detail pages are also reachable for hidden products (direct link only, not gated by publish_at). */
const REACHABLE = or(PUBLISHED, eq(products.visibility, "hidden"));
/** Published products whose go-live time is still in the future (used to shorten the cache). */
const SCHEDULED = and(eq(products.visibility, "published"), gt(products.publishAt, sql`now()`));

/** Shorter cache while a scheduled go-live is pending so it appears within minutes. Call once per cached function. */
async function productsCacheLife() {
  const [row] = await db.select({ n: count() }).from(products).where(SCHEDULED);
  if (Number(row?.n ?? 0) > 0) cacheLife("minutes");
  else cacheLife("hours");
}

/** A product's categories in the order chosen in the form (first = main). */
const categoriesWith = {
  orderBy: [asc(productCategories.sortOrder)],
  with: { category: { with: { parent: true as const } } },
};

const productListWith = {
  categories: categoriesWith,
  images: { orderBy: [asc(productImages.sortOrder)], limit: 2 },
};

export async function getPublishedProducts() {
  "use cache";
  await productsCacheLife();
  cacheTag(CACHE_TAGS.products);
  return db.query.products.findMany({
    where: PUBLISHED,
    with: productListWith,
    orderBy: [asc(products.sortOrder), desc(products.createdAt)],
  });
}

export async function getFeaturedProducts(limit = 6) {
  "use cache";
  await productsCacheLife();
  cacheTag(CACHE_TAGS.products);
  return db.query.products.findMany({
    where: and(PUBLISHED, eq(products.isFeatured, true)),
    with: productListWith,
    orderBy: [asc(products.sortOrder), desc(products.createdAt)],
    limit,
  });
}

export async function getLatestProducts(limit = 8) {
  "use cache";
  await productsCacheLife();
  cacheTag(CACHE_TAGS.products);
  return db.query.products.findMany({
    where: PUBLISHED,
    with: productListWith,
    orderBy: [desc(products.createdAt)],
    limit,
  });
}

export async function getPublishedProductBySlug(slug: string) {
  "use cache";
  await productsCacheLife();
  cacheTag(CACHE_TAGS.products);
  const product = await db.query.products.findFirst({
    where: and(REACHABLE, eq(products.slug, slug)),
    with: {
      categories: categoriesWith,
      images: { orderBy: [asc(productImages.sortOrder)] },
      videos: { orderBy: [asc(productVideos.sortOrder)] },
    },
  });
  if (product) cacheTag(CACHE_TAGS.product(product.id));
  return product ?? null;
}

/** Manual picks if any, otherwise products sharing at least one of the given categories. */
export async function getRelatedProducts(productId: string, categoryIds: string[], limit = 4) {
  "use cache";
  await productsCacheLife();
  cacheTag(CACHE_TAGS.products);
  cacheTag(CACHE_TAGS.product(productId));
  // Manual picks first (keeping their order), only those currently visible.
  const picks = await db.query.productRelations.findMany({
    where: eq(productRelations.productId, productId),
    orderBy: [asc(productRelations.sortOrder)],
    columns: { relatedId: true },
  });
  if (picks.length) {
    const ids = picks.map((p) => p.relatedId);
    const rows = await db.query.products.findMany({
      where: and(PUBLISHED, inArray(products.id, ids)),
      with: productListWith,
    });
    const order = new Map(ids.map((id, i) => [id, i]));
    return rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)).slice(0, limit);
  }
  if (!categoryIds.length) return [];
  const sameCategory = db
    .select({ id: productCategories.productId })
    .from(productCategories)
    .where(inArray(productCategories.categoryId, categoryIds));
  return db.query.products.findMany({
    where: and(PUBLISHED, inArray(products.id, sameCategory), ne(products.id, productId)),
    with: productListWith,
    orderBy: [asc(products.sortOrder), desc(products.createdAt)],
    limit,
  });
}

/** Category tree with published-product counts (children nested under parents). */
export async function getCategoryTree() {
  "use cache";
  await productsCacheLife();
  cacheTag(CACHE_TAGS.categories, CACHE_TAGS.products);
  const [rows, published] = await Promise.all([
    db.query.categories.findMany({ orderBy: [asc(categories.sortOrder), asc(categories.createdAt)] }),
    db.query.products.findMany({ where: PUBLISHED, columns: { id: true }, with: { categories: { columns: { categoryId: true } } } }),
  ]);
  // Sets of product ids, so a product in two sub-categories counts once for their parent.
  const members = new Map<string, Set<string>>();
  for (const p of published) {
    for (const { categoryId } of p.categories) {
      if (!members.has(categoryId)) members.set(categoryId, new Set());
      members.get(categoryId)?.add(p.id);
    }
  }
  const parents = rows.filter((r) => !r.parentId);
  return parents.map((parent) => {
    const children = rows
      .filter((r) => r.parentId === parent.id)
      .map((c) => ({ ...c, count: members.get(c.id)?.size ?? 0 }));
    const all = new Set(members.get(parent.id));
    for (const c of children) for (const id of members.get(c.id) ?? []) all.add(id);
    return { ...parent, count: all.size, children };
  });
}

export type CategoryTree = Awaited<ReturnType<typeof getCategoryTree>>;
export type CategoryNode = CategoryTree[number];

export async function getCategoryBySlug(slug: string) {
  "use cache";
  cacheLife("hours");
  cacheTag(CACHE_TAGS.categories);
  const category = await db.query.categories.findFirst({
    where: eq(categories.slug, slug),
    with: { parent: true, children: true },
  });
  return category ?? null;
}

/** Products of a category; a parent category includes its children's products. */
export async function getProductsByCategory(categoryId: string, childIds: string[]) {
  "use cache";
  await productsCacheLife();
  cacheTag(CACHE_TAGS.products, CACHE_TAGS.categories);
  const ids = new Set([categoryId, ...childIds]);
  const rows = await db.query.products.findMany({
    where: PUBLISHED,
    with: productListWith,
    orderBy: [asc(products.sortOrder), desc(products.createdAt)],
  });
  return rows.filter((p) => p.categories.some((c) => ids.has(c.categoryId)));
}

/**
 * Every link to the shop is hidden on the public site for now (header menu, home banner, product page),
 * whatever 設定 → 購買連結 says. Set to false to let the setting decide again.
 */
const HIDE_SHOP_LINKS = true;

export async function getPublicSettings() {
  "use cache";
  cacheLife("hours");
  cacheTag(CACHE_TAGS.settings);
  const settings = await getSiteSettings();
  return HIDE_SHOP_LINKS ? { ...settings, showShopLink: false } : settings;
}

export type PublicProduct = Awaited<ReturnType<typeof getPublishedProducts>>[number];
export type PublicProductDetail = NonNullable<Awaited<ReturnType<typeof getPublishedProductBySlug>>>;
