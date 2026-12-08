import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/management/page-header";
import { PageSuspense } from "@/components/management/page-suspense";
import { Button } from "@/components/ui/button";
import { formatDateTime, formatUserAgent } from "@/lib/format";
import { isAuthAction, type HistoryTarget, type OperationAction } from "@/lib/history";
import { t } from "@/lib/i18n/admin";
import { listAdmins } from "@/lib/queries/admins";
import { existingTargets, listHistory } from "@/lib/queries/history";
import { HistoryFilters, type HistoryFilterValues } from "./components/history-filters";
import { LoginsTable, OperationsTable, type LoginRow, type OperationRow } from "./components/history-table";

export const metadata: Metadata = { title: t.history.title };

const secondsFormatter = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", second: "2-digit" });
/** History lines are often seconds apart, so the time is shown to the second. */
const formatTime = (date: Date) => `${formatDateTime(date)}:${secondsFormatter.format(date).padStart(2, "0")}`;

/** Where a history line links to. Lists are used for records without a page of their own. */
function targetHref(type: HistoryTarget | null, id: string | null): string | null {
  if (type === "product" && id) return `/management/products/${id}`;
  if (type === "category" && id) return `/management/categories/${id}`;
  if (type === "media") return "/management/media";
  if (type === "admin") return "/management/admins";
  if (type === "settings") return "/management/settings";
  return null;
}

async function HistoryContent({ searchParams }: Pick<PageProps<"/management/history">, "searchParams">) {
  const params = await searchParams;
  const param = (key: string) => {
    const value = params[key];
    return typeof value === "string" ? value : "";
  };
  const values: HistoryFilterValues = {
    tab: param("tab") === "logins" ? "logins" : "operations",
    q: param("q"),
    type: param("type"),
    admin: param("admin"),
    from: param("from"),
    to: param("to"),
  };
  const kind = values.tab === "logins" ? "auth" : "operation";

  const [result, adminRows] = await Promise.all([
    listHistory({
      kind,
      q: values.q,
      type: values.type,
      actorId: values.admin,
      from: values.from,
      to: values.to,
      page: Number(param("page")) || 1,
    }),
    listAdmins(),
  ]);

  const base = {
    actor: (r: (typeof result.rows)[number]) => ({
      id: r.id,
      at: formatTime(r.createdAt),
      actorName: r.actorName ?? "",
      actorEmail: r.actorEmail ?? "",
      ip: r.ip ?? "",
      device: formatUserAgent(r.userAgent),
      userAgent: r.userAgent ?? "",
    }),
  };

  let table: React.ReactNode;
  if (kind === "auth") {
    const rows: LoginRow[] = result.rows
      .filter((r) => isAuthAction(r.action))
      .map((r) => ({
        ...base.actor(r),
        action: isAuthAction(r.action) ? r.action : "logout",
        method: r.details.method ?? null,
        reason: r.details.reason ?? null,
      }));
    table = <LoginsTable rows={rows} />;
  } else {
    const existing = await existingTargets(result.rows);
    const rows: OperationRow[] = result.rows
      .filter((r) => !isAuthAction(r.action))
      .map((r) => {
        const exists = r.targetType === "settings" || (r.targetId ? existing.has(`${r.targetType}:${r.targetId}`) : false);
        return {
          ...base.actor(r),
          action: r.action as OperationAction,
          targetType: r.targetType,
          targetLabel: r.targetLabel ?? "",
          targetHref: exists ? targetHref(r.targetType, r.targetId) : null,
          // A reorder line without a single moved item has no target at all: nothing was deleted.
          targetGone: Boolean(r.targetId) && !exists,
          method: r.details.method ?? null,
          changes: r.details.changes ?? [],
          restorable: r.restorable && r.targetType === "product",
        };
      });
    table = <OperationsTable rows={rows} />;
  }

  const pageHref = (page: number) => {
    const query = new URLSearchParams();
    if (values.tab === "logins") query.set("tab", "logins");
    for (const key of ["q", "type", "admin", "from", "to"] as const) if (values[key]) query.set(key, values[key]);
    if (page > 1) query.set("page", String(page));
    const qs = query.toString();
    return qs ? `/management/history?${qs}` : "/management/history";
  };

  return (
    <>
      <PageHeader title={t.history.title} description={t.history.description} />
      <HistoryFilters
        values={values}
        admins={adminRows.map((a) => ({ id: a.id, label: a.name ? `${a.name}（${a.email}）` : a.email }))}
      />
      {table}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="text-xs text-muted-foreground">
          {t.history.total(result.total)}
          {result.pages > 1 ? ` · ${t.history.pageOf(result.page, result.pages)}` : ""}
        </span>
        {result.pages > 1 ? (
          <>
            {result.page > 1 ? (
              <Button variant="outline" size="sm" nativeButton={false} render={<Link href={pageHref(result.page - 1)} />}>
                {t.common.previous}
              </Button>
            ) : (
              <Button variant="outline" size="sm" disabled>
                {t.common.previous}
              </Button>
            )}
            {result.page < result.pages ? (
              <Button variant="outline" size="sm" nativeButton={false} render={<Link href={pageHref(result.page + 1)} />}>
                {t.common.next}
              </Button>
            ) : (
              <Button variant="outline" size="sm" disabled>
                {t.common.next}
              </Button>
            )}
          </>
        ) : null}
      </div>
    </>
  );
}

export default function HistoryPage({ searchParams }: PageProps<"/management/history">) {
  return (
    <PageSuspense>
      <HistoryContent searchParams={searchParams} />
    </PageSuspense>
  );
}
