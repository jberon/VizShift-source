/**
 * Task #85 — model-extension detectors.
 *
 * Three independent fidelity gaps the engine cannot autopilot in v1
 * (full IR / emitter wiring for each is deferred to the "promote V2
 * to default" PR per the #82/#83/#84 V2 rollout pattern), but the
 * underlying conditions are statically detectable from the parsed
 * load script + sheet object tree, so we surface findings to the
 * analyst with explicit rationale and the rebuild recipe.
 *
 *   - Incremental refresh (CF8): fact tables with a date-cast
 *     column on a real (foldable) source need a Power BI Premium
 *     incremental-refresh policy with RangeStart/RangeEnd parameters
 *     and a rolling window. Without one, a 200M-row Epic Clarity
 *     fact will time out on first refresh.
 *
 *   - Cyclic groups (CF9): Qlik's switchable-dimension pattern
 *     (Pick(Match($(vCycleDim), ...), Field1, Field2, ...) on a
 *     dimension shelf, or `=$(vCycleDim)` driven by an action
 *     button) translates cleanly to Power BI Field Parameters.
 *
 *   - Calendar islands (CF9): multiple disconnected date dimensions
 *     used by the same fact (typical: TransactionDate, ShipDate,
 *     OrderDate all flowing through one Calendar) translate to
 *     disconnected date tables + `USERELATIONSHIP`-wrapped measures
 *     plus a generated `_ActiveDate` slicer pattern.
 *
 * All three detectors are pure: parsed inputs in, plain-data
 * findings out, no I/O. The worker calls them behind the
 * `PBIX_MODEL_V2` flag and stamps results onto
 * `ConversionReport.modelExtensions`. The UI surfaces them in the
 * Summary tab so the analyst sees the rebuild guidance before
 * downloading the PBIX.
 */

import type { ParsedLoadStatement } from "./loadStatementParser";
import type { ParsedQlikSheet, ParsedDimension } from "./qlikObjectParser";

// ─── Types ───────────────────────────────────────────────────────────

export interface IncrementalRefreshCandidate {
  tableName: string;
  dateColumn: string;
  /** Heuristic source-foldable kind (sql_server/oracle/postgres/mysql/odbc). */
  sourceKind: string;
  /** Suggested RangeStart/RangeEnd window — defaults documented in `docs/incremental-refresh.md`. */
  recommendedWindow: { historyYears: number; incrementalDays: number };
  /** Premium SKU is required to host an incremental-refresh policy in production. */
  premiumRequired: true;
  rationale: string;
}

export interface CyclicGroupCandidate {
  /** Sheet that contains the cyclic-group surrogate. */
  sheetName: string;
  /** Visual the cyclic group lives on. */
  qlikObjectId: string;
  /** Inferred field choices the analyst should expose as Field Parameters. */
  inferredChoices: string[];
  /** Original Qlik dimension expression that triggered detection. */
  qlikExpression: string;
  rationale: string;
}

export interface CalendarIslandCandidate {
  /** Fact table the multiple date columns belong to. */
  factTable: string;
  /** Date columns on the fact (would each become a USERELATIONSHIP path). */
  dateColumns: string[];
  /** Calendar-shaped tables detected in the model that could serve as the shared date dimension. */
  candidateCalendarTables: string[];
  rationale: string;
}

