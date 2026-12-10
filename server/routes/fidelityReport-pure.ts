/**
 * Task #179 — Conversion Fidelity Report (pure aggregation).
 *
 * Rolls the conversion engine's ALREADY-PERSISTED fidelity intelligence into
 * three honest buckets a stakeholder can read and believe:
 *
 *   - FAITHFUL     — auto-converted cleanly; trust it.
 *   - NEEDS-REVIEW — best-effort output; a human must verify before shipping.
 *   - REFUSED      — the engine deliberately would NOT guess (it emitted a
 *                    non-runnable ERROR("MANUAL_REWRITE_REQUIRED …") stub);
 *                    hand-port required. This is the honesty-policy centrepiece.
 *
 * Sourcing rules (never fabricated):
 *   - Expression buckets REUSE `buildTranslationReport(job)` — the same live
 *     re-translation the `/api/jobs/:id/translation-report` endpoint already
 *     serves — because persisted `expressionConversions[].status` /
 *     `expressionFidelity` cannot separate REFUSED from NEEDS-REVIEW. The
 *     translator is deterministic over the persisted original expressions, so
 *     this is real data, not fabrication. (Reconciliation note: this reflects
 *     the CURRENT translator, so it can differ from the persisted
 *     `expressionFidelity` tiles after a translator upgrade — surfaced via the
 *     `translatorNote` footnote.)
 *   - Visuals / visual-measures / data-sources / RLS come straight from the
 *     persisted `ConversionReport`.
 *
 * Bucket discipline (verified against expressionTranslator.ts + triage):
 *   - Expressions are disjoint+exhaustive: mustRewrite ⇒ confidence low, and
 *     any warning demotes high→medium, so faithful==high, refused==mustRewrite,
 *     needsReview==(medium|low)∧!mustRewrite.
 *   - `fallbackMeasureCount` is its OWN category (visual-driven measures that
 *     return BLANK()). A visual can map cleanly ("translated") yet be backed by
 *     an untranslated fallback measure — so these are NEVER folded into the
 *     visual counts (that would hide a broken measure behind a clean layout).
 *   - `errorsCount` is a job-level FAILURE signal — surfaced as a separate
 *     banner, never blended into the three buckets or the coverage %.
 *
 * Heterogeneous units (expressions / visuals / tables / RLS roles) are shown
 * per-category; the rolled-up headline is deliberately labelled "items" and the
 * coverage % always uses the FULL denominator (faithful / total) so it cannot
 * be gamed by excluding the refused work.
 *
 * MUST stay free of Express / storage / anything that transitively imports
 * `server/index.ts` (same rule as translationReport-pure) so unit tests do not
 * boot the server.
 */
import type { ConversionReport } from "@shared/schema";
import {
  buildTranslationReport,
  type TranslationReportRow,
} from "./translationReport-pure";
import { csvField } from "@shared/csv";

export type FidelityBucket = "faithful" | "needs_review" | "refused";

export interface FidelityCategoryCounts {
  faithful: number;
  needsReview: number;
  refused: number;
  total: number;
}

/** One drill-down expression: Qlik source + generated DAX/stub + why. */
export interface FidelityExpressionItem {
  original: string;
  translated: string;
  bucket: FidelityBucket;
  confidence: "high" | "medium" | "low";
  reasons: string[];
  storedNotes?: string;
}

export interface FidelityDataSourceItem {
  name: string;
  bucket: FidelityBucket;
  fidelity: string;
  reason?: string;
}

export interface FidelityVisualItem {
  title: string;
  sheetName: string;
  qlikChartType: string;
  powerbiVisualType: string;
  bucket: FidelityBucket;
  reason?: string;
}

export interface FidelityReport {
  jobId: string;
  jobName: string;
  status: string;
  generatedAt: string;
  /** Honesty footnote: expression fidelity is computed with the live translator. */
  translatorNote: string;
  categories: {
    expressions: FidelityCategoryCounts;
    visuals: FidelityCategoryCounts;
    visualMeasures: FidelityCategoryCounts;
    dataSources: FidelityCategoryCounts;
    rls: FidelityCategoryCounts;
  };
  /** Rolled-up "items" headline (Σ of all category buckets). */
  overall: {
    faithful: number;
    needsReview: number;
    refused: number;
    total: number;
    /** faithful/total, floored; null when there are no translatable items. */
    coveragePercent: number | null;
  };
  /** Job-level conversion failures — a banner, NOT part of the buckets. */
  errors: number;
  /** Drill-down: expressions the engine refused to guess (hand-port required). */
  refusedExpressions: FidelityExpressionItem[];
  /** Drill-down: expressions with best-effort DAX that a human must verify. */
  reviewExpressions: FidelityExpressionItem[];
  /** Non-faithful data-model tables (placeholder / manual). */
  dataSourceItems: FidelityDataSourceItem[];
  /** Placeholder visuals (fell back to a generic Power BI visual). */
  visualItems: FidelityVisualItem[];
}

