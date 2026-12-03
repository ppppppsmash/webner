import type { Metadata } from "next";
import { FileSpreadsheetIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { PageSuspense } from "@/components/management/page-suspense";
import { PageHeader } from "@/components/management/page-header";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { t } from "@/lib/i18n/admin";
import { pickText } from "@/lib/i18n/locales";
import { listProducts } from "@/lib/queries/products";
import { ProductsTable, type ProductColumn } from "./components/products-table";

export const metadata: Metadata = { title: t.products.title };

async function ProductsContent() {
  const rows = await listProducts();
  const data: ProductColumn[] = rows.map((p) => ({
    id: p.id,
    name: pickText(p.name, "zh-TW"),
    nameDe: pickText(p.name, "de"),
    slug: p.slug,
    imageUrl: p.images[0]?.url ?? null,
    category: p.categories
      .map(({ category: c }) => [c.parent ? pickText(c.parent.name, "zh-TW") : null, pickText(c.name, "zh-TW")].filter(Boolean).join(" › "))
      .join("、"),
    volume: p.volume ?? "",
    itemName: p.itemName ?? "",
    visibility: p.visibility,
    scheduledAt: p.visibility === "published" && p.publishAt && p.publishAt > new Date() ? formatDateTime(p.publishAt) : null,
    isFeatured: p.isFeatured,
    badge: p.badge ? t.products.badges[p.badge] : null,
    tags: p.tags,
    updatedAt: formatDateTime(p.updatedAt),
  }));

  return (
    <>
      <PageHeader
        title={t.products.count(data.length)}
        description={t.products.listDescription}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" nativeButton={false} render={<Link href="/management/products/import" />}>
              <FileSpreadsheetIcon data-icon="inline-start" />
              {t.productImport.title}
            </Button>
            <Button nativeButton={false} render={<Link href="/management/products/new" />}>
              <PlusIcon data-icon="inline-start" />
              {t.products.addNew}
            </Button>
          </div>
        }
      />
      <ProductsTable data={data} />
    </>
  );
}

export default function ProductsPage() {
  return (
    <PageSuspense>
      <ProductsContent />
    </PageSuspense>
  );
}
