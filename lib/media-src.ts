/**
 * Base URL of the S3-compatible storage (set at build time by next.config.ts, empty with the local driver).
 * Safe on the client: it is the public read URL, not a credential.
 */
export const STORAGE_PUBLIC_BASE = (process.env.NEXT_PUBLIC_STORAGE_BASE ?? "").replace(/\/+$/, "");

/** Only images are relayed; videos are too large and stay on the storage host. */
export const MEDIA_ROUTE_PREFIX = "/media/";
const RELAYED_KEY_PREFIX = "images/";

/**
 * `src` for next/image on the public site.
 *
 * Images on the storage host are addressed through our own `/media/...` route instead of the storage URL.
 * The image optimizer fetches its source from whichever edge region received the request, and the storage
 * host refuses some regions (Neon Object Storage answers 403 to Hong Kong, where visitors from Taiwan land).
 * Going through the app means the storage is always read from the function region.
 * Anything else (local `/uploads/...`, external URLs) is returned unchanged.
 */
export function imageSrc(url: string): string {
  if (!STORAGE_PUBLIC_BASE) return url;
  const prefix = `${STORAGE_PUBLIC_BASE}/${RELAYED_KEY_PREFIX}`;
  if (!url.startsWith(prefix)) return url;
  return `${MEDIA_ROUTE_PREFIX}${url.slice(STORAGE_PUBLIC_BASE.length + 1)}`;
}

/** Storage URL for a key requested through `/media/...`, or null when the key is not a relayed image. */
export function storageUrlForMediaKey(key: string): string | null {
  if (!STORAGE_PUBLIC_BASE) return null;
  if (!key.startsWith(RELAYED_KEY_PREFIX) || key.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  return `${STORAGE_PUBLIC_BASE}/${key.split("/").map(encodeURIComponent).join("/")}`;
}
