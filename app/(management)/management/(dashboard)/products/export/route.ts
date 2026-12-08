import { asc, desc } from "drizzle-orm";
import { auth } from "@/auth";
import { db } from "@/db";
import { productCategories, products } from "@/db/schema";
import { buildProductSheet, SHEET_COLUMN_WIDTHS, SHEET_HEADINGS } from "@/lib/product-import";
import { buildXlsx } from "@/lib/xlsx-write";

/**
 * Every product as an .xlsx in the layout of the Excel import (lib/product-import.ts), in the order of the list.
 * A backup of the texts, and a sheet that can be edited and imported again. Images, videos, status and links are not in it.
 */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return new Response("Unauthorized", { status: 401 });

  const rows = await db.query.products.findMany({
    columns: { itemName: true, name: true, summary: true, description: true },
    with: { categories: { orderBy: [asc(productCategories.sortOrder)], limit: 1, with: { category: { columns: { name: true } } } } },
    orderBy: [asc(products.sortOrder), desc(products.createdAt)],
  });
  const sheet = buildProductSheet(rows.map((p) => ({ ...p, category: p.categories[0]?.category.name ?? null })));
  const file = buildXlsx(sheet, { columnWidths: SHEET_COLUMN_WIDTHS, frozenRows: SHEET_HEADINGS.length });

  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Taipei" }).format(new Date()).replaceAll("-", "");
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="webner-products-${day}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
