/**
 * Sprint #11/#12 — Pure helpers for the translation-report endpoint.
 *
 * Extracted from `translationReport.ts` so unit tests can import these
 * functions WITHOUT pulling in `asyncHandler` (and through it the entire
 * server bootstrap chain via `server/index.ts`). The route file in
 * `translationReport.ts` re-exports / consumes these helpers.
 *
 * Anything in this file MUST stay free of:
 *   - Express types or values
 *   - the `storage` layer
 *   - any module that imports `server/index.ts` (directly or transitively)
 *
 * Keeping this discipline means `npx vitest run server/routes/translationReport.test.ts`
 * does not boot the server inside the test sandbox.
 */
import { translateQlikToDAX } from "../expressionTranslator";
import type { ConversionReport } from "@shared/schema";
import { csvField } from "@shared/csv";

export interface TranslationReportRow {
  index: number;
  original: string;
  translated: string;
  type: "measure" | "calculated_column" | "variable";
  confidence: "high" | "medium" | "low";
  warnings: string[];
  storedStatus: "success" | "warning" | "manual_review" | null;
  storedNotes: string | null;
  // Task #125: when true, `translated` is a non-runnable
  // ERROR("MANUAL_REWRITE_REQUIRED ...") placeholder. The row is also
  // surfaced separately in `mustRewriteRows` for analyst-facing
  // reports / the Migration Command Center "Must Rewrite" tile.
  mustRewrite: boolean;
  mustRewriteReasons: string[];
}

export interface TranslationReportResponse {
  jobId: string;
  jobName: string;
  generatedAt: string;
  totals: {
    expressions: number;
    high: number;
    medium: number;
    low: number;
    withWarnings: number;
    // Task #125: count of expressions that must be hand-ported. Disjoint
    // from `low` only conceptually — every mustRewrite row is also a
    // `low`-confidence row, but it cannot be cleared by the
    // bulk-approve "Should review" workflow.
    mustRewrite: number;
  };
  rows: TranslationReportRow[];
  // Task #125: expressions whose automatic translation was suppressed.
  // Pulled out as a top-level array so JSON consumers (CI gates,
  // dashboards, e-mail summaries) can render them as a separate
  // section without re-filtering `rows`.
  mustRewriteRows: TranslationReportRow[];
}

export function buildTranslationReport(
  job: { id: string; name: string; conversionReport: unknown },
): TranslationReportResponse {
  const report = (job.conversionReport ?? null) as ConversionReport | null;
  const stored = report?.expressionConversions ?? [];

  const rows: TranslationReportRow[] = stored.map((s, i) => {
    const t = translateQlikToDAX(s.original);
    return {
      index: i,
      original: s.original,
      translated: t.translated,
      type: t.type,
      confidence: t.confidence,
      warnings: t.warnings,
      storedStatus: s.status ?? null,
      storedNotes: s.notes ?? null,
      mustRewrite: Boolean(t.mustRewrite),
      mustRewriteReasons: t.mustRewriteReasons ?? [],
    };
  });

  const mustRewriteRows = rows.filter((r) => r.mustRewrite);
  const totals = {
    expressions: rows.length,
    high: rows.filter((r) => r.confidence === "high").length,
    medium: rows.filter((r) => r.confidence === "medium").length,
    low: rows.filter((r) => r.confidence === "low").length,
    withWarnings: rows.filter((r) => r.warnings.length > 0).length,
    mustRewrite: mustRewriteRows.length,
  };

  return {
    jobId: job.id,
    jobName: job.name,
    generatedAt: new Date().toISOString(),
    totals,
    rows,
    mustRewriteRows,
  };
}

export function reportToCsv(r: TranslationReportResponse): string {
  // Task #125: emit `must_rewrite` + `must_rewrite_reasons` columns so
  // spreadsheet reviewers can sort/filter the manual-rewrite queue
  // without having to re-derive it from the warnings column.
  const header = [
    "index",
    "type",
    "confidence",
    "stored_status",
    "must_rewrite",
    "must_rewrite_reasons",
    "warnings_count",
    "original",
    "translated",
    "warnings",
    "stored_notes",
  ];
  const lines = [header.join(",")];
  for (const row of r.rows) {
    lines.push(
      [
        row.index,
        row.type,
        row.confidence,
        row.storedStatus ?? "",
        row.mustRewrite ? "true" : "false",
        csvField(row.mustRewriteReasons.join(" | ")),
        row.warnings.length,
        csvField(row.original),
        csvField(row.translated),
        csvField(row.warnings.join(" | ")),
        csvField(row.storedNotes ?? ""),
      ].join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}
