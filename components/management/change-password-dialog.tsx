"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { changeOwnPassword } from "@/actions/admins";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { t } from "@/lib/i18n/admin";
import { changePasswordSchema, type ChangePasswordInput } from "@/lib/validation/admin";

interface ChangePasswordDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** False for an account that has only ever used Google: there is no current password to ask for. */
  hasPassword: boolean;
}

/** The logged-in administrator changes their own password (opened from the user menu in the sidebar). */
export function ChangePasswordDialog({ open, onOpenChange, hasPassword }: ChangePasswordDialogProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const form = useForm<ChangePasswordInput>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: "", password: "", passwordConfirm: "" },
  });
  const errors = form.formState.errors;

  const close = (next: boolean) => {
    if (!next) form.reset();
    onOpenChange(next);
  };

  const onSubmit = (values: ChangePasswordInput) => {
    startTransition(async () => {
      const result = await changeOwnPassword(values);
      if (!result.ok) {
        if (result.field) form.setError(result.field as keyof ChangePasswordInput, { message: result.error });
        else toast.error(result.error);
        return;
      }
      toast.success(t.account.passwordChanged);
      close(false);
      // A Google-only account has a password from now on: the menu switches from "set" to "change".
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{hasPassword ? t.account.changePassword : t.account.setPassword}</DialogTitle>
          <DialogDescription>{hasPassword ? t.account.changePasswordHint : t.account.setPasswordHint}</DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-5">
          <FieldGroup>
            {hasPassword ? (
              <Field data-invalid={Boolean(errors.currentPassword) || undefined}>
                <FieldLabel htmlFor="currentPassword">{t.account.currentPassword}</FieldLabel>
                <Input
                  id="currentPassword"
                  type="password"
                  autoComplete="current-password"
                  aria-invalid={Boolean(errors.currentPassword) || undefined}
                  {...form.register("currentPassword")}
                  disabled={pending}
                />
                <FieldError errors={[errors.currentPassword]} />
              </Field>
            ) : null}
            <Field data-invalid={Boolean(errors.password) || undefined}>
              <FieldLabel htmlFor="newPassword">{t.account.newPassword}</FieldLabel>
              <Input
                id="newPassword"
                type="password"
                autoComplete="new-password"
                aria-invalid={Boolean(errors.password) || undefined}
                {...form.register("password")}
                disabled={pending}
              />
              <FieldDescription>{t.invite.passwordHint}</FieldDescription>
              <FieldError errors={[errors.password]} />
            </Field>
            <Field data-invalid={Boolean(errors.passwordConfirm) || undefined}>
              <FieldLabel htmlFor="newPasswordConfirm">{t.invite.passwordConfirm}</FieldLabel>
              <Input
                id="newPasswordConfirm"
                type="password"
                autoComplete="new-password"
                aria-invalid={Boolean(errors.passwordConfirm) || undefined}
                {...form.register("passwordConfirm")}
                disabled={pending}
              />
              <FieldError errors={[errors.passwordConfirm]} />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => close(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" disabled={pending}>
              {t.common.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
