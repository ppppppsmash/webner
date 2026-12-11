import { and, eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { admins } from "@/db/schema";
import { signLiveToken } from "@/lib/live/token";

/**
 * Where the realtime relay of the management panel is (party/live.ts) and a short-lived pass for it:
 * { host, token, userId }. The pass names the administrator, so the relay never has to ask the database.
 * { host: null } while LIVE_HOST / LIVE_SECRET are not set: the panel then works without realtime.
 */
export async function GET() {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const host = process.env.LIVE_HOST?.trim();
  const secret = process.env.LIVE_SECRET?.trim();
  if (!host || !secret) return Response.json({ host: null }, { headers: { "cache-control": "no-store" } });

  // The session is a JWT: check that the account still exists and is in use.
  const [admin] = await db
    .select({ name: admins.name, email: admins.email, image: admins.image })
    .from(admins)
    .where(and(eq(admins.id, id), eq(admins.status, "active")))
    .limit(1);
  if (!admin) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const image = admin.image && admin.image.length <= 300 ? admin.image : null;
  const token = await signLiveToken({ id, name: (admin.name ?? "").slice(0, 80), email: admin.email.slice(0, 120), image }, secret);
  return Response.json({ host, token, userId: id }, { headers: { "cache-control": "no-store" } });
}
