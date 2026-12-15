/**
 * Origin of the public site without a trailing slash, e.g. `https://www.example.com`.
 * Used for canonical URLs, hreflang, Open Graph, the sitemap and robots.txt.
 *
 * `NEXT_PUBLIC_SITE_URL` is the official domain. Without it: `AUTH_URL` (local development), then the
 * production domain Vercel reports, then localhost.
 */
export function siteUrl(): string {
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const value = process.env.NEXT_PUBLIC_SITE_URL || process.env.AUTH_URL || (vercel ? `https://${vercel}` : "") || "http://localhost:3000";
  return value.replace(/\/+$/, "");
}
