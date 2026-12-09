import "server-only";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { productCategories, productImages, products, productVideos } from "@/db/schema";

/**
 * A product in any status, in the shape of `getPublishedProductBySlug` (lib/queries/public), for the preview of the
 * management panel. Not cached on purpose: the preview shows what was saved a moment ago. The caller checks the login.
 */
export async function getProductForPreview(id: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const product = await db.query.products.findFirst({
    where: eq(products.id, id),
    with: {
      categories: { orderBy: [asc(productCategories.sortOrder)], with: { category: { with: { parent: true as const } } } },
      images: { orderBy: [asc(productImages.sortOrder)] },
      videos: { orderBy: [asc(productVideos.sortOrder)] },
    },
  });
  return product ?? null;
}

/** Published, but with a go-live time that has not come yet. */
export function isWaitingForPublish(product: { visibility: string; publishAt: Date | null }): boolean {
  return product.visibility === "published" && product.publishAt !== null && product.publishAt.getTime() > Date.now();
}
