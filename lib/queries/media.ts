import "server-only";
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { media, productImages, products, productVideos } from "@/db/schema";
import { pickText } from "@/lib/i18n/locales";
import { getSiteSettings } from "@/lib/settings";

export type MediaUsage = { id: string; name: string };

/** Where a file is used: the products (image, video, or a picture inside a description) and the site settings (hero picture, site icon). */
export type MediaUse = { products: MediaUsage[]; settings: boolean };

export const isMediaUsed = (use: MediaUse) => use.products.length > 0 || use.settings;

/** Everything that references each media URL. A file with no entry here can be deleted without breaking a page. */
async function usageByUrl(urls: string[]): Promise<Map<string, MediaUse>> {
  const map = new Map<string, MediaUse>(urls.map((url) => [url, { products: [], settings: false }]));
  if (!urls.length) return map;
  const [imageRows, videoRows, described, settings] = await Promise.all([
    db
      .select({ url: productImages.url, id: products.id, name: products.name })
      .from(productImages)
      .innerJoin(products, eq(productImages.productId, products.id))
      .where(inArray(productImages.url, urls)),
    db
      .select({ url: productVideos.url, id: products.id, name: products.name })
      .from(productVideos)
      .innerJoin(products, eq(productVideos.productId, products.id))
      .where(inArray(productVideos.url, urls)),
    // Pictures placed inside the rich text are only known by their URL in the HTML.
    db.select({ id: products.id, name: products.name, description: products.description }).from(products),
    getSiteSettings(),
  ]);

  const add = (url: string, product: { id: string; name: typeof products.$inferSelect.name }) => {
    const use = map.get(url);
    if (!use || use.products.some((p) => p.id === product.id)) return;
    use.products.push({ id: product.id, name: pickText(product.name, "zh-TW") || pickText(product.name, "de") });
  };
  for (const r of [...imageRows, ...videoRows]) add(r.url, r);

  const settingsText = JSON.stringify(settings);
  const htmlOf = described.map((p) => ({ product: p, html: Object.values(p.description ?? {}).join("\n") })).filter((d) => d.html.includes("<"));
  for (const url of urls) {
    // The closing quote keeps "/a/1.png" from matching "/a/1.png.webp".
    const quoted = `${url}"`;
    for (const d of htmlOf) if (d.html.includes(quoted)) add(url, d.product);
    if (settingsText.includes(JSON.stringify(url))) (map.get(url) as MediaUse).settings = true;
  }
  return map;
}

/** All library files, newest first, with where each one is used. */
export async function listMedia() {
  const rows = await db.query.media.findMany({ orderBy: [desc(media.createdAt)] });
  const usage = await usageByUrl(rows.map((r) => r.url));
  return rows.map((r) => ({ ...r, ...(usage.get(r.url) as MediaUse) }));
}

export async function getMediaUse(urls: string[]): Promise<Map<string, MediaUse>> {
  return usageByUrl(urls);
}

export type MediaRow = Awaited<ReturnType<typeof listMedia>>[number];
