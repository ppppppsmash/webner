import "server-only";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { productCategories, productImages, productRelations, products, productVideos } from "@/db/schema";
import type { ProductRestore } from "@/lib/history";

/**
 * The content of a product as it is right now, in a form `restoreProduct` (actions/product-restore.ts) can write back.
 * Kept in the history line of a change or a deletion (`recordHistory({ restore })`), unlike the snapshot of
 * lib/history-log.ts, which is text for people to read (clipped, rich text without its formatting).
 * Status, schedule and position are not part of it: a restore never publishes or moves a product.
 */
export async function productRestoreData(id: string): Promise<ProductRestore | null> {
  const p = await db.query.products.findFirst({
    where: eq(products.id, id),
    with: {
      images: { orderBy: [asc(productImages.sortOrder)] },
      videos: { orderBy: [asc(productVideos.sortOrder)] },
      categories: { orderBy: [asc(productCategories.sortOrder)] },
      related: { orderBy: [asc(productRelations.sortOrder)] },
    },
  });
  if (!p) return null;
  return {
    name: p.name,
    summary: p.summary,
    description: p.description,
    seoTitle: p.seoTitle,
    seoDescription: p.seoDescription,
    slug: p.slug,
    volume: p.volume,
    itemName: p.itemName,
    externalUrl: p.externalUrl,
    isFeatured: p.isFeatured,
    badge: p.badge,
    tags: p.tags,
    images: p.images.map((i) => ({ url: i.url, alt: i.alt })),
    videos: p.videos.map((v) => ({ kind: v.kind, url: v.url, title: v.title })),
    categoryIds: p.categories.map((c) => c.categoryId),
    relatedIds: p.related.map((r) => r.relatedId),
  };
}
