"use client";

import { CheckCircle2Icon, FileSpreadsheetIcon, Loader2Icon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { checkProductImport, finishProductImport, importProducts, type ImportRowResult } from "@/actions/product-import";
import { FileDropZone } from "@/components/management/file-drop-zone";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { t } from "@/lib/i18n/admin";
import { LOCALE_LABELS, LOCALES, type Locale } from "@/lib/i18n/locales";
import { IMPORT_CHUNK_SIZE, parseProductSheet, type ImportRow, type ImportSkipped } from "@/lib/product-import";
import { cn } from "@/lib/utils";

const isXlsx = (file: File) => /\.xlsx$/i.test(file.name);

type PreviewRow = ImportRow & {
  /** The registered product this row updates (null: a new product) */
  existingId: string | null;
  newCategory: boolean;
};

type Preview = {
  fileName: string;
  rows: PreviewRow[];
  skipped: ImportSkipped[];
  newCategories: string[];
};

type Outcome = { created: number; updated: number; unchanged: number; failed: number; failedLines: number[] };

const tx = t.productImport;

/** Which languages a row has a name in (the name decides whether the product shows up in that language). */
function Languages({ row }: { row: ImportRow }) {
  return (
    <span className="flex gap-1">
      {LOCALES.map((locale: Locale) => (
        <span
          key={locale}
          title={LOCALE_LABELS[locale]}
          className={cn(
            "flex size-5 items-center justify-center rounded text-[11px]",
            row.name[locale] ? "bg-foreground/85 text-background" : "border border-dashed text-muted-foreground/60",
          )}
        >
          {tx.localeShort[locale]}
        </span>
      ))}
    </span>
  );
}

function FormatGuide() {
  return (
    <div className="space-y-3 rounded-lg border bg-muted/30 p-4 text-sm">
      <p className="font-medium">{tx.formatTitle}</p>
      <p className="text-muted-foreground">{tx.formatRows}</p>
      <dl className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-3 gap-y-1">
        {tx.formatColumns.map(([column, text]) => (
          <div key={column} className="contents">
            <dt className="font-medium tabular-nums">{column}</dt>
            <dd className="text-muted-foreground">{text}</dd>
          </div>
        ))}
      </dl>
      <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
        {tx.rules.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ul>
      <div className="space-y-1 border-t pt-3 text-muted-foreground">
        <p>
          <a href="/management/products/export" download className="font-medium text-foreground underline underline-offset-4">
            {tx.export}
          </a>
          ：{tx.exportHint}
        </p>
        <p>{tx.exportNote}</p>
      </div>
    </div>
  );
}

/**
 * Excel import of products in three steps: choose a file → preview what each row will do → import in batches.
 * The file is read in the browser; only the text of the rows is sent to the server.
 */
export function ProductImport() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const reset = () => {
    setPreview(null);
    setOutcome(null);
    setProgress(null);
  };

  const readFile = async (file: File) => {
    if (!isXlsx(file)) {
      toast.error(tx.notXlsx);
      return;
    }
    setReading(true);
    reset();
    try {
      // Loaded on demand: the reader is only needed on this screen, after a file was chosen.
      const { readSheet } = await import("read-excel-file/web-worker");
      const parsed = parseProductSheet((await readSheet(file)) as unknown[][]);
      if (!parsed.ok) {
        toast.error(parsed.error === "format" ? tx.badFormat : tx.noRows);
        return;
      }
      const check = await checkProductImport({
        items: parsed.rows.map((r) => ({ itemName: r.itemName, nameZh: r.name["zh-TW"] ?? "" })),
        categories: parsed.rows.map((r) => r.category["zh-TW"] ?? ""),
      });
      if (!check.ok) {
        toast.error(check.error);
        return;
      }
      const newCategories = new Set(check.data.newCategories);
      setPreview({
        fileName: file.name,
        skipped: parsed.skipped,
        newCategories: check.data.newCategories,
        rows: parsed.rows.map((r) => ({
          ...r,
          existingId: check.data.existing[r.itemName]?.id ?? null,
          newCategory: newCategories.has(r.category["zh-TW"] ?? ""),
        })),
      });
    } catch (error) {
      console.error(error);
      toast.error(tx.readFailed);
    } finally {
      setReading(false);
      if (input.current) input.current.value = "";
    }
  };

  const run = async () => {
    if (!preview) return;
    const rows: ImportRow[] = preview.rows.map((r) => ({
      line: r.line,
      itemName: r.itemName,
      volume: r.volume,
      category: r.category,
      name: r.name,
      summary: r.summary,
      description: r.description,
    }));
    const results: ImportRowResult[] = [];
    setProgress({ done: 0, total: rows.length });

    for (let start = 0; start < rows.length; start += IMPORT_CHUNK_SIZE) {
      const batch = rows.slice(start, start + IMPORT_CHUNK_SIZE);
      const result = await importProducts({ rows: batch }).catch(() => null);
      // A batch that could not be sent at all counts as failed row by row; the remaining batches still run.
      results.push(...(result?.ok ? result.data : batch.map((r) => ({ line: r.line, status: "failed" as const }))));
      setProgress({ done: Math.min(start + batch.length, rows.length), total: rows.length });
    }

    const count = (status: ImportRowResult["status"]) => results.filter((r) => r.status === status).length;
    const done: Outcome = {
      created: count("created"),
      updated: count("updated"),
      unchanged: count("unchanged"),
      failed: count("failed"),
      failedLines: results.filter((r) => r.status === "failed").map((r) => r.line),
    };
    await finishProductImport({
      fileName: preview.fileName,
      created: done.created,
      updated: done.updated,
      unchanged: done.unchanged,
      failed: done.failed,
      skipped: preview.skipped.length,
    }).catch(() => null);

    setOutcome(done);
    setProgress(null);
    if (done.failed) toast.error(tx.resultFailed(done.failed));
    else toast.success(tx.done(done.created + done.updated));
    router.refresh();
  };

  const picker = (
    <>
      <input
        ref={input}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="hidden"
        data-testid="import-file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void readFile(file);
        }}
      />
      <Button variant={preview ? "outline" : "default"} disabled={reading || Boolean(progress)} onClick={() => input.current?.click()}>
        {reading ? <Loader2Icon data-icon="inline-start" className="animate-spin" /> : <FileSpreadsheetIcon data-icon="inline-start" />}
        {reading ? tx.reading : preview ? tx.chooseAnother : tx.choose}
      </Button>
    </>
  );

  // ---- step 3: result -----------------------------------------------------
  if (preview && outcome) {
    return (
      <div className="space-y-4">
        <div className="space-y-3 rounded-lg border p-5" data-testid="import-result">
          <p className="flex items-center gap-2 text-lg font-medium">
            <CheckCircle2Icon className="size-5 text-emerald-600" />
            {tx.doneTitle}
          </p>
          <p className="text-sm text-muted-foreground">{preview.fileName}</p>
          <div className="flex flex-wrap gap-2">
            <Badge>{tx.resultCreated(outcome.created)}</Badge>
            <Badge variant="secondary">{tx.resultUpdated(outcome.updated)}</Badge>
            {outcome.unchanged ? <Badge variant="outline">{tx.resultUnchanged(outcome.unchanged)}</Badge> : null}
            {preview.skipped.length ? <Badge variant="outline">{tx.resultSkipped(preview.skipped.length)}</Badge> : null}
            {outcome.failed ? <Badge variant="destructive">{tx.resultFailed(outcome.failed)}</Badge> : null}
          </div>
          {outcome.failedLines.length ? (
            <p className="text-sm text-destructive">
              {tx.failedRows}：{outcome.failedLines.join("、")}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button nativeButton={false} render={<Link href="/management/products" />}>
            {tx.goToProducts}
          </Button>
          <Button variant="outline" nativeButton={false} render={<Link href="/management/history?type=product" />}>
            {tx.viewHistory}
          </Button>
          <Button variant="ghost" onClick={reset}>
            {tx.chooseAnother}
          </Button>
        </div>
      </div>
    );
  }

  // ---- step 1: choose a file ------------------------------------------------
  if (!preview) {
    return (
      <div className="space-y-4">
        <FileDropZone accept={[]} match={isXlsx} multiple={false} disabled={reading} onFiles={(files) => void readFile(files[0])} hint={tx.dropHint}>
          <div className="flex flex-col items-center gap-3 py-8">
            <FileSpreadsheetIcon className="size-8 text-muted-foreground" />
            {picker}
          </div>
        </FileDropZone>
        <FormatGuide />
      </div>
    );
  }

  // ---- step 2: preview --------------------------------------------------------
  const creates = preview.rows.filter((r) => !r.existingId).length;
  const updates = preview.rows.length - creates;
  const missing = LOCALES.map((locale) => ({ locale, n: preview.rows.filter((r) => !r.name[locale]).length })).filter((m) => m.n);
  const lines = [
    ...preview.rows.map((row) => ({ line: row.line, row, skip: null as ImportSkipped | null })),
    ...preview.skipped.map((skip) => ({ line: skip.line, row: null as PreviewRow | null, skip })),
  ].sort((a, b) => a.line - b.line);

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-lg border p-4">
        <p className="text-sm font-medium">{tx.fileSummary(preview.fileName, lines.length)}</p>
        <div className="flex flex-wrap gap-2" data-testid="import-summary">
          <Badge>{tx.countCreate(creates)}</Badge>
          <Badge variant="secondary">{tx.countUpdate(updates)}</Badge>
          {preview.skipped.length ? <Badge variant="outline">{tx.countSkip(preview.skipped.length)}</Badge> : null}
          {preview.newCategories.length ? <Badge variant="outline">{tx.countNewCategories(preview.newCategories.length)}</Badge> : null}
        </div>
        {missing.length ? (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            {missing.map((m) => tx.missingNames(LOCALE_LABELS[m.locale], m.n)).join("、")}
          </p>
        ) : null}
        {progress ? (
          <div className="space-y-2" role="status">
            <p className="text-sm">{tx.importing(progress.done, progress.total)}</p>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full bg-primary transition-[width]" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
            </div>
            <p className="text-xs text-muted-foreground">{tx.keepOpen}</p>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!preview.rows.length} onClick={() => void run()}>
              {preview.rows.length ? tx.start(preview.rows.length) : tx.nothingToImport}
            </Button>
            {picker}
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="px-3">{tx.line}</TableHead>
              <TableHead className="px-3">{tx.itemName}</TableHead>
              <TableHead className="px-3">{tx.name}</TableHead>
              <TableHead className="px-3">{tx.category}</TableHead>
              <TableHead className="px-3">{tx.volume}</TableHead>
              <TableHead className="px-3" title={tx.languagesHint}>
                {tx.languages}
              </TableHead>
              <TableHead className="px-3">{tx.action}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map(({ line, row, skip }) => (
              <TableRow key={line} data-testid="import-row" className={cn(skip && "text-muted-foreground")}>
                <TableCell className="px-3 text-xs text-muted-foreground tabular-nums">{line}</TableCell>
                <TableCell className="max-w-64 px-3 text-sm whitespace-normal">{row?.itemName ?? skip?.itemName ?? ""}</TableCell>
                <TableCell className="max-w-72 px-3 whitespace-normal">
                  {row ? (
                    <div className="flex flex-col">
                      <span className="font-medium">{row.name["zh-TW"] ?? row.name.de ?? row.name.en ?? row.name["zh-CN"]}</span>
                      {row.name["zh-TW"] && (row.name.de ?? row.name.en) ? (
                        <span className="text-xs text-muted-foreground">{row.name.de ?? row.name.en}</span>
                      ) : null}
                    </div>
                  ) : (
                    (skip?.name ?? "")
                  )}
                </TableCell>
                <TableCell className="px-3 text-sm whitespace-normal">
                  {row ? (
                    <span className="flex flex-wrap items-center gap-1.5">
                      {row.category["zh-TW"] ?? <span className="text-xs text-muted-foreground">{tx.noCategory}</span>}
                      {row.newCategory ? (
                        <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
                          {tx.newCategory}
                        </Badge>
                      ) : null}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="px-3 text-sm">{row?.volume ?? ""}</TableCell>
                <TableCell className="px-3">{row ? <Languages row={row} /> : null}</TableCell>
                <TableCell className="px-3 whitespace-normal">
                  {row ? (
                    <Badge variant={row.existingId ? "secondary" : "default"}>{row.existingId ? tx.actions.update : tx.actions.create}</Badge>
                  ) : skip ? (
                    <span className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline">{tx.actions.skip}</Badge>
                      <span className="text-xs">{tx.skipReasons[skip.reason]}</span>
                    </span>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
