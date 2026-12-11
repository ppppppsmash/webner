"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ExternalLinkIcon, EyeIcon, LinkIcon, TrashIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Controller, type Control, type FieldErrors, useForm } from "react-hook-form";
import { toast } from "sonner";
import { deleteProduct, saveProduct } from "@/actions/products";
import { AlertModal } from "@/components/management/alert-modal";
import { CategoriesField } from "@/components/management/categories-field";
import { ImagesField } from "@/components/management/images-field";
import { LocalizedField } from "@/components/management/localized-field";
import { PageHeader } from "@/components/management/page-header";
import { type RelatedProductOption, RelatedProductsField } from "@/components/management/related-products-field";
import { RichTextEditor } from "@/components/management/rich-text-editor";
import { type TagOption, TagsField } from "@/components/management/tags-field";
import { VideosField } from "@/components/management/videos-field";
import { DatePicker } from "@/components/management/date-picker";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Category } from "@/db/schema";
import { PRODUCT_BADGES, type ProductBadge } from "@/lib/product-badges";
import type { ProductVisibility } from "@/lib/product-visibility";
import { productPreviewPath, publicProductUrl } from "@/lib/public-url";
import { useUnsavedGuard } from "@/components/management/unsaved-guard";
import { SaveConflictDialog } from "@/components/management/save-conflict-dialog";
import { CONFLICT_FIELD } from "@/lib/save-conflict";
import { announceChange, usePresenceEditing } from "@/components/management/presence";
import { t } from "@/lib/i18n/admin";
import { DEFAULT_LOCALE, emptyLocalizedText, type Locale, pickText } from "@/lib/i18n/locales";
import { localePath } from "@/lib/i18n/paths";
import type { ProductWithMedia } from "@/lib/queries/products";
import { cn } from "@/lib/utils";
import { PRODUCT_LIMITS, productFormSchema, type ProductFormInput } from "@/lib/validation/product";
import { VISIBILITY_ITEMS, VisibilityDot } from "./visibility-select";

const NONE = "__none__";

/** Date → value for <input type="datetime-local"> in the browser's local time zone. */
function toDateTimeLocal(date: Date | null): string {
  if (!date) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

type TabKey = "basic" | "media" | "category" | "seo" | "settings";

/** Which form fields live on which tab (used to flag tabs with validation errors). */
const TAB_FIELDS: Record<TabKey, Array<keyof ProductFormInput>> = {
  basic: ["name", "summary", "description"],
  media: ["images", "videos"],
  category: ["categoryIds", "volume", "itemName", "relatedIds"],
  seo: ["slug", "seoTitle", "seoDescription"],
  settings: ["externalUrl", "isFeatured", "visibility", "publishAt", "badge", "tags"],
};

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "basic", label: t.products.tabBasic },
  { key: "media", label: t.products.tabMedia },
  { key: "category", label: t.products.tabCategory },
  { key: "seo", label: t.products.tabSeo },
  { key: "settings", label: t.products.tabSettings },
];

function firstTabWithError(errors: FieldErrors<ProductFormInput>): TabKey | null {
  for (const tab of TABS) {
    if (TAB_FIELDS[tab.key].some((f) => errors[f])) return tab.key;
  }
  return null;
}

interface ProductFormProps {
  initialData: ProductWithMedia | null;
  categories: Array<Category & { depth: number }>;
  productOptions: RelatedProductOption[];
  /** Existing management tags for suggestions */
  tagOptions: TagOption[];
}

