import { storageUrlForMediaKey } from "@/lib/media-src";

/**
 * Relays images from the S3-compatible storage (see `imageSrc` in lib/media-src.ts for why).
 * Keys are unique per upload, so a response never changes and the CDN may keep it.
 */
export async function GET(_req: Request, ctx: RouteContext<"/media/[...path]">) {
  const { path: segments } = await ctx.params;
  let key: string;
  try {
    key = segments.map(decodeURIComponent).join("/");
  } catch {
    return new Response("Not found", { status: 404 });
  }
  const source = storageUrlForMediaKey(key);
  if (!source) return new Response("Not found", { status: 404 });

  let upstream: Response;
  try {
    upstream = await fetch(source, { cache: "no-store" });
  } catch {
    return new Response("Storage unreachable", { status: 502, headers: { "Cache-Control": "no-store" } });
  }
  const contentType = upstream.headers.get("content-type") ?? "";
  if (upstream.status === 404) return new Response("Not found", { status: 404 });
  if (!upstream.ok || !contentType.startsWith("image/")) {
    return new Response("Storage error", { status: 502, headers: { "Cache-Control": "no-store" } });
  }

  const headers = new Headers({
    "Content-Type": contentType,
    "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable",
    "X-Content-Type-Options": "nosniff",
  });
  const length = upstream.headers.get("content-length");
  if (length) headers.set("Content-Length", length);
  return new Response(upstream.body, { status: 200, headers });
}
