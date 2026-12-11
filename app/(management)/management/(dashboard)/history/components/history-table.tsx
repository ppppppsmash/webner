"use client";

import { announceChange } from "@/components/management/presence";
import { ArrowRightIcon, ChevronDownIcon, Undo2Icon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState, useTransition } from "react";
import { toast } from "sonner";
import { restoreProduct } from "@/actions/product-restore";
import { AlertModal } from "@/components/management/alert-modal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type {
  AuthAction,
  HistoryChange,
  HistoryTarget,
  HistoryValue,
  LoginFailReason,
  LoginMethod,
  OperationAction,
} from "@/lib/history";
import { t } from "@/lib/i18n/admin";
import { isLocale, LOCALE_LABELS } from "@/lib/i18n/locales";
import { cn } from "@/lib/utils";

type RowBase = {
  id: string;
  at: string;
  actorName: string;
  actorEmail: string;
  ip: string;
  device: string;
  userAgent: string;
};

export type OperationRow = RowBase & {
  action: OperationAction;
  targetType: HistoryTarget | null;
  targetLabel: string;
  /** Null when the record no longer exists */
  targetHref: string | null;
  targetGone: boolean;
  method: LoginMethod | null;
  changes: HistoryChange[];
  /** A product line that kept the content from before the change: it can be put back */
  restorable: boolean;
};

export type LoginRow = RowBase & {
  action: AuthAction;
  method: LoginMethod | null;
  reason: LoginFailReason | null;
};

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

/** "name.de" → "名稱（Deutsch）" */
function fieldLabel(field: string): string {
  const [base, locale] = field.split(".");
  const label = t.history.fields[base] ?? base;
  return locale && isLocale(locale) ? `${label}（${LOCALE_LABELS[locale]}）` : label;
}

const lookup = (labels: Record<string, string>, value: string) => labels[value] ?? value;

/** Stored values are raw (enum ids, "true" / "false"); they are put into words here. */
function valueLabel(field: string, value: string): string {
  switch (field.split(".")[0]) {
    case "visibility":
      return lookup(t.products.visibilityLabels, value);
    case "badge":
      return lookup(t.products.badges, value);
    case "isFeatured":
    case "showShopLink":
      return value === "true" ? t.common.yes : t.common.no;
    case "role":
      return lookup({ owner: t.admins.roleOwner, admin: t.admins.roleAdmin }, value);
    case "status":
      return lookup({ invited: t.admins.statusInvited, active: t.admins.statusActive, disabled: t.admins.statusDisabled }, value);
    case "kind":
      return lookup(t.media.kinds, value);
    case "position":
      return t.history.position(value);
    default:
      return value;
  }
}

const ACTION_TONE: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  create: "default",
  upload: "default",
  invite: "default",
  activate: "default",
  delete: "destructive",
  disable: "destructive",
};
const actionTone = (action: string) => ACTION_TONE[action.split(".")[1] ?? ""] ?? "secondary";

function Actor({ name, email }: { name: string; email: string }) {
  if (!name && !email) return <span className="text-xs text-muted-foreground">{t.history.unknownActor}</span>;
  return (
    <div className="flex flex-col">
      <span className="font-medium">{name || email}</span>
      {name && email ? <span className="text-xs text-muted-foreground">{email}</span> : null}
    </div>
  );
}

function Empty() {
  return <span className="text-muted-foreground">{t.history.empty}</span>;
}

// ---------------------------------------------------------------------------
// One changed field
// ---------------------------------------------------------------------------

const OLD = "rounded bg-red-500/10 px-1.5 py-0.5 text-red-700 dark:text-red-300";
const NEW = "rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300";

const asList = (value: HistoryValue): string[] => (Array.isArray(value) ? value : value === null ? [] : [value]);

function ListChange({ change }: { change: HistoryChange }) {
  const before = asList(change.before);
  const after = asList(change.after);
  const added = after.filter((v) => !before.includes(v));
  const removed = before.filter((v) => !after.includes(v));
  const label = (v: string) => valueLabel(change.field, v);

  if (!added.length && !removed.length) {
    return (
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">{t.history.reordered}</p>
        <ol className="list-decimal space-y-0.5 pl-5">
          {after.map((v, i) => (
            <li key={`${v}-${i}`} className="break-all">
              {label(v)}
            </li>
          ))}
        </ol>
      </div>
    );
  }
  return (
    <ul className="space-y-1">
      {removed.map((v, i) => (
        <li key={`r-${v}-${i}`} className="flex items-start gap-2">
          <span className="w-8 shrink-0 text-xs leading-6 text-muted-foreground">{t.history.removed}</span>
          <span className={cn(OLD, "break-all line-through")}>{label(v)}</span>
        </li>
      ))}
      {added.map((v, i) => (
        <li key={`a-${v}-${i}`} className="flex items-start gap-2">
          <span className="w-8 shrink-0 text-xs leading-6 text-muted-foreground">{t.history.added}</span>
          <span className={cn(NEW, "break-all")}>{label(v)}</span>
        </li>
      ))}
    </ul>
  );
}

