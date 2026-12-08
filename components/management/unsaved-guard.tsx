"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertModal } from "@/components/management/alert-modal";
import { t } from "@/lib/i18n/admin";

let reloading = false;

/** Reload the page on purpose (the person already chose to drop the unsaved changes): the browser must not ask again. */
export function reloadDiscardingChanges() {
  reloading = true;
  window.location.reload();
}

/**
 * Asks before a form with unsaved changes is left.
 *   - closing or reloading the tab, or typing another address: the browser's own question (`beforeunload`)
 *   - a link inside the panel (sidebar, breadcrumb, back link …): the click is held and `dialog` asks
 *   - a button that leaves (取消): call `leave(href)` instead of `router.push(href)`
 * Not covered: the browser's back button, and logging out.
 *
 * The form passes `formState.isDirty` and renders `dialog`. After a save that stays on the page it must
 * `form.reset(values)`, otherwise the form still counts as changed.
 */
export function useUnsavedGuard(dirty: boolean) {
  const router = useRouter();
  const [target, setTarget] = useState<string | null>(null);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (reloading) return;
      e.preventDefault();
    };
    // Capture phase: runs before the link's own handler, so the navigation never starts.
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.target === "_blank" || link.hasAttribute("download")) return;
      const url = new URL(link.href, window.location.href);
      // Another site leaves the page for real: the browser's own question covers it.
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      setTarget(url.pathname + url.search + url.hash);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty]);

  /** For buttons that leave the form: asks first when there are unsaved changes. */
  const leave = (href: string) => {
    if (dirty) setTarget(href);
    else router.push(href);
  };

  const dialog = (
    <AlertModal
      open={target !== null}
      onOpenChange={(open) => (!open ? setTarget(null) : undefined)}
      onConfirm={() => {
        if (target) router.push(target);
        setTarget(null);
      }}
      title={t.unsaved.title}
      description={t.unsaved.description}
      actionLabel={t.unsaved.leave}
      cancelLabel={t.unsaved.stay}
    />
  );

  return { leave, dialog };
}
