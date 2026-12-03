import bcrypt from "bcryptjs";
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { z } from "zod";
import { authConfig } from "./auth.config";
import { activateByGoogle, findAdminByEmail, markLogin, normalizeEmail } from "./lib/auth/admins";
import { loginBlock } from "./lib/auth/login-limit";
import { recordHistory } from "./lib/history-log";
import type { LoginFailReason } from "./lib/history";

const credentialsSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    ...authConfig.providers,
    Credentials({
      credentials: {
        email: { type: "email" },
        password: { type: "password" },
      },
      async authorize(raw) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;

        const admin = await findAdminByEmail(parsed.data.email);
        const refuse = async (reason: LoginFailReason) => {
          // The address that was typed is kept even when no such account exists; the password never is.
          await recordHistory({
            action: "login.failed",
            actor: admin ?? { email: normalizeEmail(parsed.data.email) },
            method: "password",
            reason,
          });
          return null;
        };
        // Checked before the password, so a locked account stays locked even for the right password.
        if (await loginBlock(normalizeEmail(parsed.data.email))) return refuse("rate_limited");
        if (!admin) return refuse("unknown_email");
        if (admin.status === "disabled") return refuse("disabled");
        if (admin.status !== "active" || !admin.passwordHash) return refuse("not_activated");

        const ok = await bcrypt.compare(parsed.data.password, admin.passwordHash);
        if (!ok) return refuse("wrong_password");

        await markLogin(admin.id);
        await recordHistory({ action: "login.success", actor: admin, method: "password" });
        return {
          id: admin.id,
          email: admin.email,
          name: admin.name,
          image: admin.image,
          role: admin.role,
        };
      },
    }),
  ],
  callbacks: {
    ...authConfig.callbacks,
    async signIn({ account, profile, user }) {
      if (account?.provider !== "google") return true;

      const email = profile?.email;
      if (!email) return false;

      // Allow-list: only invited admins may log in with Google.
      const admin = await findAdminByEmail(email);
      if (!admin || admin.status === "disabled") {
        await recordHistory({
          action: "login.failed",
          actor: admin ?? { email: normalizeEmail(email), name: profile?.name },
          method: "google",
          reason: admin ? "disabled" : "unknown_email",
        });
        return false;
      }

      if (admin.status === "invited") {
        await activateByGoogle(admin.id, { name: profile?.name, image: profile?.picture as string | undefined });
        await recordHistory({
          action: "admin.activate",
          actor: admin,
          target: { type: "admin", id: admin.id, label: admin.email },
          method: "google",
          changes: [{ field: "status", before: "invited", after: "active" }],
        });
      } else {
        await markLogin(admin.id, { name: profile?.name, image: profile?.picture as string | undefined });
      }

      await recordHistory({ action: "login.success", actor: { ...admin, name: admin.name ?? profile?.name }, method: "google" });

      // Hand the database identity to the jwt callback.
      user.id = admin.id;
      user.role = admin.role;
      return true;
    },
  },
});
