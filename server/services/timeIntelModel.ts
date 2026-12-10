/**
 * Task #190 — materialize the backing model objects the phantom-reference
 * Set Analysis patterns need so time-intelligence / rank conversions load
 * without hand-fixing.
 *
 * Seven time-intelligence patterns (`set_year_to_date`, `set_month_to_date`,
 * `set_quarter_to_date`, `set_prior_year`, `set_prior_period_months`,
 * `set_rolling_12_months`) emit `DateTable[Date]`, and `set_top_n_rank`
 * emits `[RankingMeasure]`. Neither object exists in VizShift's single-table
 * output model, so the measures throw at model load and every one of them is
 * flagged `requiresManualReview` at medium confidence.
 *
 * This module produces the REAL objects — a marked Date table
 * (`dataCategory: "Time"`) related to the fact's date column, and a ranking
 * measure — so the emitter can inject them and the phantom references resolve.
 * The pattern names (`DateTable`, `Date`, `RankingMeasure`) are emitted
 * verbatim by the pattern library, so materializing objects with EXACTLY
 * these names turns the phantom references into real ones with no change to
 * the emitted DAX.
 *
 * Honesty policy: the backing objects are only materialized (and the pattern
 * only promoted to high confidence) when they can be built FAITHFULLY — a
 * date column exists for the date table, and a single consistent rank field
 * exists for the ranking measure. When they can't, the phantom reference +
 * manual-review flag stay put (never emit silently-wrong DAX).
 */

/** Canonical name of the materialized marked Date table. */
export const TIME_INTEL_DATE_TABLE = "DateTable";
/** Canonical date column on the materialized Date table. */
export const TIME_INTEL_DATE_COLUMN = "Date";
/** Canonical name of the materialized ranking measure. */
export const RANKING_MEASURE_NAME = "RankingMeasure";

/**
 * Calendar hierarchy column names on the materialized Date table (Task #196).
 * Analysts expect these so date slicers + Year→Quarter→Month drill-downs work
 * out of the box instead of being rebuilt by hand on every migrated report.
 * `Month` is the 1–12 month NUMBER used as the sort-by key for `Month Name`.
 */
export const TIME_INTEL_YEAR_COLUMN = "Year";
export const TIME_INTEL_QUARTER_COLUMN = "Quarter";
export const TIME_INTEL_MONTH_COLUMN = "Month";
export const TIME_INTEL_MONTH_NAME_COLUMN = "Month Name";

/**
 * Name of the TOM user hierarchy emitted on the Date table (Task #199) so
 * analysts get one-click Year → Quarter → Month drill-down out of the box
 * instead of assembling the drill path by hand on every migrated report.
 */
export const TIME_INTEL_CALENDAR_HIERARCHY = "Calendar";

/**
 * Wide contiguous daily range the generated Date table falls back to when the
 * fact's actual min/max date can't be derived at refresh time (Task #196).
 * Exported (Task #245) so the report-side advisory can name the exact window
 * operators will silently get if refresh-time range derivation fails.
 */
export const DATE_TABLE_START_YEAR = 2010;
export const DATE_TABLE_END_YEAR = 2035;

/**
 * The bare-identifier token a materialized time-intel measure uses to
 * reference the marked Date table's date column (e.g. `DATESYTD ( DateTable[Date] )`).
 * Single source of the `DateTable[Date]` string so the emitter's date-table
 * gate (`conversion.ts`) and the report-side advisory (`worker/processor.ts`)
 * test for the *identical* token and can never drift. It MUST stay the
 * unquoted form the DAX templates emit — a quoted `'DateTable'[Date]` would
 * NOT match and would silently break the parity.
 */
export const TIME_INTEL_DATE_REFERENCE_TOKEN = `${TIME_INTEL_DATE_TABLE}[${TIME_INTEL_DATE_COLUMN}]`;

/**
 * True when any supplied measure DAX references the marked Date table's date
 * column — i.e. a time-intelligence measure was actually emitted, so the
 * marked Date table (and its refresh-time fixed-window fallback) is in play.
 */
export function dateTableReferenced(measureDax: readonly string[]): boolean {
  return measureDax.some((dax) => dax.includes(TIME_INTEL_DATE_REFERENCE_TOKEN));
}

/**
 * Honest advisory (Task #245) for the Date table's refresh-time fixed-window
 * fallback. The generated calendar derives its range from the fact's real
 * min/max date at refresh; a `try … otherwise` guard falls back to the fixed
 * {@link DATE_TABLE_START_YEAR}–{@link DATE_TABLE_END_YEAR} window if the fact
 * date column is missing, renamed, or all-null. That fallback is silent (it
 * never breaks refresh) and unobservable at conversion time, so we surface it
 * as a needs-review advisory naming the exact fact table + column an operator
 * must verify — rather than let time-intelligence over out-of-window data go
 * silently blank.
 */
