import "server-only";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { activityLogs } from "@/db/schema";
import { formatDateTime } from "@/lib/format";
import type { HistoryTarget } from "@/lib/history";
import { t } from "@/lib/i18n/admin";

/** Text for the conflict dialog: who changed the record last and when, taken from the history. */
export async function conflictMessage(type: HistoryTarget, id: string | null): Promise<string> {
  const [last] = await db
    .select({ name: activityLogs.actorName, email: activityLogs.actorEmail, at: activityLogs.createdAt })
    .from(activityLogs)
    .where(
      and(eq(activityLogs.kind, "operation"), eq(activityLogs.targetType, type), id ? eq(activityLogs.targetId, id) : isNull(activityLogs.targetId)),
    )
    .orderBy(desc(activityLogs.createdAt))
    .limit(1);
  const who = last?.name || last?.email;
  return who && last ? t.conflict.by(who, formatDateTime(last.at)) : t.conflict.description;
}
