import "server-only";
import { asc, count, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { admins, categories, productCategories, products } from "@/db/schema";
import { LOCALES } from "@/lib/i18n/locales";
import { translationStatus } from "@/lib/product-translation";

export async function getDashboardStats() {
  const [[p], [pub], [c], [a]] = await Promise.all([
    db.select({ n: count() }).from(products),
    db.select({ n: count() }).from(products).where(eq(products.visibility, "published")),
    db.select({ n: count() }).from(categories),
    db.select({ n: count() }).from(admins),
  ]);
  return {
    products: Number(p?.n ?? 0),
    published: Number(pub?.n ?? 0),
    categories: Number(c?.n ?? 0),
    admins: Number(a?.n ?? 0),
  };
}

export async function getRecentProducts(limit = 5) {
  return db.query.products.findMany({
    orderBy: [desc(products.updatedAt)],
    limit,
    with: { categories: { orderBy: [asc(productCategories.sortOrder)], limit: 1, with: { category: true } } },
  });
}

/** Per language: how many products have every expected text (see `translationStatus`). */
export async function getTranslationProgress() {
  const rows = await db.select({ name: products.name, summary: products.summary, description: products.description }).from(products);
  const done = new Map(LOCALES.map((l) => [l, 0]));
  for (const row of rows) {
    for (const s of translationStatus(row)) {
      if (s.state === "complete") done.set(s.locale, (done.get(s.locale) ?? 0) + 1);
    }
  }
  return { total: rows.length, locales: LOCALES.map((locale) => ({ locale, done: done.get(locale) ?? 0 })) };
}
