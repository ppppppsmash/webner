import "server-only";
import { asc, eq, inArray } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { activityLogs, categories, media, productCategories, productImages, productRelations, products, productVideos } from "@/db/schema";
import { formatBytes, formatDateTime } from "@/lib/format";
import {
  isAuthAction,
  type HistoryAction,
  type HistoryChange,
  type HistoryTarget,
  type HistoryValue,
  type LoginFailReason,
  type LoginMethod,
  type ProductRestore,
} from "@/lib/history";
import { LOCALES, pickText, type LocalizedText } from "@/lib/i18n/locales";
import type { SiteSettings } from "@/lib/settings/schema";
import { SITE_THEMES } from "@/lib/site-themes";

/** State of one record as "field → text (or list)". Two of them are compared to get the changed fields. */
export type Snapshot = Record<string, string | string[] | null | undefined>;

const MAX_TEXT = 1000;
const clip = (s: string, max = MAX_TEXT) => (s.length > max ? `${s.slice(0, max)}…` : s);
const plainText = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const isRichField = (field: string) => field.startsWith("description.");

function normalize(value: Snapshot[string]): HistoryValue {
  if (value == null) return null;
  if (Array.isArray(value)) return value.length ? value : null;
  return value === "" ? null : value;
}

const stored = (value: HistoryValue): HistoryValue =>
  Array.isArray(value) ? value.slice(0, 100).map((v) => clip(v, 300)) : value === null ? null : clip(value);

/**
 * Fields that differ between two snapshots, in the order of the snapshot keys.
 * Pass `{}` as `before` for a new record and as `after` for a deleted one.
 */
export function diffSnapshots(before: Snapshot, after: Snapshot): HistoryChange[] {
  const changes: HistoryChange[] = [];
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = normalize(before[field]);
    const b = normalize(after[field]);
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    if (isRichField(field)) {
      // Rich text is compared as HTML but shown as plain text; a change of formatting or images only has no text to show.
      const pa = typeof a === "string" ? plainText(a) || null : null;
      const pb = typeof b === "string" ? plainText(b) || null : null;
      changes.push(pa === pb ? { field, before: null, after: null } : { field, before: stored(pa), after: stored(pb) });
      continue;
    }
    changes.push({ field, before: stored(a), after: stored(b) });
  }
  return changes;
}

/** The one item that was dragged, given the list before and after (positions are 1-based). */
export function findMove(prev: string[], next: string[]): { id: string | null; from: number; to: number } | null {
  if (prev.length !== next.length) return null;
  let i = 0;
  while (i < prev.length && prev[i] === next[i]) i++;
  if (i === prev.length) return null;
  let j = prev.length - 1;
  while (prev[j] === next[j]) j--;
  if (next[i] === prev[j]) return { id: prev[j], from: j + 1, to: i + 1 };
  if (next[j] === prev[i]) return { id: prev[i], from: i + 1, to: j + 1 };
  return { id: null, from: i + 1, to: j + 1 };
}

type Actor = { id?: string | null; email?: string | null; name?: string | null };

export interface HistoryEntry {
  action: HistoryAction;
  /** The administrator. For a failed login: whatever is known (at least the address that was typed). */
  actor?: Actor | null;
  target?: { type: HistoryTarget; id?: string | null; label?: string | null };
  changes?: HistoryChange[];
  /** Product content before this change (lib/product-restore.ts): the history screen can put it back. */
  restore?: ProductRestore;
  method?: LoginMethod;
  reason?: LoginFailReason;
}

/** IP address and browser of the current request (null outside a request, or when unknown). */
export async function requestInfo() {
  try {
    const h = await headers();
    const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
    const userAgent = h.get("user-agent");
    return { ip: ip ? clip(ip, 100) : null, userAgent: userAgent ? clip(userAgent, 500) : null };
  } catch {
    return { ip: null, userAgent: null };
  }
}

/**
 * Adds one line to the history. Never throws: a failure to write the history must not undo
 * (or report as failed) the operation that was already carried out.
 */
