import type { LocalizedText } from "@/lib/i18n/locales";
import type { ProductBadge } from "@/lib/product-badges";

/**
 * History of the management panel: logins and every change made by an administrator.
 * Constants and types only (no drizzle / server imports): the history screen (client) reads them too.
 * Written by lib/history-log.ts, read by lib/queries/history.ts.
 */

/** `auth` = login history, `operation` = changes to products, categories, media, administrators, settings. */
export const HISTORY_KINDS = ["operation", "auth"] as const;
export type HistoryKind = (typeof HISTORY_KINDS)[number];

export const AUTH_ACTIONS = ["login.success", "login.failed", "logout"] as const;

export const OPERATION_ACTIONS = [
  "product.create",
  "product.duplicate",
  "product.update",
  "product.delete",
  "product.restore",
  "product.visibility",
  "product.reorder",
  "product.import",
  "category.create",
  "category.update",
  "category.delete",
  "category.reorder",
  "media.upload",
  "media.delete",
  "admin.invite",
  "admin.reinvite",
  "admin.password_link",
  "admin.password_reset",
  "admin.password_change",
  "admin.activate",
  "admin.enable",
  "admin.disable",
  "admin.delete",
  "settings.update",
] as const;

export type AuthAction = (typeof AUTH_ACTIONS)[number];
export type OperationAction = (typeof OPERATION_ACTIONS)[number];
export type HistoryAction = AuthAction | OperationAction;

export const isAuthAction = (action: string): action is AuthAction => (AUTH_ACTIONS as readonly string[]).includes(action);

export const HISTORY_TARGETS = ["product", "category", "media", "admin", "settings"] as const;
export type HistoryTarget = (typeof HISTORY_TARGETS)[number];

export const LOGIN_METHODS = ["password", "google"] as const;
export type LoginMethod = (typeof LOGIN_METHODS)[number];

/** Why a login was refused. */
export const LOGIN_FAIL_REASONS = ["unknown_email", "wrong_password", "disabled", "not_activated", "rate_limited"] as const;
export type LoginFailReason = (typeof LOGIN_FAIL_REASONS)[number];

/**
 * One changed field. `field` is a key the history screen turns into a label ("name.de", "visibility", "images" …).
 * Lists (images, categories, tags …) are kept as arrays so the screen can show what was added and removed.
 * Both sides null: the field changed in a way that has no text to show (rich text formatting only).
 */
export type HistoryValue = string | string[] | null;
export type HistoryChange = { field: string; before: HistoryValue; after: HistoryValue };

/**
 * The whole content of a product before a change or a deletion, so that the history line can put it back
 * (lib/product-restore.ts writes it, actions/product-restore.ts reads it). Status, schedule and position are not kept.
 */
export type ProductRestore = {
  name: LocalizedText;
  summary: LocalizedText;
  description: LocalizedText;
  seoTitle: LocalizedText;
  seoDescription: LocalizedText;
  slug: string;
  volume: string | null;
  itemName: string | null;
  externalUrl: string | null;
  isFeatured: boolean;
  badge: ProductBadge | null;
  tags: string[];
  images: { url: string; alt: string | null }[];
  videos: { kind: "file" | "embed"; url: string; title: string | null }[];
  categoryIds: string[];
  relatedIds: string[];
};

export type HistoryDetails = {
  changes?: HistoryChange[];
  /** Product lines only. Left out of the history list (lib/queries/history.ts), which only says whether it is there. */
  restore?: ProductRestore;
  method?: LoginMethod;
  reason?: LoginFailReason;
};

export const HISTORY_PAGE_SIZE = 50;