export function buildDateRangeFallbackWarning(
  factTable: string,
  dateColumn: string,
): string {
  return (
    `Time-intelligence Date table "${TIME_INTEL_DATE_TABLE}" derives its calendar range from ` +
    `'${factTable}'[${dateColumn}] at refresh time. If that column is missing, renamed, or all-null ` +
    `after refresh, the calendar silently falls back to the fixed ${DATE_TABLE_START_YEAR}–${DATE_TABLE_END_YEAR} ` +
    `window and any time-intelligence over data outside that window will be blank. Verify the Date table's ` +
    `year range covers your data after the first refresh.`
  );
}

/** Minimal field shape both callers (worker + emitter) share. */
export interface FieldTypeInfo {
  targetField: string;
  targetType: string;
}

/** The backing objects a `PatternContext` can advertise as materializable. */
export interface BackingObjectContext {
  /** Present when a fact date column exists, so the marked Date table is built. */
  dateTable?: { table: string; column: string };
  /** Present when a single consistent rank field exists, so the measure is built. */
  rankingMeasure?: string;
}

/**
 * A Power BI / TOM target type counts as a date column when it is a
 * date/dateTime/timestamp type. `mapQlikTypeToPowerBI` emits `"DateTime"`
 * for Qlik DATE/TIME/TIMESTAMP; be liberal and match any `date`-bearing
 * target type (case-insensitive) so a manually-mapped `"Date"` also counts.
 */
export function isDateTargetType(targetType: string | undefined): boolean {
  return !!targetType && /date/i.test(targetType);
}

/**
 * Pick the fact's date column: the first field whose target type is a date
 * type. Returns `undefined` when the fact has no date column (⇒ no marked
 * Date table can be built and the time-intel phantom reference must stay).
 */
export function detectDateColumn(fields: FieldTypeInfo[]): string | undefined {
  const dateField = fields.find((f) => isDateTargetType(f.targetType));
  return dateField?.targetField;
}

/**
 * The `set_top_n_rank` Qlik shape, e.g.
 * `Sum({<Customer={"=Rank(Sales)<=10"}>} Sales)` or
 * `Sum({<Customer={"=Rank(Avg(Sales))<=10"}>} Sales)`. Kept in lockstep with
 * the `set_top_n_rank` pattern regex in `patternLibrary.ts`; capture group 1
 * is the WHOLE expression inside `Rank(...)` — a bare field (`Sales`) or an
 * aggregation wrapper (`Avg(Sales)`, `Count(DISTINCT Sales)`, ...). The `.+?`
 * (rather than `[^)]+?`) is what lets the inner aggregation's own parentheses
 * through so `Rank(Avg(Sales))<=10` matches.
 */
const TOP_N_RANK_RE =
  /Sum\s*\(\s*\{<\s*\w+\s*=\s*\{\s*"=\s*Rank\s*\(\s*(.+?)\s*\)\s*<=\s*\d+\s*"\s*\}\s*>\}\s*[^)]+\)/i;

/**
 * A ranking aggregation we can faithfully reproduce as a single DAX measure.
 * `aggregation` is the DAX function name applied to `field`.
 */
export interface RankSpec {
  aggregation: "SUM" | "AVERAGE" | "COUNTA" | "DISTINCTCOUNT" | "MAX" | "MIN";
  field: string;
}

/** Qlik aggregation name → faithful DAX function (non-DISTINCT Count only). */
const RANK_AGG_MAP: Record<string, RankSpec["aggregation"]> = {
  sum: "SUM",
  avg: "AVERAGE",
  average: "AVERAGE",
  count: "COUNTA",
  max: "MAX",
  min: "MIN",
};

/** A bare field reference, e.g. `Sales`. */
const BARE_FIELD_RE = /^[A-Za-z_][\w.]*$/;
/**
 * A single-field aggregation wrapper, e.g. `Avg(Sales)` or `Count(DISTINCT
 * Sales)`. Group 1 is the Qlik aggregation name, group 2 the optional
 * `DISTINCT`, group 3 the field. Anything more complex than one aggregation
 * over one field (arithmetic, nested aggregations, `Aggr(...)`, etc.) is
 * deliberately NOT matched so it stays on the manual-review path.
 */
