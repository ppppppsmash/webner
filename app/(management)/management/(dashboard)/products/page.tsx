import type { Metadata } from "next";
import { DownloadIcon, FileSpreadsheetIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { PageSuspense } from "@/components/management/page-suspense";
import { PageHeader } from "@/components/management/page-header";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { t } from "@/lib/i18n/admin";
import { pickText } from "@/lib/i18n/locales";
import { parseTranslationFilter, translationStatus } from "@/lib/product-translation";
import { listCategoryOptions } from "@/lib/queries/categories";
import { listProducts } from "@/lib/queries/products";
import type { CategoryOption } from "./components/bulk-actions";
import { ProductsTable, type ProductColumn } from "./components/products-table";

export const metadata: Metadata = { title: t.products.title };

type SearchParams = Promise<{ translation?: string | string[] }>;

async function ProductsContent({ searchParams }: { searchParams: SearchParams }) {
  const [rows, categoryRows, { translation }] = await Promise.all([listProducts(), listCategoryOptions(), searchParams]);
  // Options of the bulk "add to category" dialog: "parent › child", in tree order.
  const categoryNames = new Map(categoryRows.map((c) => [c.id, pickText(c.name, "zh-TW")]));
  const categories: CategoryOption[] = categoryRows.map((c) => {
    const name = categoryNames.get(c.id) ?? "";
    const parent = c.parentId ? categoryNames.get(c.parentId) : null;
    return { value: c.id, label: parent ? `${parent} › ${name}` : name };
  });
  const translationFilter = parseTranslationFilter(Array.isArray(translation) ? translation[0] : translation);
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
    translation: translationStatus(p),
    updatedAt: formatDateTime(p.updatedAt),
  }));

  return (
    <>
      <PageHeader
        title={t.products.count(data.length)}
        description={t.products.listDescription}
        action={
          <div className="flex flex-wrap gap-2">
            {/* A plain link on purpose: the browser downloads the file (a route handler, not a page). */}
            <Button variant="outline" nativeButton={false} render={<a href="/management/products/export" download />}>
              <DownloadIcon data-icon="inline-start" />
              {t.productImport.export}
            </Button>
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
      <ProductsTable data={data} categories={categories} initialTranslation={translationFilter} />
    </>
  );
}

export default function ProductsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <PageSuspense>
      <ProductsContent searchParams={searchParams} />
    </PageSuspense>
  );
}
