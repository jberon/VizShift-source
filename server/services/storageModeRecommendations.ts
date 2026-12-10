/**
 * Task #133 — DirectQuery + Composite mode recommendations.
 *
 * Walks the parsed `ParsedLoadStatement[]` produced by the load-script
 * parser and, for each table, recommends one of:
 *
 *   - `import`       — copy the data into Power BI memory (the historical
 *                      VizShift default; what every conversion got prior
 *                      to Task #133).
 *   - `direct_query` — push every query straight to the source database.
 *                      Suitable for SQL Server / Oracle facts whose row
 *                      count exceeds the import-mode SLA, or whose
 *                      freshness requirement (near-real-time) makes the
 *                      hourly-refresh import model untenable.
 *   - `dual`         — Composite storage. The table is BOTH `import` and
 *                      `directQuery`-eligible; Power BI picks per-query
 *                      based on the visual's aggregation level. Used for
 *                      tables where aggregations land in Import (fast)
 *                      but detail drill-through stays in DirectQuery
 *                      (fresh).
 *
 * Recommendation policy is intentionally conservative — it errs toward
 * `import` for ambiguous cases and only flips to `direct_query` /
 * `dual` when the source is a foldable RDBMS AND row count exceeds the
 * documented thresholds (defaults below). The analyst always confirms
 * via the conversion-report UI before the mode is stamped onto the
 * emitted PBIX (gated identically to the Task #132 incremental-refresh
 * decisions flow).
 *
 * Out of scope (tracked separately): aggregation-table generation for
 * Composite, DirectQuery for non-RDBMS sources (Parquet, ODBC).
 */

import type { ParsedLoadStatement } from "./loadStatementParser";

/** Sources Power BI can fold to (DQ-eligible). */
export const DQ_ELIGIBLE_SOURCE_KINDS = new Set([
  "sql_server",
  "oracle",
]);

/**
 * Default row-count thresholds. Tunable per-call via `options.thresholds`
 * for tests / per-org defaults. Aligned with Microsoft's published
 * "DirectQuery vs Import" guidance.
 */
export const DEFAULT_THRESHOLDS = {
  /** Below this, recommend pure `import`. */
  importCeiling: 1_000_000,
  /** Between importCeiling and dqFloor → `dual` (Composite). */
  dqFloor: 10_000_000,
} as const;

export type StorageMode = "import" | "direct_query" | "dual";

export interface StorageModeRecommendation {
  tableName: string;
  /** Recommended mode (analyst can override). */
  recommendedMode: StorageMode;
  /** Source kind from the load-script parser. */
  sourceKind: string;
  /** Row count from the QVD header / probe (null when unknown). */
  recordCount: number | null;
  /** Per-table machine-readable rationale code (`reason:KEY`). */
  reasonCode: string;
  /** Human-friendly rationale shown in the UI. */
  rationale: string;
  /**
   * Folding warnings — non-foldable transformations the analyst must
   * resolve BEFORE shipping the PBIX in DirectQuery / Composite mode.
   * Empty when the table folds cleanly (or when the recommendation is
   * pure `import` and folding is moot).
   */
  foldingWarnings: string[];
}

export interface RecommendOptions {
  /**
   * Per-table record counts (from the QVD header or upstream probe).
   * Missing entries are treated as null = unknown. The recommender
   * cannot upgrade a table to `direct_query` / `dual` without a row
   * count — unknowns default to `import` with a `reason:no_row_count`
   * code so the UI can surface the gap.
   */
  recordCounts?: Record<string, number | null>;
  thresholds?: { importCeiling: number; dqFloor: number };
}

/**
 * Detect transformations in a parsed LOAD that won't fold to the
 * source (so they MUST run in Power BI memory — incompatible with pure
 * DirectQuery). Returns a list of human-friendly warning strings.
 *
 * Conservative on purpose: we list the shape, not the specific Power
 * Query step, because the emitter chooses the M body downstream and a
 * Qlik LOAD doesn't 1:1 to a Power Query step. The analyst sees these
 * before confirming and is expected to either (a) push the
 * transformation upstream into a database view, or (b) drop the
 * recommendation back to `import`.
 */
