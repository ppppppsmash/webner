import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ProductDetail } from "@/components/site/product-detail";
import { isPublicLocale, pickText } from "@/lib/i18n/locales";
import { getPublicSettings, getPublishedProductBySlug, getRelatedProducts } from "@/lib/queries/public";

export async function generateMetadata({ params }: PageProps<"/[locale]/products/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!isPublicLocale(locale)) return {};
  const product = await getPublishedProductBySlug(slug);
  if (!product) return {};
  const image = product.images[0]?.url;
  const title = product.seoTitle[locale] || pickText(product.name, locale);
  const description = product.seoDescription[locale] || pickText(product.summary, locale) || undefined;
  return {
    title,
    description,
    openGraph: { title, description, images: image ? [{ url: image }] : undefined },
    robots: product.visibility === "hidden" ? { index: false, follow: false } : undefined,
  };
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
