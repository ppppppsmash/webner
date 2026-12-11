"use client";

import { announceChange } from "@/components/management/presence";
import { ArrowDownToLineIcon, ArrowUpToLineIcon, CopyPlusIcon, ExternalLinkIcon, EyeIcon, LinkIcon, MoreHorizontalIcon, PencilIcon, TrashIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { deleteProduct, duplicateProduct } from "@/actions/products";
import { AlertModal } from "@/components/management/alert-modal";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { t } from "@/lib/i18n/admin";
import { productPreviewPath, publicProductUrl } from "@/lib/public-url";
import type { ProductColumn } from "./products-table";

interface ProductCellActionsProps {
  data: ProductColumn;
  /** Move to the first / last position of the list (omitted when already there) */
  onMoveTop?: () => void;
  onMoveBottom?: () => void;
}

export function ProductCellActions({ data, onMoveTop, onMoveBottom }: ProductCellActionsProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  const onDelete = () => {
    startTransition(async () => {
      const result = await deleteProduct(data.id);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      announceChange("deleted", [`/management/products/${data.id}`]);
      toast.success(t.products.deleted);
      setOpen(false);
      router.refresh();
    });
  };

  const onDuplicate = () => {
    startTransition(async () => {
      const result = await duplicateProduct(data.id);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(t.products.duplicated);
      router.push(`/management/products/${result.data.id}`);
    });
  };

  return (
    <>
      <AlertModal open={open} onOpenChange={setOpen} onConfirm={onDelete} loading={pending} />
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t.common.actions} />}>
          <MoreHorizontalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => router.push(`/management/products/${data.id}`)}>
            <PencilIcon />
            {t.common.edit}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={pending} onClick={onDuplicate}>
            <CopyPlusIcon />
            {t.products.duplicate}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={async () => {
              await navigator.clipboard.writeText(publicProductUrl(data.slug));
              toast.success(t.common.copied);
            }}
          >
            <LinkIcon />
            {t.products.copyUrl}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => window.open(productPreviewPath(data.id), "_blank", "noopener")}>
            <EyeIcon />
            {t.preview.open}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => window.open(publicProductUrl(data.slug), "_blank", "noopener")}>
            <ExternalLinkIcon />
            {t.products.openUrl}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!onMoveTop} onClick={() => onMoveTop?.()}>
            <ArrowUpToLineIcon />
            {t.products.moveTop}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!onMoveBottom} onClick={() => onMoveBottom?.()}>
            <ArrowDownToLineIcon />
            {t.products.moveBottom}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setOpen(true)}>
            <TrashIcon />
            {t.common.delete}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
