import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { admins } from "@/db/schema";
import { NavUser } from "./nav-user";

/** Server side: reads the session (runtime data) and hands plain props to the client menu. */
export async function SidebarUser() {
  const session = await auth();
  const user = session?.user;
  if (!user) return null;
  // Only whether a password exists: the menu offers "change" (asks for the current one) or "set" (Google-only account).
  const account = await db.query.admins.findFirst({ where: eq(admins.id, user.id), columns: { passwordHash: true } });
  return (
    <NavUser
      name={user.name ?? null}
      email={user.email ?? null}
      image={user.image ?? null}
      role={user.role}
      hasPassword={Boolean(account?.passwordHash)}
    />
  );
}
