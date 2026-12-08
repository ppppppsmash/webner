"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { reloadDiscardingChanges } from "@/components/management/unsaved-guard";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n/admin";

interface SaveConflictDialogProps {
  /** Who saved in the meantime (text from the server); null = closed */
  message: string | null;
  onClose: () => void;
  /** Save again, replacing what the other person saved */
  onOverwrite: () => void;
}

/**
 * Shown when a save was refused because somebody else saved the same record while the form was open
 * (`CONFLICT_FIELD`, lib/save-conflict.ts). Three ways out: keep editing, reload the latest version
 * (the unsaved changes are lost), or save anyway.
 */
export function SaveConflictDialog({ message, onClose, onOverwrite }: SaveConflictDialogProps) {
  return (
    <AlertDialog open={message !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <AlertDialogContent data-testid="save-conflict">
        <AlertDialogHeader>
          <AlertDialogTitle>{t.conflict.title}</AlertDialogTitle>
          <AlertDialogDescription>
            {message}
            <br />
            {t.conflict.hint}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t.conflict.keepEditing}</AlertDialogCancel>
          <Button variant="outline" onClick={reloadDiscardingChanges}>
            {t.conflict.reload}
          </Button>
          <AlertDialogAction variant="destructive" onClick={onOverwrite}>
            {t.conflict.overwrite}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