const RANK_AGG_RE =
  /^(Sum|Avg|Average|Count|Max|Min)\s*\(\s*(DISTINCT\s+)?([A-Za-z_][\w.]*)\s*\)$/i;

/**
 * Parse the expression inside `Rank(...)` into a faithfully-reproducible
 * {@link RankSpec}. A bare field is treated as an implicit `SUM` (the Qlik
 * convention and the pre-Task-#195 behavior). An explicit `Avg/Count/Max/Min`
 * over a single field maps to the matching DAX aggregation. `Count(DISTINCT
 * f)` maps to `DISTINCTCOUNT`; a plain `Count(f)` maps to `COUNTA` (counts
 * every non-blank value across any column type, like Qlik `Count`). Returns
 * `undefined` for anything we cannot reproduce exactly, so the caller keeps
 * the phantom `[RankingMeasure]` + manual-review flag rather than shipping a
 * silently-wrong aggregation.
 */
function parseRankInner(inner: string): RankSpec | undefined {
  const trimmed = inner.trim();
  if (!trimmed) return undefined;
  if (BARE_FIELD_RE.test(trimmed)) {
    return { aggregation: "SUM", field: trimmed };
  }
  const m = RANK_AGG_RE.exec(trimmed);
  if (!m) return undefined;
  const fn = m[1].toLowerCase();
  const distinct = !!m[2];
  const field = m[3];
  if (fn === "count") {
    return { aggregation: distinct ? "DISTINCTCOUNT" : "COUNTA", field };
  }
  return { aggregation: RANK_AGG_MAP[fn], field };
}

/**
 * Extract the ranking {@link RankSpec} (aggregation + field) from a single
 * top-N Qlik expression, e.g. `{aggregation:"AVERAGE", field:"Sales"}` from
 * `Sum({<Customer={"=Rank(Avg(Sales))<=10"}>} Sales)`. Returns `undefined`
 * when the expression is not a top-N-rank shape OR the ranking aggregation is
 * one we cannot faithfully reproduce.
 */
export function extractTopNRankSpec(qlik: string): RankSpec | undefined {
  const m = TOP_N_RANK_RE.exec(qlik);
  const inner = m?.[1];
  if (inner === undefined) return undefined;
  return parseRankInner(inner);
}

/**
 * Resolve the SINGLE ranking spec across every top-N expression in the set.
 * A single materialized `RankingMeasure` can only be faithful if all top-N
 * expressions rank on the SAME aggregation AND field. Returns `undefined`
 * when:
 *   - no expression is a top-N-rank shape;
 *   - any top-N expression ranks on an aggregation we cannot faithfully
 *     reproduce (parse miss) — one wrong measure would corrupt that chart; or
 *   - the top-N expressions diverge (different aggregation and/or field).
 * In every `undefined` case the phantom `[RankingMeasure]` + manual-review
 * flag stay in place — never bind divergent/unfaithful ranks to one measure.
 */
export function resolveRankingSpec(qlikExpressions: string[]): RankSpec | undefined {
  const seen = new Set<string>();
  let last: RankSpec | undefined;
  let sawTopN = false;
  for (const expr of qlikExpressions) {
    const m = TOP_N_RANK_RE.exec(expr);
    if (!m) continue;
    sawTopN = true;
    const spec = parseRankInner(m[1]);
    if (!spec) return undefined;
    seen.add(`${spec.aggregation}::${spec.field}`);
    last = spec;
  }
  if (!sawTopN) return undefined;
  return seen.size === 1 ? last : undefined;
}

/**
 * Build the `PatternContext` backing-object signals from the fact fields +
 * the full expression set. BOTH translate call sites (worker fidelity tally
 * and the PBIX emitter) must derive this identically so the persisted
 * confidence matches the emitted model.
 */
export function buildBackingObjectContext(
  fields: FieldTypeInfo[],
  qlikExpressions: string[],
): BackingObjectContext {
  const ctx: BackingObjectContext = {};
  if (detectDateColumn(fields)) {
    ctx.dateTable = { table: TIME_INTEL_DATE_TABLE, column: TIME_INTEL_DATE_COLUMN };
  }
  if (resolveRankingSpec(qlikExpressions)) {
    ctx.rankingMeasure = RANKING_MEASURE_NAME;
  }
  return ctx;
}

/** Raw (pre-IR) column shape `buildIrForGeneratePbix` consumes. */
export interface RawModelColumn {
  name: string;
  dataType: string;
  sourceColumn?: string;
  type?: string;
  expression?: string;
  formatString?: string;
  /** TOM sort-by-column (e.g. `Month Name` sorts by the `Month` number). */
  sortByColumn?: string;
}

