import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { auth } from "@/auth";
import { ProductSkeleton } from "@/components/site/catalog-skeleton";
import { ProductDetail } from "@/components/site/product-detail";
import { formatDateTime } from "@/lib/format";
import { t } from "@/lib/i18n/admin";
import { isPublicLocale } from "@/lib/i18n/locales";
import { getProductForPreview, isWaitingForPublish } from "@/lib/queries/preview";
import { getPublicSettings, getRelatedProducts } from "@/lib/queries/public";

export const metadata: Metadata = { title: t.preview.title, robots: { index: false, follow: false } };

/**
 * Preview of a product for administrators: the public product page with what is saved right now, whatever its status
 * (draft, hidden, scheduled). Anybody who is not logged in to the management panel gets the "not found" page.
 * The visit is not counted, and the bar on top (in the language of the management panel) says why the page is not public.
 */
async function Preview({ params }: PageProps<"/[locale]/preview/[id]">) {
  const { locale, id } = await params;
  if (!isPublicLocale(locale)) notFound();
  // Always rendered for the request (never prerendered): the login is checked and the saved state is read each time.
  await connection();
  const session = await auth();
  if (!session?.user?.id) notFound();

  const [product, settings] = await Promise.all([getProductForPreview(id), getPublicSettings()]);
  if (!product) notFound();
  const related = await getRelatedProducts(
    product.id,
    product.categories.map((c) => c.categoryId),
    4,
  );

  const scheduled = isWaitingForPublish(product);
  const status = scheduled
    ? t.preview.scheduled(formatDateTime(product.publishAt))
    : product.visibility === "published"
      ? t.preview.published
      : product.visibility === "hidden"
        ? t.preview.hidden
        : t.preview.draft;

  const banner = (
    <aside
      lang="zh-TW"
      data-testid="preview-banner"
      className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-1 border border-line bg-tint px-4 py-3 text-sm text-ink"
    >
      <strong className="font-semibold">{t.preview.title}</strong>
      <span className="text-ink-2">{status}</span>
      <a href={`/management/products/${product.id}`} className="ml-auto font-medium underline underline-offset-4 hover:text-brand">
        {t.preview.backToEdit}
      </a>
    </aside>
  );

  return <ProductDetail product={product} related={related} settings={settings} locale={locale} track={false} banner={banner} />;
}

export default function PreviewPage(props: PageProps<"/[locale]/preview/[id]">) {
  return (
    <Suspense fallback={<ProductSkeleton />}>
      <Preview {...props} />
    </Suspense>
  );
}
