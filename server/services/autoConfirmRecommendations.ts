/**
 * Task #143 — Auto-confirm engine recommendations.
 *
 * When `AUTO_CONFIRM_RECOMMENDATIONS=true` (case-insensitive: `true|1|yes|on`),
 * the worker stamps the engine's storage-mode + incremental-refresh
 * recommendations directly onto `ConversionReport.storageModeDecisions` /
 * `incrementalRefreshDecisions` BEFORE the PBIX round-trip gate runs.
 *
 * This makes batch processing actually batch — the analyst-confirm UI
 * (`PUT /api/jobs/:id/storage-mode-decisions`, `PUT /api/jobs/:id/
 * incremental-refresh-decisions`) is no longer a per-job wall.
 *
 * Safety rules (defense-in-depth — the route layer enforces the same
 * rules independently):
 *
 *  1. NEVER override an existing decisions map entry. If the analyst
 *     already submitted decisions through the UI before the worker
 *     re-ran (e.g. a retry), the analyst wins.
 *  2. Skip storage-mode recommendations of `direct_query` / `dual`
 *     when the recommender flagged `source_not_foldable` — emitting
 *     either against a non-foldable source produces an unloadable
 *     PBIX, which is exactly what the route layer refuses.
 *  3. Skip incremental-refresh candidates with no detected date
 *     column. The Power Query wrapper requires a `kind:"datetime"`
 *     column to anchor `RangeStart/RangeEnd` against.
 *
 * The result counters feed an audit row (`auto_confirm_recommendations`
 * tag in `data_sources_discovered`) so analysts retain a full forensic
 * trail of what the engine confirmed on their behalf. Default OFF — flip
 * to ON in production via env to opt into "as automated as possible".
 */

import { loadIncrementalRefreshDefaults } from "./incrementalRefreshSettings";

export function isAutoConfirmEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = (env.AUTO_CONFIRM_RECOMMENDATIONS ?? "").trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes" || v === "on";
}

export interface AutoConfirmableReport {
  storageModeRecommendations?: Array<{
    tableName: string;
    recommendedMode: "import" | "direct_query" | "dual";
    reasonCode?: string;
  }>;
  storageModeDecisions?: Record<string, { mode: "import" | "direct_query" | "dual" }>;
  modelExtensions?: {
    incrementalRefresh?: Array<{
      tableName: string;
      dateColumn: string;
      recommendedWindow?: { historyYears: number; incrementalDays: number };
    }>;
  };
  incrementalRefreshDecisions?: Record<
    string,
    {
      confirmed: boolean;
      dateColumn: string;
      historyYears: number;
      incrementalDays: number;
    }
  >;
}

export interface AutoConfirmResult {
  enabled: boolean;
  storageModeAutoConfirmed: number;
  incrementalRefreshAutoConfirmed: number;
  skippedNonFoldable: number;
  skippedNoDateColumn: number;
  skippedExistingDecision: number;
}

const NO_OP: AutoConfirmResult = {
  enabled: false,
  storageModeAutoConfirmed: 0,
  incrementalRefreshAutoConfirmed: 0,
  skippedNonFoldable: 0,
  skippedNoDateColumn: 0,
  skippedExistingDecision: 0,
};

export async function applyAutoConfirmIfEnabled(
  report: AutoConfirmableReport,
  env: NodeJS.ProcessEnv = process.env,
): Promise<AutoConfirmResult> {
  if (!isAutoConfirmEnabled(env)) return { ...NO_OP };

  const result: AutoConfirmResult = { ...NO_OP, enabled: true };

  // ── Storage mode ────────────────────────────────────────────────────
  const smRecs = report.storageModeRecommendations;
  if (smRecs && smRecs.length > 0) {
    const decisions: Record<string, { mode: "import" | "direct_query" | "dual" }> =
      report.storageModeDecisions ?? {};
    for (const rec of smRecs) {
      if (decisions[rec.tableName]) {
        result.skippedExistingDecision++;
        continue;
      }
      if (
        rec.recommendedMode !== "import" &&
        rec.reasonCode === "source_not_foldable"
      ) {
        result.skippedNonFoldable++;
        continue;
      }
      decisions[rec.tableName] = { mode: rec.recommendedMode };
      result.storageModeAutoConfirmed++;
    }
    if (Object.keys(decisions).length > 0) {
      report.storageModeDecisions = decisions;
    }
  }

  // ── Incremental refresh ─────────────────────────────────────────────
  const irCandidates = report.modelExtensions?.incrementalRefresh;
  if (irCandidates && irCandidates.length > 0) {
    let defaults = { historyYears: 5, incrementalDays: 30 };
    try {
      const stored = await loadIncrementalRefreshDefaults();
      defaults = stored.policy;
    } catch {
      // Fall through to built-in 5y/30d default.
    }
    const decisions: Record<
      string,
      {
        confirmed: boolean;
        dateColumn: string;
        historyYears: number;
        incrementalDays: number;
      }
    > = report.incrementalRefreshDecisions ?? {};
    for (const cand of irCandidates) {
      if (decisions[cand.tableName]) {
        result.skippedExistingDecision++;
        continue;
      }
      const dateColumn = (cand.dateColumn ?? "").trim();
      if (!dateColumn) {
        result.skippedNoDateColumn++;
        continue;
      }
      const win = cand.recommendedWindow ?? defaults;
      decisions[cand.tableName] = {
        confirmed: true,
        dateColumn,
        historyYears: win.historyYears,
        incrementalDays: win.incrementalDays,
      };
      result.incrementalRefreshAutoConfirmed++;
    }
    if (Object.keys(decisions).length > 0) {
      report.incrementalRefreshDecisions = decisions;
    }
  }

  return result;
}