export function detectFoldingWarnings(stmt: ParsedLoadStatement): string[] {
  const warnings: string[] = [];
  if (!stmt.isParseable) {
    warnings.push(
      `Load shape (${stmt.parseFailReason ?? "unparseable"}) cannot fold — ` +
        `move this logic into a database view or keep the table in Import mode.`,
    );
    return warnings;
  }
  // Computed projections (`EXPR AS field`) — Qlik computes per-row at
  // load time; Power Query has to emit a Table.AddColumn which is only
  // foldable for the simplest cases.
  const computed = stmt.fields.filter((f) => f.isComputed);
  if (computed.length > 0) {
    warnings.push(
      `${computed.length} computed projection${computed.length === 1 ? "" : "s"} ` +
        `(${computed.slice(0, 3).map((f) => f.alias).join(", ")}` +
        `${computed.length > 3 ? ", …" : ""}) may not fold — verify by checking ` +
        `"View Native Query" in Power Query Editor after publishing.`,
    );
  }
  // WHERE clauses with Qlik-specific functions (Peek, Previous, RangeSum,
  // Aggr, etc.) won't translate to a folded SQL predicate. Surface as a
  // warning — the safe SQL→M predicate translation is out of scope.
  if (stmt.whereClause) {
    const w = stmt.whereClause;
    if (/\b(peek|previous|above|below|rangesum|aggr|nullasvalue)\s*\(/i.test(w)) {
      warnings.push(
        `WHERE clause uses Qlik-specific function — won't fold. ` +
          `Rewrite the predicate as a database view filter or keep the table in Import mode.`,
      );
    }
  }
  return warnings;
}

function recommendOne(
  stmt: ParsedLoadStatement,
  recordCount: number | null,
  thresholds: { importCeiling: number; dqFloor: number },
): StorageModeRecommendation {
  const base = {
    tableName: stmt.tableName,
    sourceKind: stmt.source.kind,
    recordCount,
    foldingWarnings: detectFoldingWarnings(stmt),
  };

  // Non-foldable source — DirectQuery / Composite isn't an option. The
  // recommender is silent here (rationale notes the source kind so the
  // UI surfaces WHY there's no DQ option for this table).
  if (!DQ_ELIGIBLE_SOURCE_KINDS.has(stmt.source.kind)) {
    return {
      ...base,
      recommendedMode: "import",
      reasonCode: "source_not_foldable",
      rationale:
        `${stmt.tableName}: source kind \`${stmt.source.kind}\` does not support ` +
        `DirectQuery in Power BI. Import-only.`,
    };
  }

  if (recordCount === null) {
    return {
      ...base,
      recommendedMode: "import",
      reasonCode: "no_row_count",
      rationale:
        `${stmt.tableName}: row count unknown — defaulting to Import. Re-probe ` +
        `the source or supply a manual row-count override to enable a DirectQuery / ` +
        `Composite recommendation.`,
    };
  }

  if (recordCount >= thresholds.dqFloor) {
    return {
      ...base,
      recommendedMode: "direct_query",
      reasonCode: "row_count_above_dq_floor",
      rationale:
        `${stmt.tableName}: ${recordCount.toLocaleString()} rows from ${stmt.source.kind} ` +
        `exceeds the DirectQuery threshold (${thresholds.dqFloor.toLocaleString()}). ` +
        `Push every query to the source instead of importing into the model.`,
    };
  }

  if (recordCount >= thresholds.importCeiling) {
    return {
      ...base,
      recommendedMode: "dual",
      reasonCode: "row_count_in_composite_band",
      rationale:
        `${stmt.tableName}: ${recordCount.toLocaleString()} rows from ${stmt.source.kind} ` +
        `falls in the Composite (Dual) band (${thresholds.importCeiling.toLocaleString()}–` +
        `${thresholds.dqFloor.toLocaleString()}). Aggregations land in Import for speed; ` +
        `detail drill-through stays in DirectQuery for freshness.`,
    };
  }

  return {
    ...base,
    recommendedMode: "import",
    reasonCode: "row_count_below_import_ceiling",
    rationale:
      `${stmt.tableName}: ${recordCount.toLocaleString()} rows fits comfortably in Import mode ` +
      `(under the ${thresholds.importCeiling.toLocaleString()} threshold).`,
  };
}

/**
 * Walk every parseable LOAD and emit a per-table recommendation. The
 * caller (worker) stamps the result onto `ConversionReport.storageModeRecommendations`
 * which the conversion-report UI renders alongside an analyst override
 * radio. The `PUT /api/jobs/:id/storage-mode-decisions` route then
 * persists the analyst's chosen `storageModeDecisions` map; the next
 * regenerate (download path) picks them up.
 */
export function recommendStorageModes(
  stmts: ParsedLoadStatement[],
  options: RecommendOptions = {},
): StorageModeRecommendation[] {
  const thresholds = options.thresholds ?? DEFAULT_THRESHOLDS;
  const counts = options.recordCounts ?? {};
  const out: StorageModeRecommendation[] = [];
  for (const stmt of stmts) {
    if (!stmt.tableName) continue;
    const recordCount = counts[stmt.tableName] ?? null;
    out.push(recommendOne(stmt, recordCount, thresholds));
  }
  return out;
}

/**
 * Map our wire enum (`direct_query` / `dual` / `import`) to the TOM
 * partition `mode` enum used by Power BI Desktop / pbi-tools. Single
 * chokepoint so the writer doesn't have to know about both spellings.
 */
export function storageModeToTomPartitionMode(
  mode: StorageMode,
): "import" | "directQuery" | "dual" {
  if (mode === "direct_query") return "directQuery";
  if (mode === "dual") return "dual";
  return "import";
}
