import { routePartykitRequest, Server, type Connection, type WSMessage } from "partyserver";
import {
  isLivePath,
  LIVE_LIMITS,
  LIVE_UNAUTHORIZED,
  parseLiveTab,
  type ClientMessage,
  type LivePeer,
  type LiveTab,
  type LiveUser,
  type ServerMessage,
} from "../lib/live/protocol";
import { verifyLiveToken } from "../lib/live/token";

// Realtime relay of the management panel: a Cloudflare Worker whose Durable Object holds one room for all
// administrators. It relays who has which screen open, which field they are in, where their pointer is, and
// "this was just saved". Nothing is stored: each connection's state lives in its hibernation-safe attachment.
// Only connections that showed a token signed by the management panel (app/api/presence/token) take part.
// The client side is components/management/presence.tsx.

type Env = {
  Live: DurableObjectNamespace<Live>;
  /** Shared with the management panel (LIVE_SECRET there too). Without it nobody gets in. */
  LIVE_SECRET?: string;
  /** Comma-separated origins allowed to connect, e.g. "https://example.com". localhost is always allowed. */
  ALLOWED_ORIGINS?: string;
};

/** Messages per second a connection may send before the rest are dropped. */
const MAX_RATE = 40;
/** A room this full stops taking new tabs. */
const MAX_PEERS = 64;
/** Pointer positions beyond this are junk, not a very long page. */
const MAX_Y = 200_000;

/** Absent until the connection has said hello with a valid token. */
type State = LivePeer & { windowStart: number; windowCount: number };

function send(conn: Connection, message: ServerMessage) {
  conn.send(JSON.stringify(message));
}

function publicPeer({ id, user, path, editing, away, focus, at }: State): LivePeer {
  return { id, user, path, editing, away, focus, at };
}

export class Live extends Server<Env> {
  static options = { hibernate: true };

  private members(except?: string) {
    const states: State[] = [];
    for (const conn of this.getConnections<State>()) {
      if (conn.id !== except && conn.state) states.push(conn.state);
    }
    return states;
  }

  /** To every connection that is in (a connection that has not said hello hears nothing). */
  private relay(message: ServerMessage, except?: string) {
    const text = JSON.stringify(message);
    for (const conn of this.getConnections<State>()) {
      if (conn.id !== except && conn.state) conn.send(text);
    }
  }

  private async hello(conn: Connection<State>, message: { token?: unknown; tab?: unknown }) {
    const user = await verifyLiveToken(message.token, this.env.LIVE_SECRET ?? "");
    const tab = parseLiveTab(message.tab);
    if (!user || !tab) {
      conn.close(LIVE_UNAUTHORIZED, "unauthorized");
      return;
    }
    const others = this.members(conn.id);
    if (others.length >= MAX_PEERS) {
      conn.close(1013, "room full");
      return;
    }
    const state: State = { id: conn.id, user, ...tab, windowStart: Date.now(), windowCount: 1 };
    conn.setState(state);
    send(conn, { t: "welcome", self: conn.id, peers: others.map(publicPeer) });
    this.relay({ t: "join", peer: publicPeer(state) }, conn.id);
  }

  async onMessage(sender: Connection<State>, raw: WSMessage) {
    if (typeof raw !== "string" || raw.length > LIVE_LIMITS.changeMessage) return;

    let message: ClientMessage;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;

    const state = sender.state;
    if (!state) {
      // The only thing a stranger may say.
      if (message.t === "hello" && raw.length <= LIVE_LIMITS.message) await this.hello(sender, message);
      else sender.close(LIVE_UNAUTHORIZED, "unauthorized");
      return;
    }
    if (message.t !== "change" && raw.length > LIVE_LIMITS.message) return;

    const now = Date.now();
    const fresh = now - state.windowStart >= 1000;
    const windowStart = fresh ? now : state.windowStart;
    const windowCount = (fresh ? 0 : state.windowCount) + 1;
    const keep = (patch: Partial<LiveTab> & { at?: LivePeer["at"] } = {}) => {
      sender.setState({ ...state, ...patch, windowStart, windowCount });
    };
    if (windowCount > MAX_RATE) {
      keep();
      return;
    }

    if (message.t === "tab") {
      const tab = parseLiveTab(message);
      if (!tab) return keep();
      // A new screen: the pointer position belonged to the old one.
      keep({ ...tab, at: tab.path === state.path && !tab.away ? state.at : undefined });
      this.relay({ t: "tab", id: sender.id, ...tab }, sender.id);
    } else if (message.t === "move") {
      const { x, y } = message;
      if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return keep();
      if (x < -0.5 || x > 1.5 || Math.abs(y) > MAX_Y) return keep();
      const at = { x: Math.round(x * 10_000) / 10_000, y: Math.round(y) };
      keep({ at });
      this.relay({ t: "move", id: sender.id, ...at }, sender.id);
    } else if (message.t === "hide") {
      keep({ at: undefined });
      this.relay({ t: "hide", id: sender.id }, sender.id);
    } else if (message.t === "change") {
      keep();
      const { kind, paths } = message;
      if ((kind !== "saved" && kind !== "deleted") || !Array.isArray(paths) || paths.length > LIVE_LIMITS.paths) return;
      const valid = paths.filter(isLivePath);
      if (!valid.length) return;
      const by: LiveUser = state.user;
      this.relay({ t: "change", by, kind, paths: valid }, sender.id);
    } else {
      keep();
    }
  }

  onClose(conn: Connection<State>) {
    // A stranger leaving is nobody's news.
    if (conn.state) this.relay({ t: "leave", id: conn.id }, conn.id);
  }

  onError(conn: Connection<State>) {
    this.onClose(conn);
  }
}

function originAllowed(origin: string | null, env: Env) {
  if (!origin) return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return true;
  const allowed = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  return allowed.includes(url.origin);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const routed = await routePartykitRequest(request, env, {
      onBeforeConnect: (req) => {
        if (!originAllowed(req.headers.get("Origin"), env)) {
          return new Response("Forbidden", { status: 403 });
        }
      },
    });
    return routed ?? new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
