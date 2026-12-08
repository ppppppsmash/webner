import "server-only";
import { and, count, desc, eq, getTableColumns, gte, ilike, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { activityLogs, admins, categories, media, products } from "@/db/schema";
import {
  AUTH_ACTIONS,
  HISTORY_PAGE_SIZE,
  HISTORY_TARGETS,
  type AuthAction,
  type HistoryDetails,
  type HistoryKind,
  type HistoryTarget,
} from "@/lib/history";

export interface HistoryFilter {
  kind: HistoryKind;
  /** Free text: administrator name / address, target name, IP */
  q?: string;
  /** Operations: a target type. Logins: an action (login.success / login.failed / logout). */
  type?: string;
  actorId?: string;
  /** Calendar days (YYYY-MM-DD) in the time zone of the management panel, both inclusive */
  from?: string;
  to?: string;
  page?: number;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Asia/Taipei, the zone lib/format.ts shows times in (no daylight saving). */
const TIME_ZONE_OFFSET = "+08:00";
const startOfDay = (day: string) => new Date(`${day}T00:00:00${TIME_ZONE_OFFSET}`);
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listHistory(filter: HistoryFilter) {
  const where: (SQL | undefined)[] = [eq(activityLogs.kind, filter.kind)];

  const q = filter.q?.trim();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push(
      or(
        ilike(activityLogs.actorEmail, like),
        ilike(activityLogs.actorName, like),
        ilike(activityLogs.targetLabel, like),
        ilike(activityLogs.ip, like),
      ),
    );
  }
  if (filter.type) {
    if (filter.kind === "auth" && (AUTH_ACTIONS as readonly string[]).includes(filter.type)) {
      where.push(eq(activityLogs.action, filter.type as AuthAction));
    } else if (filter.kind === "operation" && (HISTORY_TARGETS as readonly string[]).includes(filter.type)) {
      where.push(eq(activityLogs.targetType, filter.type as HistoryTarget));
    }
  }
  if (filter.actorId && /^[0-9a-f-]{36}$/i.test(filter.actorId)) where.push(eq(activityLogs.actorId, filter.actorId));
  if (filter.from && DAY.test(filter.from)) {
    const from = startOfDay(filter.from);
    if (!Number.isNaN(from.getTime())) where.push(gte(activityLogs.createdAt, from));
  }
  if (filter.to && DAY.test(filter.to)) {
    const to = startOfDay(filter.to);
    if (!Number.isNaN(to.getTime())) where.push(lt(activityLogs.createdAt, new Date(to.getTime() + 24 * 60 * 60 * 1000)));
  }

  const condition = and(...where);
  const [{ total }] = await db.select({ total: count() }).from(activityLogs).where(condition);
  const pages = Math.max(1, Math.ceil(Number(total) / HISTORY_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(filter.page ?? 1) || 1), pages);
  const rows = await db
    .select({
      ...getTableColumns(activityLogs),
      // The content kept for a restore is a whole product: the list only needs to know that it is there.
      details: sql<Omit<HistoryDetails, "restore">>`${activityLogs.details} - 'restore'`,
      restorable: sql<boolean>`jsonb_exists(${activityLogs.details}, 'restore')`,
    })
    .from(activityLogs)
    .where(condition)
    .orderBy(desc(activityLogs.createdAt), desc(activityLogs.id))
    .limit(HISTORY_PAGE_SIZE)
    .offset((page - 1) * HISTORY_PAGE_SIZE);

  return { rows, total: Number(total), page, pages };
}

/** Of the given history rows, the targets that still exist (so the screen only links to pages that open). */
export async function existingTargets(rows: { targetType: HistoryTarget | null; targetId: string | null }[]): Promise<Set<string>> {
  const ids = (type: HistoryTarget) => [
    ...new Set(rows.filter((r) => r.targetType === type && r.targetId).map((r) => r.targetId as string)),
  ];
  const lookups = [
    { type: "product" as const, table: products },
    { type: "category" as const, table: categories },
    { type: "media" as const, table: media },
    { type: "admin" as const, table: admins },
  ];
  const found = await Promise.all(
    lookups.map(async ({ type, table }) => {
      const wanted = ids(type);
      if (!wanted.length) return [];
      const hits = await db.select({ id: table.id }).from(table).where(inArray(table.id, wanted));
      return hits.map((h) => `${type}:${h.id}`);
    }),
  );
  return new Set(found.flat());
}
