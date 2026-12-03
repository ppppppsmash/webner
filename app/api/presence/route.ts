import { and, eq, gt, inArray, lt, ne } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { auth } from "@/auth";
import { db } from "@/db";
import { adminPresence, admins, categories, products } from "@/db/schema";
import { historyLabel } from "@/lib/history-log";
import { getBreadcrumbs } from "@/lib/management-nav";
import { PRESENCE, type PresenceUser } from "@/lib/presence";

const TAB_ID = /^[A-Za-z0-9-]{8,64}$/;
const ENTITY_PATH = /^\/management\/(products|categories)\/([0-9a-f-]{36})$/i;

/** "/management/products/<id>" → "商品 › 編輯商品：白玫瑰美白精萃" */
async function describe(paths: string[]): Promise<Map<string, string>> {
  const ids = { products: new Set<string>(), categories: new Set<string>() };
  for (const path of paths) {
    const match = ENTITY_PATH.exec(path);
    if (match) ids[match[1].toLowerCase() as "products" | "categories"].add(match[2]);
  }
  const [productRows, categoryRows] = await Promise.all([
    ids.products.size
      ? db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, [...ids.products]))
      : [],
    ids.categories.size
      ? db.select({ id: categories.id, name: categories.name }).from(categories).where(inArray(categories.id, [...ids.categories]))
      : [],
  ]);
  const names = new Map([...productRows, ...categoryRows].map((r) => [r.id, historyLabel(r.name)]));

  const labels = new Map<string, string>();
  for (const path of paths) {
    const screen = getBreadcrumbs(path)
      .map((crumb) => crumb.title)
      .join(" › ");
    const name = names.get(ENTITY_PATH.exec(path)?.[2] ?? "");
    labels.set(path, name ? `${screen}：${name}` : screen || path);
  }
  return labels;
}

/**
 * Heartbeat of one browser tab of the management panel. POST JSON { tabId, path, editing, away, leave? }.
 * Stores where this tab is and answers with everybody else who is online: { others: PresenceUser[] }.
 * Nothing is kept as history; stale rows are swept now and then.
 */
export async function POST(req: NextRequest) {
  const session = await auth();
  const me = session?.user?.id;
  if (!me) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const tabId = typeof body?.tabId === "string" && TAB_ID.test(body.tabId) ? body.tabId : null;
  const path = typeof body?.path === "string" && body.path.startsWith("/management") ? body.path.slice(0, 300) : null;
  if (!tabId || !path) return Response.json({ error: "Invalid request" }, { status: 400 });

  if (body?.leave === true) {
    await db.delete(adminPresence).where(and(eq(adminPresence.adminId, me), eq(adminPresence.tabId, tabId)));
    return new Response(null, { status: 204 });
  }

  const now = new Date();
  const values = { path, editing: body?.editing === true, away: body?.away === true, updatedAt: now };
  try {
    await db
      .insert(adminPresence)
      .values({ adminId: me, tabId, ...values })
      .onConflictDoUpdate({ target: [adminPresence.adminId, adminPresence.tabId], set: values });
  } catch {
    // The account was deleted while its session is still valid.
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Tabs closed without saying goodbye: swept by roughly one heartbeat in fifty.
  if (Math.random() < 0.02) {
    await db.delete(adminPresence).where(lt(adminPresence.updatedAt, new Date(now.getTime() - 24 * 60 * 60_000)));
  }

  const rows = await db
    .select({
      id: admins.id,
      name: admins.name,
      email: admins.email,
      image: admins.image,
      path: adminPresence.path,
      editing: adminPresence.editing,
      away: adminPresence.away,
      updatedAt: adminPresence.updatedAt,
    })
    .from(adminPresence)
    .innerJoin(admins, eq(admins.id, adminPresence.adminId))
    .where(and(ne(adminPresence.adminId, me), eq(admins.status, "active"), gt(adminPresence.updatedAt, new Date(now.getTime() - PRESENCE.awayMs))));
  // A visible tab reports every few seconds; one that stopped without turning "away" was closed.
  const live = rows.filter((r) => r.away || now.getTime() - r.updatedAt.getTime() < PRESENCE.onlineMs);
  const labels = await describe([...new Set(live.map((r) => r.path))]);

  const users = new Map<string, PresenceUser>();
  for (const r of live) {
    const user = users.get(r.id) ?? { id: r.id, name: r.name ?? "", email: r.email, image: r.image, away: true, tabs: [] };
    user.tabs.push({ path: r.path, label: labels.get(r.path) ?? r.path, editing: r.editing && !r.away, away: r.away });
    if (!r.away) user.away = false;
    users.set(r.id, user);
  }
  const others = [...users.values()]
    .map((u) => ({ ...u, tabs: u.tabs.sort((a, b) => Number(a.away) - Number(b.away)) }))
    .sort((a, b) => Number(a.away) - Number(b.away) || (a.name || a.email).localeCompare(b.name || b.email));
  return Response.json({ others });
}