export async function recordHistory(entry: HistoryEntry): Promise<void> {
  try {
    const meta = await requestInfo();
    await db.insert(activityLogs).values({
      kind: isAuthAction(entry.action) ? "auth" : "operation",
      action: entry.action,
      actorId: entry.actor?.id ?? null,
      actorEmail: entry.actor?.email ? clip(entry.actor.email, 255) : null,
      actorName: entry.actor?.name ? clip(entry.actor.name, 255) : null,
      targetType: entry.target?.type ?? null,
      targetId: entry.target?.id ?? null,
      targetLabel: entry.target?.label ? clip(entry.target.label, 300) : null,
      details: {
        ...(entry.changes ? { changes: entry.changes } : {}),
        ...(entry.restore ? { restore: entry.restore } : {}),
        ...(entry.method ? { method: entry.method } : {}),
        ...(entry.reason ? { reason: entry.reason } : {}),
      },
      ...meta,
    });
  } catch (error) {
    console.error("[history] could not record", entry.action, error);
  }
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

/** Name shown in the history (the management panel is in Traditional Chinese). */
export const historyLabel = (name: LocalizedText | null | undefined) => pickText(name, "zh-TW");

function localized(prefix: string, value: LocalizedText | null | undefined): Snapshot {
  const out: Snapshot = {};
  for (const l of LOCALES) out[`${prefix}.${l}`] = value?.[l] ?? null;
  return out;
}

const yesNo = (value: boolean) => (value ? "true" : "false");
const baseName = (url: string) => url.split("/").pop() || url;

export async function productSnapshot(id: string): Promise<{ label: string; snapshot: Snapshot } | null> {
  const p = await db.query.products.findFirst({
    where: eq(products.id, id),
    with: {
      images: { orderBy: [asc(productImages.sortOrder)] },
      videos: { orderBy: [asc(productVideos.sortOrder)] },
      categories: { orderBy: [asc(productCategories.sortOrder)], with: { category: { columns: { name: true } } } },
      related: { orderBy: [asc(productRelations.sortOrder)], with: { relatedProduct: { columns: { name: true } } } },
    },
  });
  if (!p) return null;

  const urls = p.images.map((i) => i.url);
  const files = urls.length
    ? await db.select({ url: media.url, fileName: media.fileName }).from(media).where(inArray(media.url, urls))
    : [];
  const fileNames = new Map(files.map((f) => [f.url, f.fileName]));

  return {
    label: historyLabel(p.name),
    snapshot: {
      ...localized("name", p.name),
      ...localized("summary", p.summary),
      ...localized("description", p.description),
      images: p.images.map((i) => {
        const name = fileNames.get(i.url) || baseName(i.url);
        return i.alt ? `${name}（${i.alt}）` : name;
      }),
      videos: p.videos.map((v) => (v.title ? `${v.title}（${v.kind === "embed" ? v.url : baseName(v.url)}）` : v.kind === "embed" ? v.url : baseName(v.url))),
      categories: p.categories.map((c) => historyLabel(c.category.name)),
      volume: p.volume,
      itemName: p.itemName,
      externalUrl: p.externalUrl,
      slug: p.slug,
      ...localized("seoTitle", p.seoTitle),
      ...localized("seoDescription", p.seoDescription),
      visibility: p.visibility,
      publishAt: p.publishAt ? formatDateTime(p.publishAt) : null,
      isFeatured: yesNo(p.isFeatured),
      badge: p.badge,
      tags: p.tags,
      related: p.related.map((r) => historyLabel(r.relatedProduct.name)),
    },
  };
}

export async function categorySnapshot(id: string): Promise<{ label: string; snapshot: Snapshot } | null> {
  const c = await db.query.categories.findFirst({
    where: eq(categories.id, id),
    with: { parent: { columns: { name: true } } },
  });
  if (!c) return null;
  return {
    label: historyLabel(c.name),
    snapshot: { ...localized("name", c.name), slug: c.slug, parent: c.parent ? historyLabel(c.parent.name) : null },
  };
}

export function mediaSnapshot(m: { kind: string; fileName: string | null; contentType: string; size: number; url: string }): Snapshot {
  return { fileName: m.fileName, kind: m.kind, contentType: m.contentType, fileSize: formatBytes(m.size), url: m.url };
}

export function adminSnapshot(a: { email: string; name: string | null; role: string; status: string }): Snapshot {
  return { email: a.email, name: a.name, role: a.role, status: a.status };
}

export function settingsSnapshot(s: SiteSettings): Snapshot {
  return {
    siteName: s.siteName,
    siteNameColor: s.siteNameColor,
    logoUrl: s.logoUrl,
    faviconUrl: s.faviconUrl,
    siteTheme: SITE_THEMES.find((theme) => theme.id === s.siteTheme)?.name ?? s.siteTheme,
    heroImageUrl: s.heroImageUrl,
    showShopLink: yesNo(s.showShopLink),
    shopUrl: s.shopUrl,
  };
}
