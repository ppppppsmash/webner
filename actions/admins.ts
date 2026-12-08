"use server";

import bcrypt from "bcryptjs";
import { and, eq, gt } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { db } from "@/db";
import { admins } from "@/db/schema";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import { normalizeEmail } from "@/lib/auth/admins";
import { requireAdmin, requireOwner } from "@/lib/auth/guard";
import { adminSnapshot, diffSnapshots, recordHistory } from "@/lib/history-log";
import { t } from "@/lib/i18n/admin";
import { countAdmins } from "@/lib/queries/admins";
import {
  ADMIN_LIMIT,
  INVITE_TTL_MS,
  inviteAdminSchema,
  changePasswordSchema,
  setPasswordSchema,
  type ChangePasswordInput,
  type InviteAdminInput,
  type SetPasswordInput,
} from "@/lib/validation/admin";

const PATH = "/management/admins";

const newToken = () => crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");

/** Link on the domain the owner is using right now, so no per-environment setting is needed. */
async function inviteUrl(token: string) {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto")?.split(",")[0] ?? (host?.startsWith("localhost") ? "http" : "https");
  const base = host ? `${proto}://${host}` : (process.env.AUTH_URL?.replace(/\/$/, "") ?? "");
  return `${base}/management/invite/${token}`;
}

/** Owner-only: adds an email to the allow-list and returns the invitation link. */
export async function inviteAdmin(input: InviteAdminInput): Promise<ActionResult<{ id: string; inviteUrl: string }>> {
  const me = await requireOwner();

  const parsed = inviteAdminSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(issue?.message ?? t.common.somethingWentWrong, issue?.path.join("."));
  }
  const email = normalizeEmail(parsed.data.email);

  if ((await countAdmins()) >= ADMIN_LIMIT) return fail(t.admins.limitReached);
  const exists = await db.query.admins.findFirst({ where: eq(admins.email, email), columns: { id: true } });
  if (exists) return fail(t.admins.emailExists, "email");

  const token = newToken();
  const [row] = await db
    .insert(admins)
    .values({
      email,
      name: parsed.data.name || null,
      role: parsed.data.role,
      status: "invited",
      inviteToken: token,
      inviteExpiresAt: new Date(Date.now() + INVITE_TTL_MS),
      invitedById: me.id,
    })
    .returning({ id: admins.id });
  await recordHistory({
    action: "admin.invite",
    actor: me,
    target: { type: "admin", id: row.id, label: email },
    changes: diffSnapshots({}, { email, name: parsed.data.name || null, role: parsed.data.role }),
  });

  revalidatePath(PATH);
  return ok({ id: row.id, inviteUrl: await inviteUrl(token) });
}

/**
 * Owner-only: issues a fresh link to the set-password page. For an invited account it is the invitation again;
 * for an active one it lets the person set a new password (the old one keeps working until they do).
 */
export async function regenerateInvite(id: string): Promise<ActionResult<{ inviteUrl: string }>> {
  const me = await requireOwner();
  const target = await db.query.admins.findFirst({ where: eq(admins.id, id) });
  if (!target) return fail(t.common.somethingWentWrong);
  if (target.status === "disabled") return fail(t.admins.statusDisabled);

  const token = newToken();
  await db
    .update(admins)
    .set({ inviteToken: token, inviteExpiresAt: new Date(Date.now() + INVITE_TTL_MS) })
    .where(eq(admins.id, id));
  await recordHistory({
    action: target.status === "active" ? "admin.password_link" : "admin.reinvite",
    actor: me,
    target: { type: "admin", id, label: target.email },
  });
  revalidatePath(PATH);
  return ok({ inviteUrl: await inviteUrl(token) });
}

