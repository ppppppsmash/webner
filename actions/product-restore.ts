"use server";

import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { revalidatePath, updateTag } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { activityLogs, categories, productCategories, productImages, productRelations, products, productVideos } from "@/db/schema";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import { requireAdmin } from "@/lib/auth/guard";
import { CACHE_TAGS } from "@/lib/cache-tags";
import { diffSnapshots, productSnapshot, recordHistory } from "@/lib/history-log";
import { t } from "@/lib/i18n/admin";
import { productRestoreData } from "@/lib/product-restore";

const PATH = "/management/products";

/**
 * Put a product back to what it was before the change (or deletion) of one history line.
 * An existing product gets its content overwritten; status, schedule and position stay as they are now.
 * A deleted product is created again under its old id, as a draft at the top of the list.
 * Categories and related products that no longer exist are left out; a slug or item name that another
 * product took in the meantime is not taken back.
 */
export async function restoreProduct(logId: string): Promise<ActionResult<{ id: string; recreated: boolean }>> {
  const me = await requireAdmin();
  if (!z.uuid().safeParse(logId).success) return fail(t.common.somethingWentWrong);

  const log = await db.query.activityLogs.findFirst({ where: eq(activityLogs.id, logId) });
  const data = log?.details.restore;
  const id = log?.targetId;
  if (!log || !data || log.targetType !== "product" || !id || !z.uuid().safeParse(id).success) return fail(t.history.restoreUnavailable);

  const before = await productSnapshot(id);
  const undo = await productRestoreData(id);

  const recreated = await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ slug: products.slug, itemName: products.itemName })
      .from(products)
      .where(eq(products.id, id))
      .for("update");

    const slugTaken = async (slug: string) =>
      Boolean((await tx.select({ id: products.id }).from(products).where(and(eq(products.slug, slug), ne(products.id, id))).limit(1)).length);
    let slug = data.slug;
    if (await slugTaken(slug)) {
      if (current) slug = current.slug;
      else {
        slug = `${data.slug}-restored`;
        for (let n = 2; await slugTaken(slug); n++) slug = `${data.slug}-restored-${n}`;
      }
    }
    let itemName = data.itemName;
    if (itemName) {
      const [taken] = await tx
        .select({ id: products.id })
        .from(products)
        .where(and(eq(products.itemName, itemName), ne(products.id, id)))
        .limit(1);
      if (taken) itemName = current?.itemName ?? null;
    }

    const content = {
      name: data.name,
      summary: data.summary,
      description: data.description,
      seoTitle: data.seoTitle,
      seoDescription: data.seoDescription,
      slug,
      volume: data.volume,
      itemName,
      externalUrl: data.externalUrl,
      isFeatured: data.isFeatured,
      badge: data.badge,
      tags: data.tags,
    };

    if (current) {
      // updated_at moves (drizzle $onUpdate): a form that still has the product open gets the save conflict question.
      await tx.update(products).set(content).where(eq(products.id, id));
      await tx.delete(productImages).where(eq(productImages.productId, id));
      await tx.delete(productVideos).where(eq(productVideos.productId, id));
      await tx.delete(productRelations).where(eq(productRelations.productId, id));
      await tx.delete(productCategories).where(eq(productCategories.productId, id));
    } else {
      const [first] = await tx.select({ min: sql<number>`coalesce(min(${products.sortOrder}), 1)` }).from(products);
      await tx.insert(products).values({ ...content, id, visibility: "draft", publishAt: null, sortOrder: Number(first?.min ?? 1) - 1 });
    }

    if (data.images.length) {
      await tx
        .insert(productImages)
        .values(data.images.map((img, i) => ({ productId: id, url: img.url, alt: img.alt, sortOrder: i, isMain: i === 0 })));
    }
    if (data.videos.length) {
      await tx
        .insert(productVideos)
        .values(data.videos.map((v, i) => ({ productId: id, kind: v.kind, url: v.url, title: v.title, sortOrder: i })));
    }
    const categoryIds = [...new Set(data.categoryIds)];
    if (categoryIds.length) {
      const alive = new Set(
        (await tx.select({ id: categories.id }).from(categories).where(inArray(categories.id, categoryIds))).map((r) => r.id),
      );
      const kept = categoryIds.filter((cid) => alive.has(cid));
      if (kept.length) {
        await tx.insert(productCategories).values(kept.map((cid, i) => ({ productId: id, categoryId: cid, sortOrder: i })));
      }
    }
    const relatedIds = [...new Set(data.relatedIds)].filter((rid) => rid !== id);
    if (relatedIds.length) {
      const alive = new Set((await tx.select({ id: products.id }).from(products).where(inArray(products.id, relatedIds))).map((r) => r.id));
      const kept = relatedIds.filter((rid) => alive.has(rid));
      if (kept.length) {
        await tx.insert(productRelations).values(kept.map((rid, i) => ({ productId: id, relatedId: rid, sortOrder: i })));
      }
    }
    return !current;
  });

  const after = await productSnapshot(id);
  await recordHistory({
    action: "product.restore",
    actor: me,
    target: { type: "product", id, label: after?.label ?? log.targetLabel },
    changes: diffSnapshots(before?.snapshot ?? {}, after?.snapshot ?? {}),
    // The restore can itself be undone (not when it created the product again: delete it instead).
    restore: undo ?? undefined,
  });

  revalidatePath(PATH);
  revalidatePath(`${PATH}/${id}`);
  revalidatePath("/management/history");
  updateTag(CACHE_TAGS.products);
  updateTag(CACHE_TAGS.product(id));
  return ok({ id, recreated });
}
