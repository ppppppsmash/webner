"use server";

import { desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { media } from "@/db/schema";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import { requireAdmin } from "@/lib/auth/guard";
import { diffSnapshots, mediaSnapshot, recordHistory } from "@/lib/history-log";
import { t } from "@/lib/i18n/admin";
import { MEDIA_CLEANUP_MIN_AGE_MS } from "@/lib/media-cleanup";
import { getMediaUse, isMediaUsed } from "@/lib/queries/media";
import { getStorage } from "@/lib/storage";

const PATH = "/management/media";

/** Deletes a library file (storage + row). Refused while a product or the site settings still reference it. */
export async function deleteMedia(id: string): Promise<ActionResult> {
  const me = await requireAdmin();
  const row = await db.query.media.findFirst({ where: eq(media.id, id) });
  if (!row) return ok(undefined);

  const use = (await getMediaUse([row.url])).get(row.url);
  if (use && isMediaUsed(use)) return fail(t.media.inUse);

  await getStorage().delete(row.key);
  await db.delete(media).where(eq(media.id, id));
  await recordHistory({
    action: "media.delete",
    actor: me,
    target: { type: "media", id, label: row.fileName ?? row.key },
    changes: diffSnapshots(mediaSnapshot(row), {}),
  });
  revalidatePath(PATH);
  return ok(undefined);
}

/**
 * Deletes the unused files among `ids` (the unused files the library page was showing). Each one is checked again here:
 * a file that is used by now is left alone, and so is one uploaded less than a day ago — it may belong to a product
 * somebody is still editing and has not saved yet.
 */
export async function deleteUnusedMedia(ids: string[]): Promise<ActionResult<{ deleted: number; kept: number }>> {
  const me = await requireAdmin();
  const parsed = z.array(z.uuid()).min(1).max(2000).safeParse(ids);
  if (!parsed.success) return fail(t.common.somethingWentWrong);

  const rows = await db.query.media.findMany({ where: inArray(media.id, [...new Set(parsed.data)]) });
  const usage = await getMediaUse(rows.map((r) => r.url));
  const newest = Date.now() - MEDIA_CLEANUP_MIN_AGE_MS;
  let deleted = 0;
  for (const row of rows) {
    const use = usage.get(row.url);
    if ((use && isMediaUsed(use)) || row.createdAt.getTime() > newest) continue;
    try {
      await getStorage().delete(row.key);
      await db.delete(media).where(eq(media.id, row.id));
    } catch (error) {
      console.error("[media] cleanup failed", row.key, error);
      continue;
    }
    deleted++;
    await recordHistory({
      action: "media.delete",
      actor: me,
      target: { type: "media", id: row.id, label: row.fileName ?? row.key },
      changes: diffSnapshots(mediaSnapshot(row), {}),
    });
  }
  revalidatePath(PATH);
  return ok({ deleted, kept: parsed.data.length - deleted });
}

export type LibraryImage = { id: string; url: string; fileName: string | null; createdAt: string };

/** Images for the "pick from library" dialog in the product form (newest first). */
export async function listLibraryImages(): Promise<LibraryImage[]> {
  await requireAdmin();
  const rows = await db.query.media.findMany({
    where: eq(media.kind, "image"),
    orderBy: [desc(media.createdAt)],
    columns: { id: true, url: true, fileName: true, createdAt: true },
    limit: 500,
  });
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}
