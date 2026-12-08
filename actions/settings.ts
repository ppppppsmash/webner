"use server";

import { revalidatePath, updateTag } from "next/cache";
import { CACHE_TAGS } from "@/lib/cache-tags";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import { requireAdmin } from "@/lib/auth/guard";
import { diffSnapshots, recordHistory, settingsSnapshot } from "@/lib/history-log";
import { t } from "@/lib/i18n/admin";
import { CONFLICT_FIELD, isStale, type SaveGuard } from "@/lib/save-conflict";
import { conflictMessage } from "@/lib/save-conflict-message";
import { getSiteSettings, getSiteSettingsUpdatedAt, saveSiteSettings, siteSettingsSchema, type SiteSettingsInput } from "@/lib/settings";

/** Save the settings. `guard`: see `saveProduct` (lib/save-conflict.ts). */
export async function updateSiteSettings(input: SiteSettingsInput, guard?: SaveGuard): Promise<ActionResult<{ updatedAt: string }>> {
  const me = await requireAdmin();
  const parsed = siteSettingsSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail(issue?.message ?? t.common.somethingWentWrong, issue?.path.join("."));
  }
  if (isStale(await getSiteSettingsUpdatedAt(), guard)) return fail(await conflictMessage("settings", null), CONFLICT_FIELD);
  const before = await getSiteSettings();
  const updatedAt = await saveSiteSettings(parsed.data);
  await recordHistory({
    action: "settings.update",
    actor: me,
    target: { type: "settings" },
    changes: diffSnapshots(settingsSnapshot(before), settingsSnapshot(parsed.data)),
  });
  revalidatePath("/management/settings");
  updateTag(CACHE_TAGS.settings);
  return ok({ updatedAt: updatedAt.toISOString() });
}