const EMPTY_CATEGORY: FidelityCategoryCounts = {
  faithful: 0,
  needsReview: 0,
  refused: 0,
  total: 0,
};

function coverage(
  faithful: number,
  total: number,
  hasNonFaithful: boolean,
): number | null {
  if (total <= 0) return null;
  const pct = Math.floor((faithful / total) * 100);
  // Honesty guard: never render a bare "100%" while any work is outstanding.
  if (hasNonFaithful && pct >= 100) return 99;
  return pct;
}

function expressionBucket(r: TranslationReportRow): FidelityBucket {
  if (r.mustRewrite) return "refused";
  return r.confidence === "high" ? "faithful" : "needs_review";
}

function toExpressionItem(r: TranslationReportRow): FidelityExpressionItem {
  return {
    original: r.original,
    translated: r.translated,
    bucket: expressionBucket(r),
    confidence: r.confidence,
    reasons: r.mustRewrite ? r.mustRewriteReasons : r.warnings,
    storedNotes: r.storedNotes ?? undefined,
  };
}

/** Build the per-dashboard fidelity report from real persisted data. */
export function buildFidelityReport(job: {
  id: string;
  name: string;
  status: string;
  conversionReport: unknown;
}): FidelityReport {
  const report = (job.conversionReport ?? null) as ConversionReport | null;

  // ── Expressions (live re-translation, same source as translation-report) ──
  const tr = buildTranslationReport(job);
  const refusedExpressions = tr.rows.filter((r) => r.mustRewrite).map(toExpressionItem);
  const reviewExpressions = tr.rows
    .filter((r) => !r.mustRewrite && r.confidence !== "high")
    .map(toExpressionItem);
  const exprFaithful = tr.totals.expressions - refusedExpressions.length - reviewExpressions.length;
  const expressions: FidelityCategoryCounts = {
    faithful: exprFaithful,
    needsReview: reviewExpressions.length,
    refused: refusedExpressions.length,
    total: tr.totals.expressions,
  };

  // ── Visuals ── translated = faithful, placeholder = needs-review. ──
  const vs = report?.visualSummary;
  const vTranslated = vs?.counts?.translated ?? 0;
  const vPlaceholder = vs?.counts?.placeholder ?? 0;
  const visuals: FidelityCategoryCounts = {
    faithful: vTranslated,
    needsReview: vPlaceholder,
    refused: 0,
    total: vTranslated + vPlaceholder,
  };
  const visualItems: FidelityVisualItem[] = (vs?.outcomes ?? [])
    .filter((o) => o.status === "placeholder")
    .map((o) => ({
      title: o.title,
      sheetName: o.sheetName,
      qlikChartType: o.qlikChartType,
      powerbiVisualType: o.powerbiVisualType,
      bucket: "needs_review",
      reason: o.reason,
    }));

  // ── Visual-driven measures (BLANK() fallbacks) — their OWN category. ──
  const fallbackMeasures = vs?.fallbackMeasureCount ?? 0;
  const visualMeasures: FidelityCategoryCounts = {
    faithful: 0,
    needsReview: fallbackMeasures,
    refused: 0,
    total: fallbackMeasures,
  };

  // ── Data model tables (Power Query M emission fidelity). ──
  const m = report?.mFidelity;
  let dataSources: FidelityCategoryCounts = { ...EMPTY_CATEGORY };
  let dataSourceItems: FidelityDataSourceItem[] = [];
  if (m?.tables && m.tables.length > 0) {
    let real = 0;
    let placeholder = 0;
    let manual = 0;
    for (const t of m.tables) {
      if (t.fidelity === "real") real += 1;
      else if (t.fidelity === "manual_review") manual += 1;
      else placeholder += 1;
    }
    dataSources = {
      faithful: real,
      needsReview: placeholder,
      refused: manual,
      total: m.tables.length,
    };
    dataSourceItems = m.tables
      .filter((t) => t.fidelity !== "real")
      .map((t) => ({
        name: t.tableName,
        bucket: t.fidelity === "manual_review" ? "refused" : "needs_review",
        fidelity: t.fidelity,
        reason: t.reason,
      }));
  } else if (m?.counts) {
    // Older reports: only the aggregate table tally is available.
    dataSources = {
      faithful: m.counts.real ?? 0,
      needsReview: m.counts.placeholder ?? 0,
      refused: 0,
      total: (m.counts.real ?? 0) + (m.counts.placeholder ?? 0),
    };
  }

  // ── Section Access → RLS. converted=faithful; manual/incompatible=refused. ──
  const sa = report?.sectionAccessTranslation;
  const rls: FidelityCategoryCounts = sa
    ? {
        faithful: sa.counts.converted,
        needsReview: sa.counts.needsReview,
        refused: sa.counts.manualRequired + sa.counts.incompatible,
        total: sa.counts.total,
      }
    : { ...EMPTY_CATEGORY };

  const categories = { expressions, visuals, visualMeasures, dataSources, rls };
  const faithful =
    expressions.faithful + visuals.faithful + visualMeasures.faithful + dataSources.faithful + rls.faithful;
  const needsReview =
    expressions.needsReview + visuals.needsReview + visualMeasures.needsReview + dataSources.needsReview + rls.needsReview;
  const refused =
    expressions.refused + visuals.refused + visualMeasures.refused + dataSources.refused + rls.refused;
  const total = faithful + needsReview + refused;

  return {
    jobId: job.id,
    jobName: job.name,
    status: job.status,
    generatedAt: new Date().toISOString(),
    translatorNote:
      "Expression fidelity is computed with the current DAX translator over the stored Qlik source, so it may differ from tiles generated by an earlier translator version.",
    categories,
    overall: {
      faithful,
      needsReview,
      refused,
      total,
      coveragePercent: coverage(faithful, total, needsReview + refused > 0),
    },
    errors: report?.summary?.errorsCount ?? 0,
    refusedExpressions,
    reviewExpressions,
    dataSourceItems,
    visualItems,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Estate roll-up
// ─────────────────────────────────────────────────────────────────────────────

export interface EstateDashboardRow {
  jobId: string;
  jobName: string;
  faithful: number;
  needsReview: number;
  refused: number;
  total: number;
  coveragePercent: number | null;
  errors: number;
}

export interface EstateFidelityReport {
  generatedAt: string;
  /** Count of completed dashboards folded into this roll-up. */
  dashboards: number;
  overall: {
    faithful: number;
    needsReview: number;
    refused: number;
    total: number;
    coveragePercent: number | null;
  };
  categories: {
    expressions: FidelityCategoryCounts;
    visuals: FidelityCategoryCounts;
    visualMeasures: FidelityCategoryCounts;
    dataSources: FidelityCategoryCounts;
    rls: FidelityCategoryCounts;
  };
  /** Per-dashboard breakdown, sorted so the heaviest manual effort surfaces first. */
  perDashboard: EstateDashboardRow[];
  /** Where the refusals concentrate across the estate (raw reason tokens). */
  topRefusalReasons: Array<{ reason: string; count: number }>;
  /** Total job-level conversion errors across the estate. */
  errors: number;
}

function addInto(acc: FidelityCategoryCounts, c: FidelityCategoryCounts): void {
  acc.faithful += c.faithful;
  acc.needsReview += c.needsReview;
  acc.refused += c.refused;
  acc.total += c.total;
}

/**
 * Roll a batch of jobs into an estate-level fidelity report. Only COMPLETED
 * jobs are folded in — an in-flight/failed job has no faithful output to
 * credit. (Scale note: like triage-summary this re-translates every expression
 * per request; acceptable at current throughput.)
 */
export function summarizeEstate(
  jobs: Array<{ id: string; name: string; status: string; conversionReport: unknown }>,
): EstateFidelityReport {
  const categories = {
    expressions: { ...EMPTY_CATEGORY },
    visuals: { ...EMPTY_CATEGORY },
    visualMeasures: { ...EMPTY_CATEGORY },
    dataSources: { ...EMPTY_CATEGORY },
    rls: { ...EMPTY_CATEGORY },
  };
  const perDashboard: EstateDashboardRow[] = [];
  const refusalReasons = new Map<string, number>();
  let errors = 0;
  let dashboards = 0;

  for (const job of jobs) {
    if (job.status !== "completed") continue;
    dashboards += 1;
    const r = buildFidelityReport(job);
    addInto(categories.expressions, r.categories.expressions);
    addInto(categories.visuals, r.categories.visuals);
    addInto(categories.visualMeasures, r.categories.visualMeasures);
    addInto(categories.dataSources, r.categories.dataSources);
    addInto(categories.rls, r.categories.rls);
    errors += r.errors;
    perDashboard.push({
      jobId: r.jobId,
      jobName: r.jobName,
      faithful: r.overall.faithful,
      needsReview: r.overall.needsReview,
      refused: r.overall.refused,
      total: r.overall.total,
      coveragePercent: r.overall.coveragePercent,
      errors: r.errors,
    });
    for (const item of r.refusedExpressions) {
      const reasons = item.reasons.length > 0 ? item.reasons : ["unspecified"];
      for (const reason of reasons) {
        refusalReasons.set(reason, (refusalReasons.get(reason) ?? 0) + 1);
      }
    }
  }

  const faithful =
    categories.expressions.faithful + categories.visuals.faithful + categories.visualMeasures.faithful + categories.dataSources.faithful + categories.rls.faithful;
  const needsReview =
    categories.expressions.needsReview + categories.visuals.needsReview + categories.visualMeasures.needsReview + categories.dataSources.needsReview + categories.rls.needsReview;
  const refused =
    categories.expressions.refused + categories.visuals.refused + categories.visualMeasures.refused + categories.dataSources.refused + categories.rls.refused;
  const total = faithful + needsReview + refused;

  // Heaviest manual effort first (refused weighted above review), then by name.
  perDashboard.sort((a, b) => {
    const aEffort = a.refused * 2 + a.needsReview;
    const bEffort = b.refused * 2 + b.needsReview;
    if (bEffort !== aEffort) return bEffort - aEffort;
    return a.jobName.localeCompare(b.jobName);
  });

  const topRefusalReasons = Array.from(refusalReasons.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));

  return {
    generatedAt: new Date().toISOString(),
    dashboards,
    overall: {
      faithful,
      needsReview,
      refused,
      total,
      coveragePercent: coverage(faithful, total, needsReview + refused > 0),
    },
    categories,
    perDashboard,
    topRefusalReasons,
    errors,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// CSV serializers (RFC 4180)
// ─────────────────────────────────────────────────────────────────────────────

/** Flat itemized per-job fidelity CSV: one row per non-faithful item. */
export function fidelityReportToCsv(r: FidelityReport): string {
  const header = ["category", "bucket", "item", "generated", "reason"];
  const lines = [header.join(",")];
  const push = (category: string, bucket: string, item: string, generated: string, reason: string) => {
    lines.push([csvField(category), csvField(bucket), csvField(item), csvField(generated), csvField(reason)].join(","));
  };
  for (const e of r.refusedExpressions) {
    push("expression", e.bucket, e.original, e.translated, e.reasons.join(" | "));
  }
  for (const e of r.reviewExpressions) {
    push("expression", e.bucket, e.original, e.translated, e.reasons.join(" | "));
  }
  for (const v of r.visualItems) {
    push("visual", v.bucket, `${v.sheetName} › ${v.title}`, v.powerbiVisualType, v.reason ?? "");
  }
  for (const d of r.dataSourceItems) {
    push("data_source", d.bucket, d.name, d.fidelity, d.reason ?? "");
  }
  return lines.join("\r\n") + "\r\n";
}

/** Per-dashboard estate CSV. */
export function estateFidelityToCsv(r: EstateFidelityReport): string {
  const header = ["dashboard", "faithful", "needs_review", "refused", "items", "coverage_percent", "errors"];
  const lines = [header.join(",")];
  for (const d of r.perDashboard) {
    lines.push(
      [
        csvField(d.jobName),
        d.faithful,
        d.needsReview,
        d.refused,
        d.total,
        d.coveragePercent === null ? "" : d.coveragePercent,
        d.errors,
      ].join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}
