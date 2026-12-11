"use client";

import { RefreshCwIcon, UsersIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import PartySocket from "partysocket";
import { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { t } from "@/lib/i18n/admin";
import { focusOf } from "@/lib/live/fields";
import {
  LIVE_LIMITS,
  LIVE_PARTY,
  LIVE_ROOM,
  LIVE_UNAUTHORIZED,
  type ClientMessage,
  type LiveChange,
  type LiveFocus,
  type LivePeer,
  type LiveTab,
  type LiveUser,
  type ServerMessage,
} from "@/lib/live/protocol";
import { isEditPath, listPathOf, PRESENCE_ENTITY_PATH, screenLabel, type PresenceUser } from "@/lib/presence";
import { cn } from "@/lib/utils";

type LiveState = {
  /** Every other browser tab in the room (the other tabs of this administrator included) */
  peers: LivePeer[];
  /** This administrator; null until the relay answered */
  me: string | null;
  /** Names of the products / categories whose edit screens are open somewhere */
  names: Record<string, string>;
  /** The last "somebody just saved / deleted this" and the screen it was about */
  change: { path: string; kind: LiveChange["kind"]; by: LiveUser } | null;
};

const EMPTY: LiveState = { peers: [], me: null, names: {}, change: null };
const LiveContext = createContext<{ state: LiveState; dismissChange: () => void }>({ state: EMPTY, dismissChange: () => {} });

/** The tabs of the other administrators, as the relay reports them (for the cursor and field overlay). */
export function useLivePeers(): LivePeer[] {
  const { peers, me } = useContext(LiveContext).state;
  return useMemo(() => peers.filter((peer) => peer.user.id !== me), [peers, me]);
}

/** The other administrators who have the management panel open (empty until the relay answered). */
export function usePresence(): PresenceUser[] {
  const peers = useLivePeers();
  const { names } = useContext(LiveContext).state;
  return useMemo(() => {
    const users = new Map<string, PresenceUser>();
    for (const peer of peers) {
      const user = users.get(peer.user.id) ?? { ...peer.user, away: true, tabs: [] };
      user.tabs.push({
        path: peer.path,
        label: screenLabel(peer.path, names[peer.path]),
        editing: peer.editing && !peer.away,
        away: peer.away,
        focus: peer.away ? null : peer.focus,
      });
      if (!peer.away) user.away = false;
      users.set(peer.user.id, user);
    }
    return [...users.values()]
      .map((u) => ({ ...u, tabs: u.tabs.sort((a, b) => Number(a.away) - Number(b.away)) }))
      .sort((a, b) => Number(a.away) - Number(b.away) || (a.name || a.email).localeCompare(b.name || b.email));
  }, [peers, names]);
}

// What this tab tells the others, kept outside React: forms and DOM events set it, the socket reads it,
// and nothing needs to re-render when it changes.
let editingNow = false;
let focusNow: LiveFocus | null = null;
let onTabChange: (() => void) | null = null;
let sendNow: ((message: ClientMessage) => void) | null = null;
const listeners = new Set<(message: ServerMessage) => void>();

/** Called by a form with its "has unsaved changes" flag, so the others see "editing". */
export function usePresenceEditing(dirty: boolean) {
  useEffect(() => {
    if (editingNow !== dirty) {
      editingNow = dirty;
      onTabChange?.();
    }
    return () => {
      if (editingNow) {
        editingNow = false;
        onTabChange?.();
      }
    };
  }, [dirty]);
}

/**
 * Tells the others that these screens (pathnames of edit screens) were just saved or deleted, so a form that still
 * shows the older version can say so at once. Call it after the server action succeeded. Does nothing while offline:
 * the save conflict check on the server is what actually protects the data.
 */
export function announceChange(kind: LiveChange["kind"], paths: string[]) {
  if (paths.length) sendNow?.({ t: "change", kind, paths: paths.slice(0, LIVE_LIMITS.paths) });
}

/** For the overlay: raw messages of the relay (pointer positions do not go through React state). */
export function onLiveMessage(listener: (message: ServerMessage) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** For the overlay: this tab's pointer. Dropped while the relay is not connected. */
export const sendLive = (message: ClientMessage) => sendNow?.(message);

type Pass = { host: string | null; token?: string; userId?: string };

async function fetchPass(): Promise<Pass | null> {
  try {
    const res = await fetch("/api/presence/token", { cache: "no-store" });
    return res.ok ? ((await res.json()) as Pass) : null;
  } catch {
    return null;
  }
}

/**
 * Keeps one WebSocket to the realtime relay (party/live.ts) while the management panel is open and provides what
 * comes through it: who is where, and "this screen was just saved". The relay only takes part if LIVE_HOST and
 * LIVE_SECRET are set; without it the panel simply shows nobody else.
 */
export function PresenceProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<LiveState>(EMPTY);
  // Set by <CurrentPath> (the pathname is URL data: it has to be read inside a Suspense boundary).
  const path = useRef("");

  useEffect(() => {
    let closed = false;
    let ready = false;
    let refused = 0;
    let socket: PartySocket | null = null;

    const tab = (): LiveTab => ({ path: path.current || "/management", editing: editingNow, away: document.hidden, focus: focusNow });
    const send = (message: ClientMessage) => {
      if (ready && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    };
    const sendTab = () => send({ t: "tab", ...tab() });

    const onMessage = (event: MessageEvent) => {
      let message: ServerMessage;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      switch (message.t) {
        case "welcome": {
          const { peers } = message;
          ready = true;
          refused = 0;
          setState((s) => ({ ...s, peers }));
          // Anything that changed between the hello and its answer.
          sendTab();
          break;
        }
        case "join": {
          const { peer } = message;
          setState((s) => ({ ...s, peers: s.peers.filter((p) => p.id !== peer.id).concat(peer) }));
          break;
        }
        case "tab": {
          const { id, path: at, editing, away, focus } = message;
          setState((s) => ({ ...s, peers: s.peers.map((p) => (p.id === id ? { ...p, path: at, editing, away, focus } : p)) }));
          break;
        }
        case "leave": {
          const { id } = message;
          setState((s) => ({ ...s, peers: s.peers.filter((p) => p.id !== id) }));
          break;
        }
        case "change": {
          const { by, kind, paths } = message;
          const here = path.current;
          if (paths.includes(here)) setState((s) => ({ ...s, change: { path: here, kind, by } }));
          break;
        }
      }
      listeners.forEach((listener) => listener(message));
    };

    const connect = async () => {
      const pass = await fetchPass();
      if (closed || !pass?.host || !pass.token) return;
      let token: string | null = pass.token;
      setState((s) => ({ ...s, me: pass.userId ?? null }));

      socket = new PartySocket({ host: pass.host, party: LIVE_PARTY, room: LIVE_ROOM });
      socket.addEventListener("open", async () => {
        ready = false;
        // The first pass is still fresh; a reconnection needs a new one.
        const fresh: string | null = token ?? (await fetchPass())?.token ?? null;
        token = null;
        if (closed) return;
        // Logged out in the meantime: stop trying.
        if (!fresh) return socket?.close();
        if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ t: "hello", token: fresh, tab: tab() } satisfies ClientMessage));
      });
      socket.addEventListener("message", onMessage);
      socket.addEventListener("close", (event) => {
        ready = false;
        setState((s) => ({ ...s, peers: [] }));
        listeners.forEach((listener) => listener({ t: "welcome", self: "", peers: [] }));
        // The relay does not accept our passes (different LIVE_SECRET): no point in knocking forever.
        if (event.code === LIVE_UNAUTHORIZED && ++refused >= 3) socket?.close();
      });
    };
    void connect();

    const onFocus = (event: FocusEvent) => {
      const next = event.type === "focusout" ? null : focusOf(event.target);
      if (next?.label === focusNow?.label && next?.nth === focusNow?.nth) return;
      focusNow = next;
      sendTab();
    };
    // Moving from one field to the next is a focusout followed by a focusin: only a focus that went nowhere counts.
    const onFocusOut = (event: FocusEvent) => {
      if (!event.relatedTarget) onFocus(event);
    };

    onTabChange = sendTab;
    sendNow = send;
    document.addEventListener("visibilitychange", sendTab);
    document.addEventListener("focusin", onFocus);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      closed = true;
      onTabChange = null;
      sendNow = null;
      focusNow = null;
      document.removeEventListener("visibilitychange", sendTab);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("focusout", onFocusOut);
      socket?.close();
    };
  }, []);

  // Names for the product / category edit screens the others have open.
  const { peers, names } = state;
  useEffect(() => {
    const unknown = [...new Set(peers.map((p) => p.path))].filter((p) => PRESENCE_ENTITY_PATH.test(p) && !(p in names));
    if (!unknown.length) return;
    let cancelled = false;
    void (async () => {
      let found: Record<string, string> = {};
      try {
        const res = await fetch("/api/presence/labels", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ paths: unknown }),
        });
        if (res.ok) found = ((await res.json()) as { names?: Record<string, string> }).names ?? {};
      } catch {
        // Offline: the screen is listed without the name.
      }
      if (cancelled) return;
      // Paths without a name (deleted in the meantime) are remembered as "", so they are not asked for again.
      setState((s) => ({ ...s, names: { ...s.names, ...Object.fromEntries(unknown.map((p) => [p, found[p] ?? ""])) } }));
    })();
    return () => {
      cancelled = true;
    };
  }, [peers, names]);

  const onPath = useCallback((pathname: string) => {
    path.current = pathname;
    // The focus belonged to the previous screen.
    focusNow = null;
    onTabChange?.();
    setState((s) => (s.change && s.change.path !== pathname ? { ...s, change: null } : s));
  }, []);
  const dismissChange = useCallback(() => setState((s) => ({ ...s, change: null })), []);
  const value = useMemo(() => ({ state, dismissChange }), [state, dismissChange]);

  return (
    <LiveContext.Provider value={value}>
      <Suspense fallback={null}>
        <CurrentPath onPath={onPath} />
      </Suspense>
      {children}
    </LiveContext.Provider>
  );
}