/** Raw (pre-IR) hierarchy-level shape `buildIrForGeneratePbix` consumes. */
export interface RawModelHierarchyLevel {
  name: string;
  column: string;
  ordinal: number;
}

/** Raw (pre-IR) hierarchy shape `buildIrForGeneratePbix` consumes. */
export interface RawModelHierarchy {
  name: string;
  levels: RawModelHierarchyLevel[];
}

/** Raw (pre-IR) table shape `buildIrForGeneratePbix` consumes. */
export interface RawModelTable {
  name: string;
  dataCategory?: string;
  columns: RawModelColumn[];
  partitions: Array<{ name: string; mode: string; source: { type: string; expression: string } }>;
  measures?: Array<{ name: string; expression: string; formatString?: string; description?: string }>;
  hierarchies?: RawModelHierarchy[];
}

/**
 * The fact date column the generated calendar derives its range from.
 * `table` is the fact query name; `columns` are the candidate column names AS
 * THEY MAY APPEAR IN THE FACT'S POWER QUERY OUTPUT, tried in order.
 *
 * The output name is load-path dependent (Task #235): a QVD / placeholder fact
 * (`legacyTableFromRows`) and a `LOAD ... AS <target>` emit the TARGET name; an
 * un-aliased `LOAD` keeps the SOURCE name. Supplying both (most-likely first)
 * lets the range derivation resolve regardless of path — the caller cannot know
 * the exact emitted name without reproducing the emitter, and the M's
 * `try ... otherwise` still falls back to the fixed window if none resolve.
 */
export interface DateRangeSource {
  table: string;
  columns: string[];
}

/**
 * Escape a Power Query identifier for use inside `#"..."`.
 */