function ChangeValue({ change }: { change: HistoryChange }) {
  const { before, after } = change;
  if (before === null && after === null) return <span className="text-muted-foreground">{t.history.formatOnly}</span>;
  if (Array.isArray(before) || Array.isArray(after)) return <ListChange change={change} />;

  const text = (value: string | null, className: string) =>
    value === null ? <Empty /> : <span className={cn(className, "break-words whitespace-pre-wrap")}>{valueLabel(change.field, value)}</span>;
  const long = (before?.length ?? 0) + (after?.length ?? 0) > 80;

  return (
    <div className={cn("flex gap-2", long ? "flex-col items-start" : "flex-wrap items-center")}>
      <span className="sr-only">{t.history.before}</span>
      {text(before, cn(OLD, after !== null && "line-through"))}
      <ArrowRightIcon aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", long && "rotate-90")} />
      <span className="sr-only">{t.history.after}</span>
      {text(after, NEW)}
    </div>
  );
}

function Details({ row, method }: { row: RowBase; method?: LoginMethod | null }) {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
      {method ? (
        <div className="flex gap-1.5">
          <dt>{t.history.method}</dt>
          <dd className="text-foreground">{t.history.methods[method]}</dd>
        </div>
      ) : null}
      <div className="flex gap-1.5">
        <dt>{t.history.ip}</dt>
        <dd className="text-foreground">{row.ip || "—"}</dd>
      </div>
      <div className="flex gap-1.5">
        <dt>{t.history.device}</dt>
        <dd className="text-foreground">{row.device}</dd>
      </div>
      {row.userAgent ? (
        <div className="flex min-w-0 gap-1.5">
          <dt className="shrink-0">{t.history.userAgent}</dt>
          <dd className="break-all">{row.userAgent}</dd>
        </div>
      ) : null}
    </dl>
  );
}

/** Short text for the list: a single short change is shown in full, otherwise the number of changed fields. */
function changeSummary(changes: HistoryChange[]): string {
  if (!changes.length) return "—";
  if (changes.length === 1) {
    const [c] = changes;
    if (typeof c.before === "string" && typeof c.after === "string" && c.before.length + c.after.length <= 40) {
      return `${fieldLabel(c.field)}：${valueLabel(c.field, c.before)} → ${valueLabel(c.field, c.after)}`;
    }
  }
  return t.history.changeCount(changes.length);
}