/** First report, and a fresh one whenever the screen changes. */
function CurrentPath({ onPath }: { onPath: (pathname: string) => void }) {
  const pathname = usePathname();
  useEffect(() => onPath(pathname), [pathname, onPath]);
  return null;
}

const displayName = (user: PresenceUser) => user.name || user.email;

function UserAvatar({ user, className }: { user: PresenceUser; className?: string }) {
  return (
    <span className={cn("relative inline-flex", className)}>
      <Avatar className="size-7">
        {user.image ? <AvatarImage src={user.image} alt="" /> : null}
        <AvatarFallback className="text-xs">{displayName(user).slice(0, 1).toUpperCase()}</AvatarFallback>
      </Avatar>
      <span
        aria-hidden
        className={cn("absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-background", user.away ? "bg-amber-400" : "bg-emerald-500")}
      />
    </span>
  );
}

/** Header control: how many people are online; opens the list of who is where. */
export function PresenceMenu() {
  const others = usePresence();
  const shown = others.slice(0, 3);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        data-testid="presence-menu"
        aria-label={t.presence.online(others.length + 1)}
        className="flex h-8 items-center gap-1.5 rounded-lg border px-2 text-xs text-muted-foreground transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {shown.length ? (
          <span className="flex -space-x-1.5">
            {shown.map((user) => (
              <UserAvatar key={user.id} user={user} />
            ))}
          </span>
        ) : (
          <UsersIcon className="size-4" />
        )}
        <span className="tabular-nums">{t.presence.online(others.length + 1)}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">{t.presence.title}</p>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {others.length ? (
            others.map((user) => (
              <DropdownMenuLabel key={user.id} data-testid="presence-user" className="flex items-start gap-2.5 py-2 font-normal">
                <UserAvatar user={user} className="mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="flex flex-wrap items-center gap-x-2 text-sm text-foreground">
                    <span className="font-medium break-all">{displayName(user)}</span>
                    <span className="text-xs text-muted-foreground">{user.away ? t.presence.statusAway : t.presence.statusOnline}</span>
                  </p>
                  <ul className="space-y-1">
                    {user.tabs.map((tab, i) => (
                      <li key={`${tab.path}-${i}`} className={cn("flex flex-wrap items-center gap-1.5 text-xs", tab.away && "opacity-60")}>
                        <span className="break-all text-muted-foreground">{tab.label}</span>
                        {tab.editing ? (
                          <Badge variant="secondary" className="h-5 px-1.5 text-[11px]">
                            {t.presence.editing}
                          </Badge>
                        ) : null}
                        {tab.focus ? <span className="text-muted-foreground">{t.presence.focusField(tab.focus.label)}</span> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              </DropdownMenuLabel>
            ))
          ) : (
            <DropdownMenuLabel className="py-3 text-center text-xs font-normal text-muted-foreground">{t.presence.alone}</DropdownMenuLabel>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Shown on top of an edit screen while someone else has the same screen open: saving is last-write-wins,
 * so the two should talk before they both save. A warning only; nothing is locked.
 */
export function PresenceNotice() {
  return (
    <Suspense fallback={null}>
      <Notice />
    </Suspense>
  );
}

function Notice() {
  const pathname = usePathname();
  const others = usePresence();
  const { state, dismissChange } = useContext(LiveContext);
  const change = state.change?.path === pathname ? state.change : null;
  const shared = isEditPath(pathname) && !pathname.endsWith("/new");

  const here = shared ? others.filter((user) => user.tabs.some((tab) => tab.path === pathname && !tab.away)) : [];
  const editing = here.filter((user) => user.tabs.some((tab) => tab.path === pathname && tab.editing));
  const names = (users: PresenceUser[]) => users.map(displayName).join(t.presence.separator);
  if (!change && !here.length) return null;

  return (
    <div className="space-y-3">
      {change ? (
        <div
          role="alert"
          data-testid="live-change"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-3 text-sm text-sky-900 dark:text-sky-200"
        >
          <RefreshCwIcon className="size-4 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1 basis-60">
            <span className="font-medium">
              {change.kind === "deleted" ? t.presence.changeDeleted(change.by.name || change.by.email) : t.presence.changeSaved(change.by.name || change.by.email)}
            </span>{" "}
            {change.kind === "deleted" ? null : t.presence.changeHint}
          </p>
          <div className="flex shrink-0 gap-2">
            {change.kind === "deleted" ? (
              <Button size="sm" variant="outline" nativeButton={false} render={<Link href={listPathOf(pathname)} />}>
                {t.presence.backToList}
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
                {t.presence.reload}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={dismissChange}>
              {t.presence.dismiss}
            </Button>
          </div>
        </div>
      ) : null}
      {here.length ? (
        <div
          role="status"
          data-testid="presence-notice"
          className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200"
        >
          <span className="flex shrink-0 -space-x-1.5">
            {here.slice(0, 3).map((user) => (
              <UserAvatar key={user.id} user={user} />
            ))}
          </span>
          <p>
            <span className="font-medium">{editing.length ? t.presence.samePageEditing(names(editing)) : t.presence.samePage(names(here))}</span>{" "}
            {t.presence.overwriteWarning}
          </p>
        </div>
      ) : null}
    </div>
  );
}