/** SHOPLINE-style save bar: hint, publish switch, cancel and save. Rendered above (sticky) and below the form. */
function SaveBar({
  control,
  pending,
  isEdit,
  previewHref,
  sticky,
  onCancel,
}: {
  control: Control<ProductFormInput>;
  pending: boolean;
  isEdit: boolean;
  /** Saved products only: opens the preview on the public site in a new tab */
  previewHref?: string;
  sticky?: boolean;
  onCancel: () => void;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3 text-sm",
        sticky && "sticky top-[calc(var(--header-height)+0.5rem)] z-20 bg-card/95 shadow-sm backdrop-blur supports-backdrop-filter:bg-card/80",
      )}
    >
      <p className="hidden text-muted-foreground md:block">{t.products.saveBarHint}</p>
      <div className="ml-auto flex items-center gap-3">
        {previewHref ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            nativeButton={false}
            title={t.preview.openHint}
            render={<a href={previewHref} target="_blank" rel="noreferrer" data-testid="product-preview" />}
          >
            <EyeIcon />
            {t.preview.open}
          </Button>
        ) : null}
        <Controller
          control={control}
          name="visibility"
          render={({ field }) => {
            const current = (field.value ?? "draft") as ProductVisibility;
            return (
              <div className="flex items-center gap-2">
                <span className="font-medium">{t.products.visibility}</span>
                <Select
                  items={VISIBILITY_ITEMS}
                  value={current}
                  onValueChange={(v) => v && field.onChange(v as ProductVisibility)}
                  disabled={pending}
                >
                  <SelectTrigger className="min-w-28" aria-label={t.products.visibility}>
                    <VisibilityDot visibility={current} />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {VISIBILITY_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        <VisibilityDot visibility={item.value} />
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          }}
        />
        <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
          {t.common.cancel}
        </Button>
        <Button type="submit" disabled={pending}>
          {isEdit ? t.common.saveChanges : t.common.create}
        </Button>
      </div>
    </div>
  );
}

