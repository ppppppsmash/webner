import type { LiveUser } from "./protocol";

// The pass a logged-in administrator shows to the realtime relay (party/live.ts). The management panel signs it
// (app/api/presence/token), the Worker checks it; the two share LIVE_SECRET. Web Crypto only, so it runs in both.

/** Long enough to connect with; a connection outlives it. */
export const LIVE_TOKEN_TTL_MS = 60_000;

type Payload = { u: LiveUser; exp: number };

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array) {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string) {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

const key = (secret: string) =>
  crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);

export async function signLiveToken(user: LiveUser, secret: string, now = Date.now()) {
  const body = toBase64Url(encoder.encode(JSON.stringify({ u: user, exp: now + LIVE_TOKEN_TTL_MS } satisfies Payload)));
  const signature = await crypto.subtle.sign("HMAC", await key(secret), encoder.encode(body));
  return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

/** The administrator a token was issued to; null if it is forged, damaged or expired. */
export async function verifyLiveToken(token: unknown, secret: string, now = Date.now()): Promise<LiveUser | null> {
  if (typeof token !== "string" || !secret) return null;
  const [body, signature, ...rest] = token.split(".");
  if (!body || !signature || rest.length) return null;
  try {
    const valid = await crypto.subtle.verify("HMAC", await key(secret), fromBase64Url(signature), encoder.encode(body));
    if (!valid) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as Partial<Payload>;
    const u = payload.u;
    if (typeof payload.exp !== "number" || payload.exp < now || !u) return null;
    if (typeof u.id !== "string" || typeof u.name !== "string" || typeof u.email !== "string") return null;
    return { id: u.id, name: u.name, email: u.email, image: typeof u.image === "string" ? u.image : null };
  } catch {
    return null;
  }
}
