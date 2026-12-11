"use client";

import { usePathname } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { findField, LIVE_AREA, visibleAnchor } from "@/lib/live/fields";
import { liveColor, type LiveFocus, type LivePeer, type ServerMessage } from "@/lib/live/protocol";
import { screenLabel } from "@/lib/presence";
import { onLiveMessage, sendLive, useLivePeers } from "./presence";

// The other administrators, drawn on top of the screen: their pointer as a named cursor (faint, with the name of
// their screen, while they are on another one), and for those on this screen a coloured frame around the form
// field they are in (or around the tab that hides that field). Nothing here takes clicks. Pointer positions come straight from the relay's messages and never go through React state.

/** Send at most one position per this many ms (the rest are interpolated). */
const SEND_EVERY_MS = 50;
/** A pointer that has not moved for this long fades out. */
const IDLE_MS = 60_000;
/** Time constant of the follow; smaller is snappier. */
const FOLLOW_MS = 55;
/** How often a field that could not be found is looked for again. */
const RETRY_MS = 500;
/** Room around a field for its frame, and above it for the name. */
const FRAME_PAD = 6;
const NAME_HEIGHT = 20;

const CAPABLE_QUERY = "(pointer: fine)";

function subscribeCapable(cb: () => void) {
  const mq = window.matchMedia(CAPABLE_QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

type Track = {
  path: string;
  /** Drawn position: x as a fraction of the content area's width, y in px from its top. */
  x: number;
  y: number;
  /** Last received position. */
  tx: number;
  ty: number;
  shown: boolean;
  movedAt: number;
};

type Found = { focus: LiveFocus; field: Element | null; at: number };

const nameOf = (peer: LivePeer) => peer.user.name || peer.user.email;

export function LiveOverlay() {
  return (
    <Suspense fallback={null}>
      <Overlay />
    </Suspense>
  );
}

function Overlay() {
  const pathname = usePathname();
  const peers = useLivePeers();
  // Everybody with the panel in front of them; `elsewhere` marks those on another screen.
  const shown = useMemo(
    () => peers.filter((peer) => !peer.away).map((peer) => ({ peer, elsewhere: peer.path !== pathname })),
    [peers, pathname],
  );
  const active = shown.length > 0;
  const capable = useSyncExternalStore(
    subscribeCapable,
    () => window.matchMedia(CAPABLE_QUERY).matches,
    () => false,
  );

  const tracks = useRef(new Map<string, Track>());
  const cursorEls = useRef(new Map<string, HTMLDivElement>());
  const frameEls = useRef(new Map<string, HTMLDivElement>());
  const shownRef = useRef(shown);
  useEffect(() => {
    shownRef.current = shown;
  }, [shown]);

  // Receiving: every tab's pointer, whether or not it is on this screen right now.
  useEffect(() => {
    const map = tracks.current;
    const seed = (peer: LivePeer) => {
      const at = peer.at;
      map.set(peer.id, { path: peer.path, x: at?.x ?? 0, y: at?.y ?? 0, tx: at?.x ?? 0, ty: at?.y ?? 0, shown: Boolean(at), movedAt: performance.now() });
    };
    return onLiveMessage((message: ServerMessage) => {
      switch (message.t) {
        case "welcome":
          map.clear();
          message.peers.forEach(seed);
          break;
        case "join":
          seed(message.peer);
          break;
        case "move": {
          let track = map.get(message.id);
          if (!track) {
            // Seen before this overlay started listening.
            track = { path: "", x: 0, y: 0, tx: 0, ty: 0, shown: false, movedAt: 0 };
            map.set(message.id, track);
          }
          if (!track.shown) {
            // Arrive where the pointer is, not with a slide from where it left.
            track.x = message.x;
            track.y = message.y;
          }
          track.tx = message.x;
          track.ty = message.y;
          track.shown = true;
          track.movedAt = performance.now();
          break;
        }
        case "tab": {
          const track = map.get(message.id);
          if (!track) break;
          if (track.path !== message.path || message.away) track.shown = false;
          track.path = message.path;
          break;
        }
        case "hide": {
          const track = map.get(message.id);
          if (track) track.shown = false;
          break;
        }
        case "leave":
          map.delete(message.id);
          break;
      }
    });
  }, []);

  // Sending: this tab's pointer, only while somebody else has the panel in front of them.
  useEffect(() => {
    if (!active || !capable) return;
    let pointer: { x: number; y: number } | null = null;
    let lastSent = 0;
    let timer: number | null = null;
    let visibleToOthers = false;

    const hide = () => {
      pointer = null;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      if (visibleToOthers) sendLive({ t: "hide" });
      visibleToOthers = false;
    };
    const flush = () => {
      timer = null;
      lastSent = performance.now();
      const rect = document.querySelector(LIVE_AREA)?.getBoundingClientRect();
      if (!pointer || !rect || !rect.width) return;
      const inside = pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top;
      if (!inside) {
        // Over the sidebar or the header: those are not the shared screen.
        if (visibleToOthers) sendLive({ t: "hide" });
        visibleToOthers = false;
        return;
      }
      visibleToOthers = true;
      sendLive({ t: "move", x: (pointer.x - rect.left) / rect.width, y: pointer.y - rect.top });
    };
    const schedule = () => {
      if (timer !== null) return;
      timer = window.setTimeout(flush, Math.max(0, SEND_EVERY_MS - (performance.now() - lastSent)));
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      pointer = { x: event.clientX, y: event.clientY };
      schedule();
    };
    // Scrolling moves the pointer through the screen without a pointermove.
    const onScroll = () => {
      if (pointer) schedule();
    };
    const onVisibility = () => {
      if (document.hidden) hide();
    };

    const root = document.documentElement;
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("blur", hide);
    root.addEventListener("mouseleave", hide);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      hide();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("blur", hide);
      root.removeEventListener("mouseleave", hide);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, capable]);

  // Drawing.
  useEffect(() => {
    if (!active) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const found = new Map<string, Found>();
    let frame = 0;
    let last = performance.now();

    const show = (el: HTMLElement | undefined, visible: boolean) => {
      if (!el) return;
      if (visible) el.setAttribute("data-visible", "");
      else el.removeAttribute("data-visible");
    };

    const draw = (now: number) => {
      const dt = Math.min(now - last, 100);
      last = now;
      const ease = reduceMotion ? 1 : 1 - Math.exp(-dt / FOLLOW_MS);
      const area = document.querySelector(LIVE_AREA)?.getBoundingClientRect();
      // The header stays on top of the screen while it scrolls: nothing is drawn over it.
      const ceiling = document.querySelector("[data-live-header]")?.getBoundingClientRect().bottom ?? 0;

      for (const { peer } of shownRef.current) {
        // --- cursor ---
        const track = tracks.current.get(peer.id);
        const cursor = cursorEls.current.get(peer.id);
        if (track && cursor && area) {
          track.x += (track.tx - track.x) * ease;
          track.y += (track.ty - track.y) * ease;
          const left = area.left + track.x * area.width;
          const top = area.top + track.y;
          cursor.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
          show(cursor, track.shown && now - track.movedAt < IDLE_MS && top >= ceiling && top <= window.innerHeight);
        } else {
          show(cursor, false);
        }

        // --- field ---
        const el = frameEls.current.get(peer.id);
        if (!el) continue;
        const focus = peer.focus;
        if (!focus) {
          show(el, false);
          continue;
        }
        let entry = found.get(peer.id);
        const stale =
          !entry ||
          entry.focus.label !== focus.label ||
          entry.focus.nth !== focus.nth ||
          (entry.field ? !entry.field.isConnected : now - entry.at > RETRY_MS);
        if (stale) {
          entry = { focus, field: findField(focus), at: now };
          found.set(peer.id, entry);
        }
        const anchor = entry?.field ? visibleAnchor(entry.field) : null;
        const rect = anchor?.getBoundingClientRect();
        if (!rect || rect.top - FRAME_PAD - NAME_HEIGHT < ceiling || rect.top > window.innerHeight) {
          show(el, false);
          continue;
        }
        el.style.transform = `translate3d(${(rect.left - FRAME_PAD).toFixed(1)}px, ${(rect.top - FRAME_PAD).toFixed(1)}px, 0)`;
        el.style.width = `${(rect.width + FRAME_PAD * 2).toFixed(1)}px`;
        el.style.height = `${(rect.height + FRAME_PAD * 2).toFixed(1)}px`;
        // On a tab instead of the field itself: the field is on a tab this browser is not showing.
        el.dataset.on = anchor === entry?.field ? "field" : "tab";
        show(el, true);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [active]);

  if (!active) return null;

  return createPortal(
    <div aria-hidden data-testid="live-overlay">
      {shown.map(({ peer, elsewhere }) => {
        const color = liveColor(peer.user.id);
        return (
          <div key={peer.id}>
            {peer.focus && !elsewhere ? (
              <div
                ref={(el) => {
                  if (el) frameEls.current.set(peer.id, el);
                  else frameEls.current.delete(peer.id);
                }}
                data-testid="live-field"
                data-label={peer.focus.label}
                className="pointer-events-none fixed top-0 left-0 z-40 hidden rounded-lg border-2 data-visible:block"
                style={{ borderColor: color }}
              >
                <span
                  className="absolute -top-0.5 right-2 max-w-40 -translate-y-full truncate rounded-t px-1.5 text-[11px] leading-[18px] font-medium text-white"
                  style={{ backgroundColor: color }}
                >
                  {nameOf(peer)}
                </span>
              </div>
            ) : null}
            <div
              ref={(el) => {
                if (el) cursorEls.current.set(peer.id, el);
                else cursorEls.current.delete(peer.id);
              }}
              data-testid="live-cursor"
              data-elsewhere={elsewhere || undefined}
              className="pointer-events-none fixed top-0 left-0 z-40 hidden will-change-transform data-elsewhere:opacity-45 data-visible:block"
            >
              <svg width="16" height="18" viewBox="0 0 16 18" className="drop-shadow-sm" style={{ fill: color }}>
                <path d="M1.5 1.5v13.2l3.6-3.4 2.6 5.4 2.3-1.1-2.6-5.3h5z" stroke="white" strokeWidth="1" strokeLinejoin="round" />
              </svg>
              <span
                className="absolute top-4 left-3 max-w-64 truncate rounded-md px-1.5 text-[11px] leading-[18px] font-medium whitespace-nowrap text-white shadow-sm"
                style={{ backgroundColor: color }}
              >
                {nameOf(peer)}
                {elsewhere ? <span className="ml-1 font-normal opacity-85">{screenLabel(peer.path)}</span> : null}
              </span>
            </div>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}