function mQuote(name: string): string {
  return name.replace(/"/g, '""');
}

/**
 * Power Query M for a contiguous daily Date table. Contiguous daily dates are
 * the requirement for DAX time-intelligence (DATESYTD/DATEADD/etc.) to
 * evaluate correctly once the table is marked as the date table.
 *
 * When a {@link DateRangeSource} is supplied, the calendar span is derived
 * from the fact table's ACTUAL min/max date at refresh time (Task #196), so a
 * migrated report's slicer only exposes the years that really occur in the
 * data. The derivation is wrapped in `try ... otherwise` so any refresh-time
 * failure (missing/renamed column, all-null dates, non-date values) falls back
 * to the fixed {@link DATE_TABLE_START_YEAR}–{@link DATE_TABLE_END_YEAR} window
 * instead of breaking the refresh — never emit a calendar that can crash a
 * refresh. Without a source, the fixed window is used directly.
 */
function buildDateTableM(rangeSource?: DateRangeSource): string {
  const fixedStart = `#date(${DATE_TABLE_START_YEAR}, 1, 1)`;
  const fixedEnd = `#date(${DATE_TABLE_END_YEAR}, 12, 31)`;
  let startExpr = fixedStart;
  let endExpr = fixedEnd;
  const candidates = (rangeSource?.columns ?? []).filter((c) => c.length > 0);
  if (rangeSource && candidates.length > 0) {
    const factRef = `#"${mQuote(rangeSource.table)}"`;
    // Try each candidate column name in order; only if NONE resolve does the
    // innermost `otherwise` land on the fixed window. `try ... otherwise`
    // short-circuits, so once a candidate resolves the later ones are never
    // evaluated. This makes the real-data range derivation work regardless of
    // which name the fact query's Power Query output actually uses (Task #235),
    // while a genuine refresh-time failure still can't break the refresh.
    const chain = (agg: "Min" | "Max", monthDay: string, fixed: string): string =>
      candidates.reduceRight((fallback, col) => {
        const dates = `List.RemoveNulls(Table.Column(${factRef}, "${mQuote(col)}"))`;
        return `try #date(Date.Year(Date.From(List.${agg}(${dates}))), ${monthDay}) otherwise ${fallback}`;
      }, fixed);
    startExpr = chain("Min", "1, 1", fixedStart);
    endExpr = chain("Max", "12, 31", fixedEnd);
  }
  return [
    "let",
    `    StartDate = ${startExpr},`,
    `    EndDate = ${endExpr},`,
    "    DayCount = Duration.Days(EndDate - StartDate) + 1,",
    "    DateList = List.Dates(StartDate, DayCount, #duration(1, 0, 0, 0)),",
    `    DateTableRaw = Table.FromList(DateList, Splitter.SplitByNothing(), {"${TIME_INTEL_DATE_COLUMN}"}, null, ExtraValues.Error),`,
    `    ChangedType = Table.TransformColumnTypes(DateTableRaw, {{"${TIME_INTEL_DATE_COLUMN}", type date}})`,
    "in",
    "    ChangedType",
  ].join("\n");
}

/** DAX self-reference to the Date table's date column, e.g. `'DateTable'[Date]`. */
const DATE_COL_REF = `'${TIME_INTEL_DATE_TABLE}'[${TIME_INTEL_DATE_COLUMN}]`;

/**
 * Build the marked Date table (`dataCategory: "Time"`) with the contiguous
 * `Date` column PLUS the calendar hierarchy analysts expect for slicers and
 * drill-downs (Task #196): `Year`, `Quarter`, `Month` (1–12 number) and
 * `Month Name` (sorted by the `Month` number so Jan…Dec order correctly).
 * The hierarchy columns are DAX calculated columns off `Date`, so they stay
 * correct regardless of the M partition's locale.
 *
 * Injected into the model when any measure references `DateTable[Date]` and a
 * fact date column exists to relate to. When {@link rangeSource} is given the
 * calendar span is derived from the fact's real min/max date (see
 * {@link buildDateTableM}); otherwise the fixed fallback window is used.
 */
export function buildDateTableRawTable(rangeSource?: DateRangeSource): RawModelTable {
  return {
    name: TIME_INTEL_DATE_TABLE,
    dataCategory: "Time",
    columns: [
      { name: TIME_INTEL_DATE_COLUMN, dataType: "dateTime", sourceColumn: TIME_INTEL_DATE_COLUMN },
      {
        name: TIME_INTEL_YEAR_COLUMN,
        dataType: "int64",
        type: "calculated",
        expression: `YEAR(${DATE_COL_REF})`,
      },
      {
        name: TIME_INTEL_QUARTER_COLUMN,
        dataType: "int64",
        type: "calculated",
        expression: `QUARTER(${DATE_COL_REF})`,
      },
      {
        name: TIME_INTEL_MONTH_COLUMN,
        dataType: "int64",
        type: "calculated",
        expression: `MONTH(${DATE_COL_REF})`,
      },
      {
        name: TIME_INTEL_MONTH_NAME_COLUMN,
        dataType: "string",
        type: "calculated",
        expression: `FORMAT(${DATE_COL_REF}, "MMMM")`,
        sortByColumn: TIME_INTEL_MONTH_COLUMN,
      },
    ],
    partitions: [
      { name: "Partition", mode: "import", source: { type: "m", expression: buildDateTableM(rangeSource) } },
    ],
    hierarchies: [
      {
        name: TIME_INTEL_CALENDAR_HIERARCHY,
        levels: [
          { name: TIME_INTEL_YEAR_COLUMN, column: TIME_INTEL_YEAR_COLUMN, ordinal: 0 },
          { name: TIME_INTEL_QUARTER_COLUMN, column: TIME_INTEL_QUARTER_COLUMN, ordinal: 1 },
          { name: TIME_INTEL_MONTH_COLUMN, column: TIME_INTEL_MONTH_COLUMN, ordinal: 2 },
        ],
      },
    ],
  };
}

/** Human-readable verb for each DAX aggregation, used in the measure description. */
const RANK_AGG_VERB: Record<RankSpec["aggregation"], string> = {
  SUM: "sums",
  AVERAGE: "averages",
  COUNTA: "counts",
  DISTINCTCOUNT: "distinct-counts",
  MAX: "takes the max of",
  MIN: "takes the min of",
};

/**
 * Build the `RankingMeasure` — `<AGG>('<fact>'[<rankField>])` — bound to the
 * fact table so the TOPN `[RankingMeasure]` reference resolves. The
 * aggregation is taken from the detected {@link RankSpec} (Task #195), so a
 * Qlik `Rank(Avg(Sales))` ranks by AVERAGE, not a plain SUM. Only called when
 * {@link resolveRankingSpec} found a single consistent, faithfully-reproducible
 * ranking spec.
 */
export function buildRankingMeasure(
  factTable: string,
  spec: RankSpec,
): { name: string; expression: string; formatString: string; description: string } {
  return {
    name: RANKING_MEASURE_NAME,
    expression: `${spec.aggregation}('${factTable}'[${spec.field}])`,
    formatString: "0",
    description: `Auto-generated ranking measure for TOPN selectors (${RANK_AGG_VERB[spec.aggregation]} ${spec.field}). Adjust the aggregation if you rank on a different measure.`,
  };
}
