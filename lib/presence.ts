/**
 * "Who is online, on which screen" of the management panel. Shared by the browser and the server
 * (no drizzle / server imports). The browser sends a heartbeat per tab to /api/presence and gets the others back.
 */
export const PRESENCE = {
  /** How often an open, visible tab reports itself */
  intervalMs: 15_000,
  /** A visible tab that has not reported for this long counts as closed */
  onlineMs: 45_000,
  /** A background tab is listed as "away" for this long, then dropped */
  awayMs: 30 * 60_000,
} as const;

export type PresenceBeat = {
  tabId: string;
  path: string;
  /** The form on the screen has unsaved changes */
  editing: boolean;
  /** The tab went to the background */
  away: boolean;
  /** The tab is being closed: forget it */
  leave?: boolean;
};

export type PresenceTab = {
  path: string;
  /** Screen name in words, e.g. "商品 › 編輯商品：白玫瑰美白精萃" */
  label: string;
  editing: boolean;
  away: boolean;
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

/** Screens where two people saving at the same time overwrite each other. */
export const isEditPath = (path: string) =>
  /^\/management\/(products|categories)\/(new|[0-9a-f-]{36})$/i.test(path) || path === "/management/settings";
