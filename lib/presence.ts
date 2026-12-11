import type { LiveFocus } from "@/lib/live/protocol";
import { getBreadcrumbs } from "@/lib/management-nav";

/**
 * "Who is online, on which screen" of the management panel, as the screens show it. The browser builds this from
 * what the realtime relay sends (lib/live/protocol.ts, components/management/presence.tsx). No server imports.
 */
export type PresenceTab = {
  path: string;
  /** Screen name in words, e.g. "商品 › 編輯商品：白玫瑰美白精萃" */
  label: string;
  editing: boolean;
  away: boolean;
  /** The form field this tab is typing in */
  focus: LiveFocus | null;
};

export type PresenceUser = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  /** No visible tab: every tab of this person is in the background */
  away: boolean;
  tabs: PresenceTab[];
};

/** Edit screen of one product / category: [1] is the kind, [2] the id. */
export const PRESENCE_ENTITY_PATH = /^\/management\/(products|categories)\/([0-9a-f-]{36})$/i;

/** Screens where two people saving at the same time overwrite each other. */
export const isEditPath = (path: string) =>
  /^\/management\/(products|categories)\/(new|[0-9a-f-]{36})$/i.test(path) || path === "/management/settings";

/** "/management/products/<id>" → "商品 › 編輯商品：白玫瑰美白精萃" (the name comes from /api/presence/labels). */
export function screenLabel(path: string, name?: string) {
  const screen = getBreadcrumbs(path)
    .map((crumb) => crumb.title)
    .join(" › ");
  return name ? `${screen}：${name}` : screen || path;
}

/** The list a product / category edit screen belongs to. */
export const listPathOf = (path: string) => path.replace(/\/[^/]+$/, "");
