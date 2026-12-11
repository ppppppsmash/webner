import { inArray } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { auth } from "@/auth";
import { db } from "@/db";
import { categories, products } from "@/db/schema";
import { historyLabel } from "@/lib/history-log";
import { isLivePath } from "@/lib/live/protocol";
import { PRESENCE_ENTITY_PATH } from "@/lib/presence";

/**
 * Names for the edit screens other administrators have open. POST JSON { paths } → { names: { [path]: name } },
 * e.g. "/management/products/<id>" → "白玫瑰美白精萃". The realtime relay only knows pathnames; the browser
 * builds the rest of the label itself (lib/presence.ts `screenLabel`).
 */
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await req.json().catch(() => null)) as { paths?: unknown } | null;
  const paths = Array.isArray(body?.paths) ? body.paths.filter(isLivePath).slice(0, 100) : [];

  const ids = { products: new Map<string, string>(), categories: new Map<string, string>() };
  for (const path of paths) {
    const match = PRESENCE_ENTITY_PATH.exec(path);
    if (match) ids[match[1].toLowerCase() as "products" | "categories"].set(match[2], path);
  }
  const [productRows, categoryRows] = await Promise.all([
    ids.products.size
      ? db.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, [...ids.products.keys()]))
      : [],
    ids.categories.size
      ? db.select({ id: categories.id, name: categories.name }).from(categories).where(inArray(categories.id, [...ids.categories.keys()]))
      : [],
  ]);

  const names: Record<string, string> = {};
  for (const row of productRows) names[ids.products.get(row.id)!] = historyLabel(row.name);
  for (const row of categoryRows) names[ids.categories.get(row.id)!] = historyLabel(row.name);
  return Response.json({ names });
}