export async function setAdminStatus(id: string, status: "active" | "disabled"): Promise<ActionResult> {
  const me = await requireOwner();
  if (id === me.id) return fail(t.admins.cannotEditSelf);
  const target = await db.query.admins.findFirst({ where: eq(admins.id, id) });
  if (!target) return fail(t.common.somethingWentWrong);
  if (target.role === "owner") return fail(t.admins.cannotEditOwner);

  await db.update(admins).set({ status }).where(eq(admins.id, id));
  if (target.status !== status) {
    await recordHistory({
      action: status === "disabled" ? "admin.disable" : "admin.enable",
      actor: me,
      target: { type: "admin", id, label: target.email },
      changes: [{ field: "status", before: target.status, after: status }],
    });
  }
  revalidatePath(PATH);
  return ok(undefined);
}

export async function deleteAdmin(id: string): Promise<ActionResult> {
  const me = await requireOwner();
  if (id === me.id) return fail(t.admins.cannotEditSelf);
  const target = await db.query.admins.findFirst({ where: eq(admins.id, id) });
  if (!target) return ok(undefined);
  if (target.role === "owner") return fail(t.admins.cannotEditOwner);

  await db.delete(admins).where(eq(admins.id, id));
  await recordHistory({
    action: "admin.delete",
    actor: me,
    target: { type: "admin", id, label: target.email },
    changes: diffSnapshots(adminSnapshot(target), {}),
  });
  revalidatePath(PATH);
  return ok(undefined);
}

/** Public (token-protected): sets the password and activates the account, or resets the password of an active one. */
export async function acceptInvite(input: SetPasswordInput): Promise<ActionResult> {
  const parsed = setPasswordSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(issue?.message ?? t.common.somethingWentWrong, issue?.path.join("."));
  }

  const target = await db.query.admins.findFirst({
    where: and(eq(admins.inviteToken, parsed.data.token), gt(admins.inviteExpiresAt, new Date())),
  });
  if (!target || target.status === "disabled") return fail(t.invite.invalidToken);

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  await db
    .update(admins)
    .set({ passwordHash, status: "active", inviteToken: null, inviteExpiresAt: null })
    .where(eq(admins.id, target.id));
  // The invited person is not logged in yet: the account itself is recorded as the one who did it.
  await recordHistory({
    // A reset also clears the failed logins counted against the address (lib/auth/login-limit.ts).
    action: target.status === "active" ? "admin.password_reset" : "admin.activate",
    actor: target,
    target: { type: "admin", id: target.id, label: target.email },
    method: "password",
    changes: target.status === "active" ? [] : [{ field: "status", before: target.status, after: "active" }],
  });

  return ok(undefined);
}

/**
 * The logged-in administrator changes their own password. The current one is asked for when the account has one;
 * an account that has only used Google sets its first password here.
 * Sessions that are already open elsewhere stay valid until they expire (JWT sessions, 8 hours).
 */
export async function changeOwnPassword(input: ChangePasswordInput): Promise<ActionResult> {
  const me = await requireAdmin();
  const parsed = changePasswordSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(issue?.message ?? t.common.somethingWentWrong, issue?.path.join("."));
  }

  const account = await db.query.admins.findFirst({ where: eq(admins.id, me.id) });
  if (!account || account.status !== "active") return fail(t.common.somethingWentWrong);
  if (account.passwordHash) {
    if (!(await bcrypt.compare(parsed.data.currentPassword, account.passwordHash))) return fail(t.account.wrongPassword, "currentPassword");
    if (await bcrypt.compare(parsed.data.password, account.passwordHash)) return fail(t.account.samePassword, "password");
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  // A pending reset link would let someone else overwrite the password just chosen: it is withdrawn.
  await db.update(admins).set({ passwordHash, inviteToken: null, inviteExpiresAt: null }).where(eq(admins.id, account.id));
  await recordHistory({
    action: "admin.password_change",
    actor: me,
    target: { type: "admin", id: account.id, label: account.email },
    method: "password",
  });
  return ok(undefined);
}

/** Any admin may read their own role; used to hide owner-only controls. */
export async function currentAdminRole() {
  const me = await requireAdmin();
  return me.role;
}
