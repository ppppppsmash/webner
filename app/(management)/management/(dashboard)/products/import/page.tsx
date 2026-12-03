import type { Metadata } from "next";
import { BackLink } from "@/components/management/back-link";
import { PageHeader } from "@/components/management/page-header";
import { t } from "@/lib/i18n/admin";
import { ProductImport } from "./product-import";

export const metadata: Metadata = { title: t.productImport.title };

export default function ProductImportPage() {
  return (
    <>
      <BackLink href="/management/products" label={t.products.title} />
      <PageHeader title={t.productImport.title} description={t.productImport.description} />
      <ProductImport />
    </>
  );
}
