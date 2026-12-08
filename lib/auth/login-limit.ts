import "server-only";
import { and, eq, gt, inArray, isNull, max, min, sql, count, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { activityLogs } from "@/db/schema";
import { requestInfo } from "@/lib/history-log";

/**
 * Limits on password logins, counted from the refused logins in the history (activity_logs) over a sliding window.
 *   perAccountAndIp — the same address from the same IP: someone guessing one password
 *   perAccount      — the same address from anywhere: guessing spread over many IPs
 *   perIp           — any address from the same IP: one password tried on many accounts
 * Only password logins are limited; Google logins are checked by Google.
 */
export const LOGIN_LIMIT = { windowMinutes: 15, perAccountAndIp: 10, perAccount: 20, perIp: 30 } as const;

const WINDOW_MS = LOGIN_LIMIT.windowMinutes * 60 * 1000;

/** Refused logins in the window that count towards a limit, and when the oldest of them happened. */
async function failures(since: Date, ...where: (SQL | undefined)[]) {
  const [row] = await db
    .select({ n: count(), first: min(activityLogs.createdAt) })
    .from(activityLogs)
    .where(
      and(
        eq(activityLogs.kind, "auth"),
        eq(activityLogs.action, "login.failed"),
        gt(activityLogs.createdAt, since),
        // Attempts refused by the limit itself do not count: otherwise retrying would keep an account locked for ever.
        sql`coalesce(${activityLogs.details}->>'reason', '') <> 'rate_limited'`,
        ...where,
      ),
    );
  return { n: Number(row?.n ?? 0), first: row?.first ?? null };
}

/**
 * Whether a password login for this address (already normalised) has to be refused right now.
 * Returns how long to wait, or null when the login may be tried.
 */
export async function loginBlock(email: string): Promise<{ retryAfterMinutes: number } | null> {
  const { ip } = await requestInfo();
  const windowStart = new Date(Date.now() - WINDOW_MS);

  // A successful login clears the count of that account, so a few typos spread over a day never add up.
  // So does a password reset through the owner's link: whoever forgot the password has usually used up the attempts.
  const [success] = await db
    .select({ at: max(activityLogs.createdAt) })
    .from(activityLogs)
    .where(
      and(
        inArray(activityLogs.action, ["login.success", "admin.password_reset"]),
        eq(activityLogs.actorEmail, email),
        gt(activityLogs.createdAt, windowStart),
      ),
    );
  const accountSince = success?.at && success.at > windowStart ? success.at : windowStart;
  const sameIp = ip ? eq(activityLogs.ip, ip) : isNull(activityLogs.ip);

  const [pair, account, address] = await Promise.all([
    failures(accountSince, eq(activityLogs.actorEmail, email), sameIp),
    failures(accountSince, eq(activityLogs.actorEmail, email)),
    ip ? failures(windowStart, sameIp) : Promise.resolve({ n: 0, first: null }),
  ]);

  // Each exceeded limit opens again when its oldest counted attempt leaves the window; the latest of those decides.
  const openAt = [
    pair.n >= LOGIN_LIMIT.perAccountAndIp ? pair.first : null,
    account.n >= LOGIN_LIMIT.perAccount ? account.first : null,
    address.n >= LOGIN_LIMIT.perIp ? address.first : null,
  ]
    .filter((first): first is Date => first !== null)
    .map((first) => first.getTime() + WINDOW_MS);
  if (!openAt.length) return null;

  const wait = Math.max(...openAt) - Date.now();
  return wait > 0 ? { retryAfterMinutes: Math.max(1, Math.ceil(wait / 60_000)) } : null;
}
