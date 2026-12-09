"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { DatePicker } from "@/components/management/date-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AUTH_ACTIONS, HISTORY_TARGETS } from "@/lib/history";
import { t } from "@/lib/i18n/admin";
import { cn } from "@/lib/utils";

export type HistoryFilterValues = {
  tab: "operations" | "logins";
  q: string;
  type: string;
  admin: string;
  from: string;
  to: string;
};

const ALL = "all";
const FILTER_KEYS = ["q", "type", "admin", "from", "to"] as const;

/**
 * Tabs and filters of the history screen. Everything lives in the URL (the list is filtered and paged on the server),
 * so a filtered view can be reloaded or shared.
 */
export function HistoryFilters({ values, admins }: { values: HistoryFilterValues; admins: { id: string; label: string }[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState(values.q);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const go = (next: HistoryFilterValues) => {
    const params = new URLSearchParams();
    if (next.tab === "logins") params.set("tab", "logins");
    for (const key of FILTER_KEYS) if (next[key]) params.set(key, next[key]);
    const qs = params.toString();
    // Any change of filter goes back to the first page.
    startTransition(() => router.replace(qs ? `/management/history?${qs}` : "/management/history", { scroll: false }));
  };
  const update = (patch: Partial<HistoryFilterValues>) => go({ ...values, q: query.trim(), ...patch });

  const onQueryChange = (value: string) => {
    setQuery(value);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => go({ ...values, q: value.trim() }), 400);
  };

  const isLogins = values.tab === "logins";
  const typeItems = [
    { value: ALL, label: isLogins ? t.history.filterAllResults : t.history.filterAllTypes },
    ...(isLogins
      ? AUTH_ACTIONS.map((a) => ({ value: a as string, label: t.history.actions[a] as string }))
      : HISTORY_TARGETS.map((target) => ({ value: target as string, label: t.history.targets[target] as string }))),
  ];
  const adminItems = [{ value: ALL, label: t.history.filterAllAdmins }, ...admins.map((a) => ({ value: a.id, label: a.label }))];
  const hasFilters = FILTER_KEYS.some((key) => values[key]) || Boolean(query);

  return (
    <div className={cn("space-y-3", pending && "opacity-70")}>
      <Tabs
        value={values.tab}
        onValueChange={(tab) => {
          // The two lists have different filters: switching starts clean.
          if (timer.current) clearTimeout(timer.current);
          setQuery("");
          go({ tab: tab === "logins" ? "logins" : "operations", q: "", type: "", admin: "", from: "", to: "" });
        }}
      >
        <TabsList>
          <TabsTrigger value="operations">{t.history.tabOperations}</TabsTrigger>
          <TabsTrigger value="logins">{t.history.tabLogins}</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={isLogins ? t.history.searchLoginsPlaceholder : t.history.searchPlaceholder}
          aria-label={t.common.search}
          className="w-full max-w-xs"
        />
        <Select items={typeItems} value={values.type || ALL} onValueChange={(v) => update({ type: !v || v === ALL ? "" : String(v) })}>
          <SelectTrigger className="min-w-32" aria-label={isLogins ? t.history.filterResult : t.history.filterType}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {typeItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select items={adminItems} value={values.admin || ALL} onValueChange={(v) => update({ admin: !v || v === ALL ? "" : String(v) })}>
          <SelectTrigger className="max-w-64 min-w-32" aria-label={t.history.filterAdmin}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {adminItems.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-1.5">
          <DatePicker
            value={values.from}
            max={values.to || undefined}
            onChange={(from) => update({ from })}
            placeholder={t.history.dateFrom}
            aria-label={t.history.dateFrom}
          />
          <span className="text-muted-foreground">–</span>
          <DatePicker
            value={values.to}
            min={values.from || undefined}
            onChange={(to) => update({ to })}
            placeholder={t.history.dateTo}
            aria-label={t.history.dateTo}
          />
        </div>
        {hasFilters ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (timer.current) clearTimeout(timer.current);
              setQuery("");
              go({ tab: values.tab, q: "", type: "", admin: "", from: "", to: "" });
            }}
          >
            {t.history.clearFilters}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