function EmptyRow({ colSpan }: { colSpan: number }) {
  return (
    <TableRow>
      <TableCell colSpan={colSpan} className="h-24 text-center text-muted-foreground">
        {t.common.noResults}
      </TableCell>
    </TableRow>
  );
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

/** "Restore" under the details of a product line: the product goes back to what it was before that change. */
function RestoreButton({ row }: { row: OperationRow }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const gone = row.targetGone;

  const restore = () =>
    startTransition(async () => {
      const result = await restoreProduct(row.id);
      if (!result.ok) {
        toast.error(result.error);
        setOpen(false);
        return;
      }
      if (!result.data.recreated) announceChange("saved", [`/management/products/${result.data.id}`]);
      toast.success(result.data.recreated ? t.history.restoredAsDraft : t.history.restored);
      setOpen(false);
      if (result.data.recreated) router.push(`/management/products/${result.data.id}`);
      else router.refresh();
    });

  return (
    <>
      <Button type="button" variant="outline" size="sm" data-testid="history-restore" onClick={() => setOpen(true)}>
        <Undo2Icon />
        {gone ? t.history.restoreDeleted : t.history.restore}
      </Button>
      <AlertModal
        open={open}
        onOpenChange={setOpen}
        onConfirm={restore}
        loading={pending}
        title={gone ? t.history.restoreDeletedTitle(row.targetLabel) : t.history.restoreTitle(row.targetLabel)}
        description={gone ? t.history.restoreDeletedDescription : t.history.restoreDescription}
        actionLabel={t.history.restoreAction}
      />
    </>
  );
}

export function OperationsTable({ rows }: { rows: OperationRow[] }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className="overflow-hidden rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/40 hover:bg-muted/40">
            <TableHead className="px-3">{t.history.time}</TableHead>
            <TableHead className="px-3">{t.history.actor}</TableHead>
            <TableHead className="px-3">{t.history.action}</TableHead>
            <TableHead className="px-3">{t.history.target}</TableHead>
            <TableHead className="px-3">{t.history.changes}</TableHead>
            <TableHead className="w-px px-3" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length ? (
            rows.map((row) => {
              const expanded = open.has(row.id);
              return (
                <Fragment key={row.id}>
                  <TableRow
                    data-testid="history-row"
                    className={cn("cursor-pointer", expanded && "bg-muted/30")}
                    onClick={() => toggle(row.id)}
                  >
                    <TableCell className="px-3 text-xs whitespace-nowrap text-muted-foreground tabular-nums">{row.at}</TableCell>
                    <TableCell className="px-3">
                      <Actor name={row.actorName} email={row.actorEmail} />
                    </TableCell>
                    <TableCell className="px-3">
                      <Badge variant={actionTone(row.action)}>{t.history.actions[row.action] ?? row.action}</Badge>
                    </TableCell>
                    <TableCell className="max-w-72 px-3 whitespace-normal">
                      {row.targetLabel ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {row.targetHref ? (
                            <Link href={row.targetHref} className="font-medium break-all hover:underline" onClick={(e) => e.stopPropagation()}>
                              {row.targetLabel}
                            </Link>
                          ) : (
                            <span className="break-all">{row.targetLabel}</span>
                          )}
                          {row.targetGone ? (
                            <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal text-muted-foreground">
                              {t.history.deletedTarget}
                            </Badge>
                          ) : null}
                        </div>
                      ) : row.targetType === "settings" && row.targetHref ? (
                        <Link href={row.targetHref} className="hover:underline" onClick={(e) => e.stopPropagation()}>
                          {t.history.targets.settings}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="max-w-80 px-3 text-sm whitespace-normal">{changeSummary(row.changes)}</TableCell>
                    <TableCell className="px-3">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-label={t.history.showDetails}
                        className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggle(row.id);
                        }}
                      >
                        <ChevronDownIcon className={cn("size-4 transition-transform", expanded && "rotate-180")} />
                      </button>
                    </TableCell>
                  </TableRow>
                  {expanded ? (
                    <TableRow data-testid="history-details" className="bg-muted/20 hover:bg-muted/20">
                      <TableCell colSpan={6} className="space-y-4 px-4 py-4 whitespace-normal">
                        {row.changes.length ? (
                          <dl className="grid gap-x-4 gap-y-3 text-sm sm:grid-cols-[11rem_minmax(0,1fr)]">
                            {row.changes.map((change) => (
                              <Fragment key={change.field}>
                                <dt className="text-muted-foreground sm:leading-6">{fieldLabel(change.field)}</dt>
                                <dd className="min-w-0">
                                  <ChangeValue change={change} />
                                </dd>
                              </Fragment>
                            ))}
                          </dl>
                        ) : (
                          <p className="text-sm text-muted-foreground">{t.history.noChanges}</p>
                        )}
                        {row.restorable ? <RestoreButton row={row} /> : null}
                        <Details row={row} method={row.method} />
                      </TableCell>
                    </TableRow>
                  ) : null}
                </Fragment>
              );
            })
          ) : (
            <EmptyRow colSpan={6} />
          )}
        </TableBody>
      </Table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Logins
// ---------------------------------------------------------------------------

export function LoginsTable({ rows }: { rows: LoginRow[] }) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/40 hover:bg-muted/40">
            <TableHead className="px-3">{t.history.time}</TableHead>
            <TableHead className="px-3">{t.history.account}</TableHead>
            <TableHead className="px-3">{t.history.result}</TableHead>
            <TableHead className="px-3">{t.history.method}</TableHead>
            <TableHead className="px-3">{t.history.ip}</TableHead>
            <TableHead className="px-3">{t.history.device}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length ? (
            rows.map((row) => (
              <TableRow key={row.id} data-testid="history-row">
                <TableCell className="px-3 text-xs whitespace-nowrap text-muted-foreground tabular-nums">{row.at}</TableCell>
                <TableCell className="px-3">
                  <Actor name={row.actorName} email={row.actorEmail} />
                </TableCell>
                <TableCell className="px-3 whitespace-normal">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={row.action === "login.failed" ? "destructive" : row.action === "logout" ? "outline" : "default"}>
                      {t.history.actions[row.action]}
                    </Badge>
                    {row.reason ? <span className="text-xs text-muted-foreground">{t.history.reasons[row.reason] ?? row.reason}</span> : null}
                  </div>
                </TableCell>
                <TableCell className="px-3 text-sm">{row.method ? t.history.methods[row.method] : "—"}</TableCell>
                <TableCell className="px-3 text-sm tabular-nums">{row.ip || "—"}</TableCell>
                <TableCell className="px-3 text-sm">
                  <span title={row.userAgent || undefined}>{row.device}</span>
                </TableCell>
              </TableRow>
            ))
          ) : (
            <EmptyRow colSpan={6} />
          )}
        </TableBody>
      </Table>
    </div>
  );
}
