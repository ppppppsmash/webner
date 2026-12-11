// Wire format shared by the realtime relay Worker (party/live.ts) and the management panel
// (components/management/presence.tsx). Kept dependency-free so both sides can import it.

/** PartyServer route: wss://<host>/parties/live/management */
export const LIVE_PARTY = "live";
export const LIVE_ROOM = "management";

/** Who a connection belongs to. Comes from the signed token, never from the browser. */
export type LiveUser = {
  id: string;
  name: string;
  email: string;
  image: string | null;
};

/** The form field a tab has the keyboard focus in: the text of its label, and which one if several share it. */
export type LiveFocus = { label: string; nth: number };

/** What one browser tab says about itself. */
export type LiveTab = {
  /** Pathname of the screen, e.g. /management/products/<id> */
  path: string;
  /** The form on the screen has unsaved changes */
  editing: boolean;
  /** The tab is in the background */
  away: boolean;
  focus: LiveFocus | null;
};

/**
 * Pointer position inside the content area: x as a fraction of its width, y in px from its top
 * (the area scrolls with the page, so the same point stays on the same row at any window width).
 */
export type LivePoint = { x: number; y: number };

/** One browser tab of one administrator. */
export type LivePeer = LiveTab & {
  /** Connection id */
  id: string;
  user: LiveUser;
  at?: LivePoint;
};

/** Something was written to the database: the screens (pathnames) it belongs to. */
export type LiveChange = { kind: "saved" | "deleted"; paths: string[] };

export type ClientMessage =
  /** First message of every (re)connection. Nothing is relayed to or from a connection before it. */
  | { t: "hello"; token: string; tab: LiveTab }
  | ({ t: "tab" } & LiveTab)
  | ({ t: "move" } & LivePoint)
  /** Pointer left the content area or the tab went to the background. */
  | { t: "hide" }
  | ({ t: "change" } & LiveChange);

export type ServerMessage =
  | { t: "welcome"; self: string; peers: LivePeer[] }
  | { t: "join"; peer: LivePeer }
  | ({ t: "tab"; id: string } & LiveTab)
  | ({ t: "move"; id: string } & LivePoint)
  | { t: "hide"; id: string }
  | { t: "leave"; id: string }
  | ({ t: "change"; by: LiveUser } & LiveChange);

/** Close code for a connection whose token was refused. */
export const LIVE_UNAUTHORIZED = 4401;

export const LIVE_LIMITS = {
  path: 200,
  label: 60,
  paths: 500,
  /** Bytes of one client message (the hello carries the token) */
  message: 4096,
  /** `change` lists up to `paths` screens, so it gets more room */
  changeMessage: 40_000,
} as const;

const PATH = /^\/management(\/[A-Za-z0-9\-_/]*)?$/;

export const isLivePath = (value: unknown): value is string =>
  typeof value === "string" && value.length <= LIVE_LIMITS.path && PATH.test(value);

/** Reads a tab state from untrusted input; null if it is not one. */
export function parseLiveTab(value: unknown): LiveTab | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (!isLivePath(v.path)) return null;
  let focus: LiveFocus | null = null;
  if (v.focus && typeof v.focus === "object") {
    const f = v.focus as Record<string, unknown>;
    if (typeof f.label === "string" && f.label.length > 0 && f.label.length <= LIVE_LIMITS.label && Number.isInteger(f.nth)) {
      const nth = f.nth as number;
      if (nth >= 0 && nth < 100) focus = { label: f.label, nth };
    }
  }
  return { path: v.path, editing: v.editing === true, away: v.away === true, focus };
}

/** Label colours for cursors and field markers; each holds white text in both themes. */
export const LIVE_COLORS = ["#e5484d", "#0090ff", "#30a46c", "#8e4ec6", "#d6409f", "#12a594", "#3e63dd", "#ab6400"];

/** The same person gets the same colour on every screen. */
export function liveColor(userId: string) {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  return LIVE_COLORS[hash % LIVE_COLORS.length];
}
