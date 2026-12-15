import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { pageMetadata } from "@/lib/seo";
import { ProductDetail } from "@/components/site/product-detail";
import { isPublicLocale, pickText } from "@/lib/i18n/locales";
import { getPublicSettings, getPublishedProductBySlug, getRelatedProducts } from "@/lib/queries/public";

export async function generateMetadata({ params }: PageProps<"/[locale]/products/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isPublicLocale(locale)) return {};
  const product = await getPublishedProductBySlug(slug);
  if (!product) return {};
  return pageMetadata({
    locale,
    path: `/products/${product.slug}`,
    title: product.seoTitle[locale] || pickText(product.name, locale),
    description: product.seoDescription[locale] || pickText(product.summary, locale) || undefined,
    image: product.images[0]?.url,
    noindex: product.visibility === "hidden",
  });
}

export default async function ProductPage({ params }: PageProps<"/[locale]/products/[slug]">) {
  const { locale, slug } = await params;
  if (!isPublicLocale(locale)) notFound();
  const [product, settings] = await Promise.all([getPublishedProductBySlug(slug), getPublicSettings()]);
  if (!product) notFound();
  const related = await getRelatedProducts(
    product.id,
    product.categories.map((c) => c.categoryId),
    4,
  );

  return <ProductDetail product={product} related={related} settings={settings} locale={locale} />;
}
