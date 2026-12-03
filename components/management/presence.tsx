"use client";

import { UsersIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { createContext, Suspense, useCallback, useContext, useEffect, useRef, useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { t } from "@/lib/i18n/admin";
import { isEditPath, PRESENCE, type PresenceBeat, type PresenceUser } from "@/lib/presence";
import { cn } from "@/lib/utils";

const PresenceContext = createContext<PresenceUser[]>([]);

/** The other administrators who have the management panel open (empty until the first heartbeat answers). */
export const usePresence = () => useContext(PresenceContext);

// Whether the form on the current screen has unsaved changes. Kept outside React: forms set it,
// the heartbeat reads it, and nothing needs to re-render when it changes.
let editingNow = false;
let onEditingChange: (() => void) | null = null;

/** Called by a form with its "has unsaved changes" flag, so the others see "editing". */
export function usePresenceEditing(dirty: boolean) {
  useEffect(() => {
    if (editingNow !== dirty) {
      editingNow = dirty;
      onEditingChange?.();
    }
    return () => {
      if (editingNow) {
        editingNow = false;
        onEditingChange?.();
      }
    };
  }, [dirty]);
}

function tabId(): string {
  const KEY = "webner_presence_tab";
  try {
    const stored = sessionStorage.getItem(KEY);
    if (stored) return stored;
    const created = crypto.randomUUID();
    sessionStorage.setItem(KEY, created);
    return created;
  } catch {
    return crypto.randomUUID();
  }
}

/**
 * Reports this tab to /api/presence every PRESENCE.intervalMs while it is visible (and at once on navigation or
 * when a form becomes dirty), and provides what comes back. A background tab says "away" once and then stays silent.
 */
export function PresenceProvider({ children }: { children: React.ReactNode }) {
  const [others, setOthers] = useState<PresenceUser[]>([]);
  // Set by <CurrentPath> (the pathname is URL data: it has to be read inside a Suspense boundary).
  const path = useRef("");
  const id = useRef<string | null>(null);

  const beat = useCallback(async () => {
    if (!path.current) return;
    id.current ??= tabId();
    const body: PresenceBeat = { tabId: id.current, path: path.current, editing: editingNow, away: document.hidden };
    try {
      const res = await fetch("/api/presence", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        keepalive: true,
      });
      if (!res.ok) return;
      const data = (await res.json()) as { others?: PresenceUser[] };
      setOthers(data.others ?? []);
    } catch {
      // Offline or a deploy in progress: the next heartbeat tries again.
    }
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      timer ??= setInterval(() => void beat(), PRESENCE.intervalMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      void beat();
      if (document.hidden) stop();
      else start();
    };
    const onLeave = () => {
      if (!id.current) return;
      const body: PresenceBeat = { tabId: id.current, path: path.current, editing: false, away: true, leave: true };
      navigator.sendBeacon("/api/presence", new Blob([JSON.stringify(body)], { type: "application/json" }));
    };

    onEditingChange = () => void beat();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onLeave);
    if (!document.hidden) start();
    return () => {
      stop();
      onEditingChange = null;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onLeave);
    };
  }, [beat]);

  const onPath = useCallback(
    (pathname: string) => {
      path.current = pathname;
      void beat();
    },
    [beat],
  );

  return (
    <PresenceContext.Provider value={others}>
      <Suspense fallback={null}>
        <CurrentPath onPath={onPath} />
      </Suspense>
      {children}
    </PresenceContext.Provider>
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
            <p className="text-xs font-normal text-muted-foreground">{t.presence.hint}</p>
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
  if (!isEditPath(pathname) || pathname.endsWith("/new")) return null;

  const here = others.filter((user) => user.tabs.some((tab) => tab.path === pathname && !tab.away));
  if (!here.length) return null;
  const editing = here.filter((user) => user.tabs.some((tab) => tab.path === pathname && tab.editing));
  const names = (users: PresenceUser[]) => users.map(displayName).join(t.presence.separator);

  return (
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
  );
}