export function ProductForm({ initialData, categories, productOptions, tagOptions }: ProductFormProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<TabKey>("basic");
  const [seoLocale, setSeoLocale] = useState<Locale>(DEFAULT_LOCALE);
  const [pending, startTransition] = useTransition();
  const isEdit = Boolean(initialData);

  const badgeItems = [
    { value: NONE, label: t.products.badgeNone },
    ...PRODUCT_BADGES.map((b) => ({ value: b, label: t.products.badges[b] })),
  ];

  const categoryOptions = categories.map((c) => ({ id: c.id, label: pickText(c.name, "zh-TW") || c.slug, depth: c.depth }));

  const form = useForm<ProductFormInput>({
    resolver: zodResolver(productFormSchema),
    defaultValues: {
      id: initialData?.id,
      name: { ...emptyLocalizedText(), ...(initialData?.name ?? {}) },
      summary: { ...emptyLocalizedText(), ...(initialData?.summary ?? {}) },
      seoTitle: { ...emptyLocalizedText(), ...(initialData?.seoTitle ?? {}) },
      seoDescription: { ...emptyLocalizedText(), ...(initialData?.seoDescription ?? {}) },
      description: { ...emptyLocalizedText(), ...(initialData?.description ?? {}) },
      slug: initialData?.slug ?? "",
      categoryIds: initialData?.categories.map((c) => c.categoryId) ?? [],
      volume: initialData?.volume ?? "",
      itemName: initialData?.itemName ?? "",
      externalUrl: initialData?.externalUrl ?? "",
      visibility: initialData?.visibility ?? "draft",
      publishAt: toDateTimeLocal(initialData?.publishAt ?? null),
      isFeatured: initialData?.isFeatured ?? false,
      badge: initialData?.badge ?? null,
      tags: initialData?.tags ?? [],
      images: initialData?.images.map((i) => ({ url: i.url, alt: i.alt ?? "" })) ?? [],
      videos: initialData?.videos.map((v) => ({ kind: v.kind, url: v.url, title: v.title ?? "" })) ?? [],
      relatedIds: initialData?.related.map((r) => r.relatedId) ?? [],
    },
  });

  // `updated_at` of the product as this form knows it; a save by somebody else in the meantime is refused.
  const [loadedAt, setLoadedAt] = useState(initialData?.updatedAt.toISOString());
  const [conflict, setConflict] = useState<{ message: string; values: ProductFormInput } | null>(null);

  const save = (values: ProductFormInput, force = false) => {
    startTransition(async () => {
      const result = await saveProduct(values, isEdit ? { expectedUpdatedAt: loadedAt, force } : undefined);
      if (!result.ok) {
        if (result.field === CONFLICT_FIELD) {
          setConflict({ message: result.error, values });
          return;
        }
        if (result.field) {
          const field = result.field.split(".")[0] as keyof ProductFormInput;
          form.setError(field, { message: result.error });
          const target = firstTabWithError({ [field]: { message: result.error } } as FieldErrors<ProductFormInput>);
          if (target) setTab(target);
        }
        toast.error(result.error);
        return;
      }
      toast.success(isEdit ? t.products.updated : t.products.created);
      if (isEdit) {
        announceChange("saved", [`/management/products/${result.data.id}`]);
        setLoadedAt(result.data.updatedAt);
        // Saved: the form is clean again (no "unsaved changes" question, no "editing" for the others).
        form.reset(values);
        router.refresh();
      } else {
        router.push(`/management/products/${result.data.id}`);
      }
    });
  };

  const onSubmit = (values: ProductFormInput) => save(values);

  const onInvalid = (errs: FieldErrors<ProductFormInput>) => {
    const target = firstTabWithError(errs);
    if (target) setTab(target);
  };

  const onDelete = () => {
    if (!initialData) return;
    startTransition(async () => {
      const result = await deleteProduct(initialData.id);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      announceChange("deleted", [`/management/products/${initialData.id}`]);
      toast.success(t.products.deleted);
      router.push("/management/products");
      router.refresh();
    });
  };

  const unsaved = useUnsavedGuard(form.formState.isDirty);
  const onCancel = () => unsaved.leave("/management/products");

  const errors = form.formState.errors;
  usePresenceEditing(form.formState.isDirty);
  const nameValue = form.watch("name") ?? emptyLocalizedText();
  const summaryValue = form.watch("summary") ?? emptyLocalizedText();
  const descriptionValue = form.watch("description") ?? emptyLocalizedText();
  const seoTitleValue = form.watch("seoTitle") ?? emptyLocalizedText();
  const seoDescriptionValue = form.watch("seoDescription") ?? emptyLocalizedText();
  const slugValue = form.watch("slug") ?? "";
  const productUrl = publicProductUrl(initialData?.slug ?? slugValue);
  const previewHref = initialData ? productPreviewPath(initialData.id) : undefined;
  const previewTitle = seoTitleValue[seoLocale] || nameValue[seoLocale] || pickText(nameValue, seoLocale);
  const previewDescription =
    seoDescriptionValue[seoLocale] || summaryValue[seoLocale] || pickText(summaryValue, seoLocale);

  return (
    <>
      <AlertModal open={open} onOpenChange={setOpen} onConfirm={onDelete} loading={pending} />
      <PageHeader
        title={isEdit ? t.products.editTitle : t.products.createTitle}
        description={isEdit ? t.products.editDescription : t.products.createDescription}
        action={
          isEdit ? (
            <Button variant="destructive" size="icon" disabled={pending} onClick={() => setOpen(true)} aria-label={t.common.delete}>
              <TrashIcon />
            </Button>
          ) : null
        }
      />

      {unsaved.dialog}
      <SaveConflictDialog
        message={conflict?.message ?? null}
        onClose={() => setConflict(null)}
        onOverwrite={() => {
          if (conflict) save(conflict.values, true);
          setConflict(null);
        }}
      />
      <form onSubmit={form.handleSubmit(onSubmit, onInvalid)} className="space-y-4">
        <SaveBar control={form.control} pending={pending} isEdit={isEdit} previewHref={previewHref} sticky onCancel={onCancel} />

        <Tabs value={tab} onValueChange={(v) => setTab(v as TabKey)}>
          <TabsList variant="line" className="h-9 w-full justify-start gap-1 overflow-x-auto border-b">
            {TABS.map((item) => {
              const hasError = TAB_FIELDS[item.key].some((f) => errors[f]);
              return (
                <TabsTrigger key={item.key} value={item.key} className="flex-none gap-1.5 px-3">
                  {item.label}
                  {hasError ? (
                    <span className="size-1.5 rounded-full bg-destructive" role="img" aria-label={t.products.tabHasError} />
                  ) : null}
                </TabsTrigger>
              );
            })}
          </TabsList>

          {/* 基本資訊 */}
          <TabsContent value="basic" keepMounted>
            <Card>
              <CardContent className="space-y-6">
                <Field data-invalid={Boolean(errors.name) || undefined}>
                  <FieldLabel>{t.products.name}</FieldLabel>
                  <LocalizedField value={nameValue}>
                    {(locale) => (
                      <Input
                        {...form.register(`name.${locale}`)}
                        disabled={pending}
                        placeholder={t.products.namePlaceholder}
                        aria-invalid={Boolean(errors.name) || undefined}
                      />
                    )}
                  </LocalizedField>
                  <FieldError errors={[errors.name as { message?: string } | undefined]} />
                </Field>

                <Field data-invalid={Boolean(errors.summary) || undefined}>
                  <FieldLabel>
                    {t.products.summary}
                    <span className="font-normal text-muted-foreground">（{t.common.optional}）</span>
                  </FieldLabel>
                  <LocalizedField value={summaryValue} max={PRODUCT_LIMITS.summary}>
                    {(locale) => (
                      <Textarea
                        {...form.register(`summary.${locale}`)}
                        rows={3}
                        disabled={pending}
                        placeholder={t.products.summaryPlaceholder}
                        aria-invalid={Boolean(errors.summary) || undefined}
                      />
                    )}
                  </LocalizedField>
                  <FieldDescription>{t.products.summaryHint}</FieldDescription>
                  <FieldError errors={[errors.summary as { message?: string } | undefined]} />
                </Field>

                <Field>
                  <FieldLabel>{t.products.description}</FieldLabel>
                  <LocalizedField value={descriptionValue}>
                    {(locale) => (
                      <Controller
                        control={form.control}
                        name={`description.${locale}`}
                        render={({ field }) => (
                          <RichTextEditor
                            value={field.value ?? ""}
                            onChange={field.onChange}
                            disabled={pending}
                            placeholder={t.editor.placeholder}
                          />
                        )}
                      />
                    )}
                  </LocalizedField>
                </Field>
              </CardContent>
            </Card>
          </TabsContent>

          {/* 圖片與影片 */}
          <TabsContent value="media" keepMounted>
            <div className="space-y-4">
              <Card>
                <CardContent>
                  <Controller
                    control={form.control}
                    name="images"
                    render={({ field }) => (
                      <Field>
                        <FieldLabel>{t.products.images}</FieldLabel>
                        <ImagesField value={field.value ?? []} onChange={field.onChange} disabled={pending} />
                        <FieldDescription>{t.products.imagesHint}</FieldDescription>
                      </Field>
                    )}
                  />
                </CardContent>
              </Card>
              <Card>
                <CardContent>
                  <Controller
                    control={form.control}
                    name="videos"
                    render={({ field }) => (
                      <Field>
                        <FieldLabel>{t.products.videos}</FieldLabel>
                        <VideosField value={field.value ?? []} onChange={field.onChange} disabled={pending} />
                        <FieldDescription>{t.products.videosHint}</FieldDescription>
                      </Field>
                    )}
                  />
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          {/* 分類與規格 */}
          <TabsContent value="category" keepMounted>
            <Card>
              <CardContent>
                <FieldGroup className="max-w-xl">
                  <Controller
                    control={form.control}
                    name="categoryIds"
                    render={({ field, fieldState }) => (
                      <Field data-invalid={fieldState.invalid || undefined}>
                        <FieldLabel>{t.products.category}</FieldLabel>
                        <CategoriesField options={categoryOptions} value={field.value ?? []} onChange={field.onChange} disabled={pending} />
                        <FieldDescription>{t.products.categoryHint}</FieldDescription>
                        <FieldError errors={[fieldState.error as { message?: string } | undefined]} />
                      </Field>
                    )}
                  />

                  <Field data-invalid={Boolean(errors.volume) || undefined}>
                    <FieldLabel htmlFor="volume">{t.products.volume}</FieldLabel>
                    <Input id="volume" {...form.register("volume")} disabled={pending} placeholder={t.products.volumePlaceholder} />
                    <FieldError errors={[errors.volume]} />
                  </Field>

                  <Field data-invalid={Boolean(errors.itemName) || undefined}>
                    <FieldLabel htmlFor="itemName">
                      {t.products.itemName}
                      <span className="font-normal text-muted-foreground">（{t.common.optional}）</span>
                    </FieldLabel>
                    <Input
                      id="itemName"
                      {...form.register("itemName")}
                      disabled={pending}
                      placeholder={t.products.itemNamePlaceholder}
                      maxLength={PRODUCT_LIMITS.itemName}
                    />
                    <FieldDescription>{t.products.itemNameHint}</FieldDescription>
                    <FieldError errors={[errors.itemName]} />
                  </Field>

                  <Controller
                    control={form.control}
                    name="relatedIds"
                    render={({ field, fieldState }) => (
                      <Field data-invalid={fieldState.invalid || undefined}>
                        <FieldLabel>{t.products.related}</FieldLabel>
                        <RelatedProductsField options={productOptions} value={field.value ?? []} onChange={field.onChange} disabled={pending} />
                        <FieldDescription>{t.products.relatedHint}</FieldDescription>
                        <FieldError errors={[fieldState.error as { message?: string } | undefined]} />
                      </Field>
                    )}
                  />
                </FieldGroup>
              </CardContent>
            </Card>
          </TabsContent>

          {/* 網址與 SEO */}
          <TabsContent value="seo" keepMounted>
            <Card>
              <CardContent>
                <FieldGroup className="max-w-xl">
                  <Field data-invalid={Boolean(errors.slug) || undefined}>
                    <FieldLabel htmlFor="slug">{t.common.slug}</FieldLabel>
                    <Input id="slug" {...form.register("slug")} disabled={pending} placeholder="white-rose-serum" />
                    <FieldDescription>{t.common.slugHint}</FieldDescription>
                    <FieldError errors={[errors.slug]} />
                  </Field>

                  <Field data-invalid={Boolean(errors.seoTitle) || undefined}>
                    <FieldLabel>
                      {t.products.seoTitle}
                      <span className="font-normal text-muted-foreground">（{t.common.optional}）</span>
                    </FieldLabel>
                    <LocalizedField
                      value={seoTitleValue}
                      max={PRODUCT_LIMITS.seoTitle}
                      locale={seoLocale}
                      onLocaleChange={setSeoLocale}
                    >
                      {(locale) => (
                        <Input {...form.register(`seoTitle.${locale}`)} disabled={pending} placeholder={nameValue[locale] || ""} />
                      )}
                    </LocalizedField>
                    <FieldDescription>{t.products.seoTitleHint}</FieldDescription>
                    <FieldError errors={[errors.seoTitle as { message?: string } | undefined]} />
                  </Field>

                  <Field data-invalid={Boolean(errors.seoDescription) || undefined}>
                    <FieldLabel>
                      {t.products.seoDescription}
                      <span className="font-normal text-muted-foreground">（{t.common.optional}）</span>
                    </FieldLabel>
                    <LocalizedField
                      value={seoDescriptionValue}
                      max={PRODUCT_LIMITS.seoDescription}
                      locale={seoLocale}
                      onLocaleChange={setSeoLocale}
                    >
                      {(locale) => (
                        <Textarea
                          {...form.register(`seoDescription.${locale}`)}
                          rows={3}
                          disabled={pending}
                          placeholder={summaryValue[locale] || ""}
                        />
                      )}
                    </LocalizedField>
                    <FieldDescription>{t.products.seoDescriptionHint}</FieldDescription>
                    <FieldError errors={[errors.seoDescription as { message?: string } | undefined]} />
                  </Field>

                  <div className="rounded-lg border bg-muted/40 p-4">
                    <p className="mb-2 text-xs font-medium text-muted-foreground">{t.products.seoPreview}</p>
                    {previewTitle ? (
                      <div className="space-y-0.5">
                        <p className="truncate text-xs text-muted-foreground">
                          {localePath(seoLocale, `/products/${slugValue || "…"}`)}
                        </p>
                        <p className="truncate text-base font-medium text-blue-700 dark:text-blue-400">{previewTitle}</p>
                        <p className="line-clamp-2 text-sm text-muted-foreground">{previewDescription}</p>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">{t.products.seoPreviewEmpty}</p>
                    )}
                  </div>
                </FieldGroup>
              </CardContent>
            </Card>
          </TabsContent>

          {/* 設定 */}
          <TabsContent value="settings" keepMounted>
            <Card>
              <CardContent>
                <FieldGroup className="max-w-xl">
                  <Field>
                    <FieldLabel>{t.products.visibility}</FieldLabel>
                    <ul className="space-y-1 text-sm text-muted-foreground">
                      {VISIBILITY_ITEMS.map((item) => (
                        <li key={item.value} className="flex items-start gap-2">
                          <span className="mt-1.5 flex shrink-0">
                            <VisibilityDot visibility={item.value} />
                          </span>
                          <span>
                            <span className="font-medium text-foreground">{item.label}</span>：{t.products.visibilityHints[item.value]}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </Field>

                  <Field data-invalid={Boolean(errors.publishAt) || undefined}>
                    <FieldLabel htmlFor="publishAt">{t.products.publishAt}</FieldLabel>
                    <DatePicker
                      id="publishAt"
                      withTime
                      value={form.watch("publishAt") ?? ""}
                      onChange={(value) => form.setValue("publishAt", value, { shouldDirty: true, shouldValidate: true })}
                      disabled={pending}
                      aria-invalid={Boolean(errors.publishAt) || undefined}
                      className="w-fit! min-w-56"
                    />
                    <FieldDescription>{t.products.publishAtHint}</FieldDescription>
                    <FieldError errors={[errors.publishAt]} />
                  </Field>

                  <Field>
                    <FieldLabel>{t.products.productUrl}</FieldLabel>
                    {initialData ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-2 py-1.5 text-xs" title={productUrl}>
                          {productUrl}
                        </code>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={async () => {
                            await navigator.clipboard.writeText(productUrl);
                            toast.success(t.common.copied);
                          }}
                        >
                          <LinkIcon />
                          {t.products.copyUrl}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          nativeButton={false}
                          render={<a href={productUrl} target="_blank" rel="noreferrer" />}
                        >
                          <ExternalLinkIcon />
                          {t.products.openUrl}
                        </Button>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground">{t.products.productUrlAfterSave}</p>
                    )}
                    <FieldDescription>{t.products.productUrlHint}</FieldDescription>
                  </Field>

                  <Controller
                    control={form.control}
                    name="isFeatured"
                    render={({ field }) => (
                      <Field orientation="horizontal">
                        <FieldContent>
                          <FieldTitle>{t.products.isFeatured}</FieldTitle>
                          <FieldDescription>{t.products.isFeaturedHint}</FieldDescription>
                        </FieldContent>
                        <Switch checked={field.value ?? false} onCheckedChange={field.onChange} disabled={pending} />
                      </Field>
                    )}
                  />

                  <Controller
                    control={form.control}
                    name="badge"
                    render={({ field, fieldState }) => (
                      <Field data-invalid={fieldState.invalid || undefined}>
                        <FieldLabel>{t.products.badge}</FieldLabel>
                        <Select
                          items={badgeItems}
                          value={field.value ?? NONE}
                          onValueChange={(v) => field.onChange(v === NONE || v == null ? null : (String(v) as ProductBadge))}
                          disabled={pending}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {badgeItems.map((item) => (
                              <SelectItem key={item.value} value={item.value}>
                                {item.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FieldDescription>{t.products.badgeHint}</FieldDescription>
                        <FieldError errors={[fieldState.error]} />
                      </Field>
                    )}
                  />

                  <Controller
                    control={form.control}
                    name="tags"
                    render={({ field, fieldState }) => (
                      <Field data-invalid={fieldState.invalid || undefined}>
                        <FieldLabel>{t.products.tags}</FieldLabel>
                        <TagsField value={field.value ?? []} onChange={field.onChange} options={tagOptions} disabled={pending} />
                        <FieldDescription>{t.products.tagsHint}</FieldDescription>
                        <FieldError errors={[fieldState.error]} />
                      </Field>
                    )}
                  />

                  <Field data-invalid={Boolean(errors.externalUrl) || undefined}>
                    <FieldLabel htmlFor="externalUrl">{t.products.externalUrl}</FieldLabel>
                    <Input
                      id="externalUrl"
                      type="url"
                      {...form.register("externalUrl")}
                      disabled={pending}
                      placeholder="https://www.japanaceshop.com/products/…"
                    />
                    <FieldDescription>{t.products.externalUrlHint}</FieldDescription>
                    <FieldError errors={[errors.externalUrl]} />
                  </Field>
                </FieldGroup>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <SaveBar control={form.control} pending={pending} isEdit={isEdit} previewHref={previewHref} onCancel={onCancel} />
      </form>
    </>
  );
}