export interface ModelExtensionsSummary {
  incrementalRefresh: IncrementalRefreshCandidate[];
  cyclicGroups: CyclicGroupCandidate[];
  calendarIslands: CalendarIslandCandidate[];
  counts: {
    incrementalRefresh: number;
    cyclicGroups: number;
    calendarIslands: number;
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────

const FOLDABLE_SOURCE_KINDS = new Set([
  "sql_server",
  "oracle",
  "postgres",
  "mysql",
  "odbc",
]);

const CALENDAR_TABLE_RE = /^(calendar|date|datedim|datedimension|dim_?date|dim_?calendar|time|timedim)$/i;
const DATE_COLUMN_RE = /(date|time|datetime|dt)$/i;

function isDateColumn(field: { alias: string; castTo?: string }): boolean {
  if (field.castTo === "date" || field.castTo === "datetime") return true;
  return DATE_COLUMN_RE.test(field.alias);
}

// ─── Incremental refresh ─────────────────────────────────────────────

/**
 * A table is a candidate for an incremental-refresh policy if:
 *   1) Its source is a real foldable RDBMS (so RangeStart/RangeEnd
 *      predicates fold to the source as a WHERE clause), AND
 *   2) It has at least one date-typed column we can partition on.
 *
 * We pick the *first* date column as the partition driver (analyst
 * can override post-import); recommending two would invite ambiguity.
 * Default window 5y history / 7d incremental matches Microsoft's
 * "rolling window" reference pattern and Premium baseline guidance.
 */
/**
 * @param defaults Optional per-org default policy. When provided, every
 *   candidate's `recommendedWindow` is seeded from it instead of the
 *   built-in 5y/30d fallback. Threaded from
 *   `loadIncrementalRefreshDefaults()` (Task #132) so the admin-set
 *   default appears as the analyst's confirmation form pre-fill.
 */
export function detectIncrementalRefreshCandidates(
  stmts: ParsedLoadStatement[],
  defaults?: { historyYears: number; incrementalDays: number },
): IncrementalRefreshCandidate[] {
  const out: IncrementalRefreshCandidate[] = [];
  // Built-in fallback aligned with the admin-defaults service
  // (`incrementalRefreshSettings.DEFAULT_POLICY` = 5y/30d) so a
  // missing/failed settings load doesn't silently emit a different
  // window than the documented platform default. (Task #132 follow-up.)
  const window = defaults ?? { historyYears: 5, incrementalDays: 30 };
  for (const s of stmts) {
    if (!s.isParseable) continue;
    if (!FOLDABLE_SOURCE_KINDS.has(s.source.kind)) continue;
    const dateField = s.fields.find(isDateColumn);
    if (!dateField) continue;
    out.push({
      tableName: s.tableName,
      dateColumn: dateField.alias,
      sourceKind: s.source.kind,
      recommendedWindow: { ...window },
      premiumRequired: true,
      rationale:
        `${s.tableName} loads from ${s.source.kind} with a date column (${dateField.alias}) — ` +
        `large fact tables on this shape time out on first PBI refresh without an incremental ` +
        `policy. Add RangeStart/RangeEnd parameters + a ${window.historyYears}y rolling window ` +
        `(Premium SKU required).`,
    });
  }
  return out;
}

// ─── Cyclic groups ───────────────────────────────────────────────────

/**
 * Qlik cyclic-group surrogate detector. Two signals:
 *
 *   (a) Dimension is an expression of the form
 *       `Pick(Match($(vCycleDim), 'A','B','C'), FieldA, FieldB, FieldC)` —
 *       the canonical hand-rolled cyclic group.
 *   (b) Dimension is a bare variable reference `=$(vCycleDim)` /
 *       `$(vCycleDim)` — usually paired with an action-button list
 *       that mutates the variable. We can't recover the choice list
 *       from the script alone, so `inferredChoices` is empty in this
 *       case; analyst supplies the choices when wiring the Field
 *       Parameter.
 *
 * Both shapes translate cleanly to Power BI Field Parameters. We
 * deliberately do NOT try to parse arbitrary Qlik expressions — the
 * false-positive cost (mistaking a regular `Pick(...)` for a cyclic
 * group) is worse than missing one.
 */
export function detectCyclicGroups(
  sheets: ParsedQlikSheet[],
): CyclicGroupCandidate[] {
  const out: CyclicGroupCandidate[] = [];
  for (const sheet of sheets) {
    for (const obj of sheet.objects ?? []) {
      for (const dim of obj.dimensions ?? []) {
        const candidate = inspectDimensionForCyclicGroup(dim, sheet.title || sheet.sheetId, obj.qlikObjectId);
        if (candidate) out.push(candidate);
      }
    }
  }
  return out;
}

function inspectDimensionForCyclicGroup(
  dim: ParsedDimension,
  sheetName: string,
  qlikObjectId: string,
): CyclicGroupCandidate | null {
  if (!dim.isExpression) return null;
  const expr = dim.field.trim();
  // Shape (a): Pick(Match($(vXxx), 'A','B','C'), FieldA, FieldB, FieldC)
  const pickMatch = expr.match(
    /^Pick\s*\(\s*Match\s*\(\s*\$\((\w+)\)\s*,([^)]*)\)\s*,(.+)\)\s*$/i,
  );
  if (pickMatch) {
    const labelList = pickMatch[2]
      .split(",")
      .map((s) => s.trim().replace(/^['"]|['"]$/g, ""))
      .filter(Boolean);
    const fieldList = splitTopLevel(pickMatch[3]).map((s) => s.trim());
    return {
      sheetName,
      qlikObjectId,
      inferredChoices: labelList.length > 0 && labelList.length === fieldList.length
        ? labelList
        : fieldList,
      qlikExpression: expr,
      rationale:
        `Pick(Match(...)) cyclic-group surrogate detected. Translate to a Power BI Field ` +
        `Parameter with the inferred choices as labels.`,
    };
  }
  // Shape (b): bare =$(vXxx) variable reference
  const varRef = expr.match(/^\$\((\w+)\)$/);
  if (varRef) {
    return {
      sheetName,
      qlikObjectId,
      inferredChoices: [],
      qlikExpression: expr,
      rationale:
        `Variable-driven dimension $(${varRef[1]}) — likely cyclic group toggled by action ` +
        `button. Translate to a Power BI Field Parameter; choice list must be authored ` +
        `manually (Qlik script doesn't carry it).`,
    };
  }
  return null;
}

/** Splits a comma-separated arg list at top level, respecting `(...)` nesting. */
function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur);
  return out;
}

// ─── Calendar islands ────────────────────────────────────────────────

/**
 * A fact table with N>=2 date-typed columns flowing through the same
 * model needs N relationship paths to the calendar — but Power BI only
 * lets one be active at a time. The standard fix is one calendar table
 * + N inactive relationships + per-measure `USERELATIONSHIP` wrappers
 * (or one disconnected calendar per date column with a `_ActiveDate`
 * slicer). We surface the fact + the date columns + any pre-existing
 * calendar-shaped tables so the analyst has the wiring info up front.
 *
 * Heuristic: a "fact" is any parseable real-source table that isn't
 * itself calendar-shaped. We avoid pulling in the (heavy) star-schema
 * classifier here — at worst, a non-fact with multiple dates surfaces
 * as a candidate and the analyst no-ops the suggestion.
 */
export function detectCalendarIslands(
  stmts: ParsedLoadStatement[],
): CalendarIslandCandidate[] {
  const calendarTables = stmts
    .filter((s) => CALENDAR_TABLE_RE.test(s.tableName))
    .map((s) => s.tableName);
  const out: CalendarIslandCandidate[] = [];
  for (const s of stmts) {
    if (CALENDAR_TABLE_RE.test(s.tableName)) continue;
    if (!s.isParseable) continue;
    const dateCols = s.fields.filter(isDateColumn).map((f) => f.alias);
    if (dateCols.length < 2) continue;
    out.push({
      factTable: s.tableName,
      dateColumns: dateCols,
      candidateCalendarTables: calendarTables,
      rationale:
        `${s.tableName} carries ${dateCols.length} date columns (${dateCols.join(", ")}). ` +
        `Power BI activates one relationship at a time — wire the additional dates as ` +
        `inactive relationships to ${calendarTables[0] || "a shared Calendar table"} and ` +
        `wrap measures with USERELATIONSHIP for the alternate dates.`,
    });
  }
  return out;
}

// ─── Top-level summary builder ───────────────────────────────────────

export function analyzeModelExtensions(
  stmts: ParsedLoadStatement[],
  sheets: ParsedQlikSheet[],
  options?: { incrementalRefreshDefaults?: { historyYears: number; incrementalDays: number } },
): ModelExtensionsSummary {
  const incrementalRefresh = detectIncrementalRefreshCandidates(
    stmts,
    options?.incrementalRefreshDefaults,
  );
  const cyclicGroups = detectCyclicGroups(sheets);
  const calendarIslands = detectCalendarIslands(stmts);
  return {
    incrementalRefresh,
    cyclicGroups,
    calendarIslands,
    counts: {
      incrementalRefresh: incrementalRefresh.length,
      cyclicGroups: cyclicGroups.length,
      calendarIslands: calendarIslands.length,
    },
  };
}
