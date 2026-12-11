"use client";

import { announceChange } from "@/components/management/presence";
import { ChevronDownIcon, FolderPlusIcon, TrashIcon, XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { addProductsToCategory, deleteProducts, setProductsVisibility } from "@/actions/products";
import { AlertModal } from "@/components/management/alert-modal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ActionResult } from "@/lib/action-result";
import { t } from "@/lib/i18n/admin";
import { VISIBILITY_ITEMS, VisibilityDot } from "./visibility-select";

export type CategoryOption = { value: string; label: string };

interface BulkActionsProps {
  /** Checked products that are in the list right now (a search or filter narrows the selection) */
  ids: string[];
  categories: CategoryOption[];
  onDone: () => void;
  onClear: () => void;
}

/** Bar above the product list while products are checked: change the status, add a category, delete. */
export function BulkActions({ ids, categories, onDone, onClear }: BulkActionsProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [categoryId, setCategoryId] = useState<string | null>(null);

  const run = (action: () => Promise<ActionResult<{ count: number }>>, message: (n: number) => string, kind: "saved" | "deleted" = "saved") => {
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      // Anybody who has one of these products open learns that it changed.
      if (result.data.count) announceChange(kind, ids.map((id) => `/management/products/${id}`));
      if (result.data.count) toast.success(message(result.data.count));
      else toast.info(t.products.bulkNoChange);
      setConfirmDelete(false);
      setCategoryOpen(false);
      onDone();
      router.refresh();
    });
  };

  return (
    <div
      role="region"
      aria-label={t.products.bulkActions}
      data-testid="bulk-actions"
      className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2"
    >
      <span className="mr-1 text-sm font-medium tabular-nums" aria-live="polite">
        {t.products.selected(ids.length)}
      </span>

      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={pending} />}>
          {t.products.bulkVisibility}
          <ChevronDownIcon data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {VISIBILITY_ITEMS.map((item) => (
            <DropdownMenuItem key={item.value} onClick={() => run(() => setProductsVisibility(ids, item.value), t.products.bulkUpdated)}>
              <VisibilityDot visibility={item.value} />
              {item.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <Button variant="outline" size="sm" disabled={pending || !categories.length} onClick={() => setCategoryOpen(true)}>
        <FolderPlusIcon data-icon="inline-start" />
        {t.products.bulkCategory}
      </Button>

      <Button variant="outline" size="sm" className="text-destructive" disabled={pending} onClick={() => setConfirmDelete(true)}>
        <TrashIcon data-icon="inline-start" />
        {t.common.delete}
      </Button>

      <Button variant="ghost" size="sm" className="ml-auto" disabled={pending} onClick={onClear}>
        <XIcon data-icon="inline-start" />
        {t.products.clearSelection}
      </Button>

      <AlertModal
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        onConfirm={() => run(() => deleteProducts(ids), t.products.bulkDeleted, "deleted")}
        loading={pending}
        title={t.products.bulkDeleteTitle(ids.length)}
        description={t.products.bulkDeleteDescription}
      />

      <Dialog open={categoryOpen} onOpenChange={setCategoryOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.products.bulkCategoryTitle(ids.length)}</DialogTitle>
            <DialogDescription>{t.products.bulkCategoryHint}</DialogDescription>
          </DialogHeader>
          <Select items={categories} value={categoryId} onValueChange={(v) => setCategoryId(v as string | null)}>
            <SelectTrigger className="w-full" aria-label={t.products.category}>
              <SelectValue placeholder={t.products.bulkCategoryPlaceholder} />
            </SelectTrigger>
            <SelectContent>
              {categories.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setCategoryOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button
              disabled={pending || !categoryId}
              onClick={() => categoryId && run(() => addProductsToCategory(ids, categoryId), t.products.bulkUpdated)}
            >
              {t.products.bulkAdd}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
