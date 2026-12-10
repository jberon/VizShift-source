/**
 * Zero-touch conversion triage.
 *
 * Derives, read-only, whether a *completed* conversion job is safe to ship
 * with no human intervention ("auto_ready") or still has artifacts a person
 * must resolve ("needs_review"). It reads ONLY the signals the worker already
 * stamps onto `conversionReport` — no new DB columns, no re-running the
 * engine — so it is a pure, deterministic function of persisted job state.
 *
 * Design intent (toward "upload a Qlik file and get a PBIX, hands-off"):
 * triage is deliberately CONSERVATIVE. A job is auto_ready only when every
 * automation surface came back clean — any flagged expression, placeholder
 * visual, manually-completed data source, or hard error demotes it to
 * needs_review. False "auto_ready" is the expensive mistake (a broken PBIX
 * ships unreviewed); false "needs_review" only costs a glance.
 */
import type {
  ConversionReport,
  TriageResult,
  TriageSignals,
  TriageSummary,
} from "@shared/schema";

export type { TriageVerdict, TriageSignals, TriageResult, TriageSummary } from "@shared/schema";

/** Minimal job shape triage needs — keeps the function decoupled + testable. */
export interface TriageableJob {
  status: string;
  conversionReport: ConversionReport | null;
}

function countManualDataSources(report: ConversionReport): number {
  const m = report.mFidelity;
  if (!m) return 0;
  const flagged = m.dataSources?.filter((d) => d.requiresManualCompletion === true).length ?? 0;
  // Fall back to the table-level placeholder tally if the per-source flag
  // was not populated (older reports), so we never under-count.
  const tableManual = Math.max(
    m.counts?.placeholder ?? 0,
    m.counts?.manualReview ?? 0,
    m.tables?.filter((t) => t.fidelity === "manual_review").length ?? 0,
  );
  const parserReview =
    m.requiresManualReview === true ||
    m.truncated === true ||
    (m.parserDiagnostics?.length ?? 0) > 0;
  return Math.max(flagged, tableManual, parserReview ? 1 : 0);
}

/**
 * Classify a single job. Only `completed` jobs can be auto_ready; anything
 * still in flight (or failed) is `not_ready`.
 */
export function triageJob(job: TriageableJob): TriageResult {
  const signals: TriageSignals = {
    expressionsFlagged: 0,
    visualsPlaceholder: 0,
    visualsFallbackMeasures: 0,
    dataSourcesManual: 0,
    sourceTypesUnknown: 0,
    errors: 0,
  };

  if (job.status !== "completed") {
    return {
      verdict: "not_ready",
      reasons: [job.status === "failed" ? "Conversion failed" : "Conversion not completed yet"],
      signals,
    };
  }

  const report = job.conversionReport;
  if (!report) {
    // Completed but no report to stand on — never claim auto_ready blind.
    return {
      verdict: "needs_review",
      reasons: ["Conversion report unavailable — manual verification required"],
      signals,
    };
  }

  signals.expressionsFlagged = report.expressionFidelity?.flagged ?? 0;
  signals.visualsPlaceholder = report.visualSummary?.counts?.placeholder ?? 0;
  signals.visualsFallbackMeasures = report.visualSummary?.fallbackMeasureCount ?? 0;
  signals.dataSourcesManual = countManualDataSources(report);
  signals.sourceTypesUnknown = report.sourceTypeDiagnostics
    ? report.sourceTypeDiagnostics.unknownCount
    : report.dataTypeMapping?.filter(
        (mapping) => mapping.sourceTypeMapping?.status === "unknown",
      ).length ?? 0;
  signals.errors = report.summary?.errorsCount ?? 0;

  const reasons: string[] = [];
  if (signals.expressionsFlagged > 0) {
    reasons.push(
      `${signals.expressionsFlagged} expression${signals.expressionsFlagged === 1 ? "" : "s"} need manual rewrite`,
    );
  }
  if (signals.visualsPlaceholder > 0) {
    reasons.push(
      `${signals.visualsPlaceholder} visual${signals.visualsPlaceholder === 1 ? "" : "s"} fell back to placeholders`,
    );
  }
  if (signals.visualsFallbackMeasures > 0) {
    reasons.push(
      `${signals.visualsFallbackMeasures} visual measure${signals.visualsFallbackMeasures === 1 ? "" : "s"} are untranslated placeholders (return BLANK()) and need manual DAX`,
    );
  }
  if (signals.dataSourcesManual > 0) {
    reasons.push(
      `${signals.dataSourcesManual} data source${signals.dataSourcesManual === 1 ? "" : "s"} need manual completion`,
    );
  }
  if (
    report.mFidelity?.requiresManualReview === true ||
    report.mFidelity?.truncated === true ||
    (report.mFidelity?.parserDiagnostics?.length ?? 0) > 0
  ) {
    reasons.push("Load-script parser findings require manual review before this conversion is considered ready");
  }
  if (
    (report.relationships?.counts?.requiresManualReview ?? 0) > 0 ||
    report.relationships?.truncated === true ||
    (report.relationships?.diagnostics?.length ?? 0) > 0
  ) {
    reasons.push("Relationship inference findings require manual review before this conversion is considered ready");
  }
  if (signals.sourceTypesUnknown > 0) {
    reasons.push(
      `${signals.sourceTypesUnknown} source field type${signals.sourceTypesUnknown === 1 ? "" : "s"} could not be identified and ${signals.sourceTypesUnknown === 1 ? "was" : "were"} emitted as Text for safety`,
    );
  }
  if (signals.errors > 0) {
    reasons.push(`${signals.errors} conversion error${signals.errors === 1 ? "" : "s"}`);
  }

  return {
    verdict: reasons.length === 0 ? "auto_ready" : "needs_review",
    reasons,
    signals,
  };
}

/** Roll a batch of jobs into a fleet-level triage summary. */
export function summarizeTriage(jobs: TriageableJob[]): TriageSummary {
  let completed = 0;
  let autoReady = 0;
  let needsReview = 0;
  let notReady = 0;

  for (const job of jobs) {
    const { verdict } = triageJob(job);
    if (job.status === "completed") completed += 1;
    if (verdict === "auto_ready") autoReady += 1;
    else if (verdict === "needs_review") needsReview += 1;
    else notReady += 1;
  }

  return {
    total: jobs.length,
    completed,
    autoReady,
    needsReview,
    notReady,
    autoReadyPercent: completed > 0 ? Math.round((autoReady / completed) * 100) : 0,
  };
}
