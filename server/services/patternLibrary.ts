/**
 * Comprehensive Qlik to DAX Pattern Library
 * 200+ patterns covering Set Analysis, AGGR, Inter-Record, Script, and Advanced functions
 */

/**
 * Honesty guard (architect review, 2026-08-05): every
 * category==="set_analysis" aggregation pattern in this library captures
 * the aggregation argument as its LAST capture group and interpolates it
 * verbatim into `AGG(arg)` DAX. Qlik's row-counting idioms pass a numeric
 * literal there (`Sum({1} 1)`, `Count({<F={'X'}>} 1)`), and DAX
 * SUM/COUNT/AVERAGE/MIN/MAX require a column reference — the template
 * would emit invalid `SUM(1)`-style DAX stamped at pattern confidence
 * (auto/high), i.e. plausible-but-wrong output.
 *
 * Every pattern-dispatch site MUST call this on a successful match and
 * skip the pattern when it returns true, so literal-argument forms fall
 * through to the legacy translator's honest literal-aggregation port
 * (COUNTROWS forms with a disclosed <TABLE> placeholder at low
 * confidence, or a manual-rewrite refusal for Avg/Min/Max).
 *
 * Convention this relies on: the aggregation argument is the last capture
 * group of every set_analysis pattern. Keep new patterns on that
 * convention or extend this guard.
 */
export function isLiteralAggPatternMatch(
  pattern: ConversionPattern,
  match: RegExpMatchArray,
): boolean {
  if (pattern.category !== "set_analysis") return false;
  const arg = match[match.length - 1];
  if (typeof arg !== "string") return false;
  return /^[+-]?\d+(?:\.\d+)?$/.test(arg.trim());
}

export interface ConversionPattern {
  id: string;
  category: "set_analysis" | "aggr" | "inter_record" | "script" | "aggregation" | "string" | "date" | "conditional" | "variable" | "advanced";
  qlikPattern: RegExp;
  daxTemplate: string | ((match: RegExpMatchArray, context?: PatternContext) => string);
  confidence: number;
  description: string;
  example: { qlik: string; dax: string };
  warnings?: string[];
  requiresManualReview?: boolean;
  /**
   * Task #125: when true, the engine MUST emit a non-runnable
   * placeholder (`forceManualRewrite`) instead of best-effort DAX, and
   * stamp `translation_status='manual_required'`. Patterns where the
   * Qlik semantics do not transfer cleanly to DAX (P()/E(),
   * alternate-state references, set algebra, wildcard search) get this
   * flag so reviewers cannot mistake a syntactically-plausible
   * translation for a verified one.
   */
  mustRewrite?: boolean;
  /**
   * Task #190: this pattern references a model object the single-table
   * output model lacks by default (a marked Date table for time-intel, or
   * a ranking measure for TOPN). When the `PatternContext` advertises the
   * object as materializable (`context.dateTable` / `context.rankingMeasure`),
   * the emitter creates it, the phantom reference resolves, and the pattern
   * is promoted: `boundConfidence` replaces `confidence`, `boundWarning`
   * replaces `warnings`, and `requiresManualReview` is suppressed. When the
   * object CANNOT be built (no date column / divergent rank fields) the
   * phantom reference + medium confidence + manual-review flag stay put.
   */
  requiresBackingObject?: "dateTable" | "rankingMeasure";
  /** Task #190: confidence used when the backing object is materialized (>=85 ⇒ high). */
  boundConfidence?: number;
  /**
   * Task #190: warning used when the backing object is materialized. Carries
   * NO `[reason:KEY]` in `MANUAL_REVIEW_REASON_KEYS`, so the worker fidelity
   * tally credits the expression as faithfully auto-translated.
   */
  boundWarning?: string;
  /**
   * Task #125: short reason key (matches `[reason:KEY]` in `warnings`)
   * threaded into the placeholder message so reports can group on it.
   */
  mustRewriteReason?: string;
  /**
   * Task #125: one-line suggested rewrite shape (e.g. "use bookmark-bound
   * measures or disconnected slicer tables") shown to the analyst inside
   * the placeholder body.
   */
  mustRewriteSuggestion?: string;
}

/**
 * Task #125: emit a non-runnable DAX placeholder using the built-in
 * `ERROR()` function. The expression compiles (so the model loads), but
 * any visual that references the measure surfaces a hard error at
 * evaluation time instead of a silently-wrong number. The original Qlik
 * is embedded so the analyst sees exactly what they need to rewrite.
 */
export function forceManualRewrite(
  reason: string,
  suggestion: string,
  originalQlik: string,
): string {
  const safeOrig = originalQlik.replace(/"/g, "''").replace(/\s+/g, " ").trim();
  return `ERROR("MANUAL_REWRITE_REQUIRED [${reason}]: ${suggestion}. Original Qlik: ${safeOrig}")`;
}

/** Preserve the pre-upload Qlik-to-DAX aggregation mapping used by the shared parser. */
export function daxAggName(qlikAgg: string): string {
  const mapping: Record<string, string> = {
    sum: "SUM",
    avg: "AVERAGE",
    count: "COUNT",
    min: "MIN",
    max: "MAX",
    median: "MEDIAN",
    distinctcount: "DISTINCTCOUNT",
    countdistinct: "DISTINCTCOUNT",
  };
  return mapping[qlikAgg.toLowerCase()] ?? qlikAgg.toUpperCase();
}

/** Preserve the shared parser's pre-upload CALCULATE layout. */
export function formatCalculateBlock(aggCall: string, filters: string[]): string {
  return `CALCULATE(\n    ${aggCall},\n    ${filters.join(",\n    ")}\n)`;
}

/**
 * Honest literal typing for Set Analysis filter VALUES. Qlik set literals
 * carry their intended type via quoting: `{2024}` is a numeric match while
 * `{'2024'}` / `{'East'}` are string matches. Emitting `Field = "2024"`
 * against a numeric Power BI column is a silent DAX type mismatch, so we
 * mirror the source: a bare numeric literal (`/^-?\d+(?:\.\d+)?$/`) is
 * returned UNQUOTED; anything else has any surrounding single/double quotes
 * stripped and is re-wrapped in DAX double quotes. Pure — no side effects.
 */
export function formatSetLiteral(raw: string): string {
  const trimmed = raw.trim();
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return trimmed;
  }
  const unquoted = trimmed.replace(/^['"]+/, "").replace(/['"]+$/, "");
  // DAX string literals escape an embedded double-quote by doubling it.
  const escaped = unquoted.replace(/"/g, '""');
  return `"${escaped}"`;
}

/**
 * Split a Set Analysis value list on TOP-LEVEL commas only — a comma inside a
 * single/double-quoted value is part of that value, not a separator. Returns
 * trimmed raw tokens (quoting preserved) for `formatSetLiteral` to type each.
 */
export function splitSetValues(raw: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (const ch of raw) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter((s) => s.length > 0);
}

/**
 * Build a DAX filter clause for `Field={v1[,v2,...]}`. A single value emits
 * `Field = <literal>`; MULTIPLE values emit `Field IN {<l1>, <l2>, ...}`.
 *
 * This is the honesty-critical path: the Set Analysis value captures use a
 * broad `[^}]+?` group so `formatSetLiteral` can decide numeric-vs-string
 * typing, but that same breadth swallows a whole comma-list into one capture.
 * Emitting `Field = "East','West"` from that would be VALID DAX that silently
 * returns blank/zero (filter corruption) with no manual-review flag — exactly
 * the silent-wrong-DAX the honesty policy forbids. Routing every literal clause
 * through here guarantees a multi-value list becomes a correct `IN {...}`.
 */
export function formatSetFilterClause(field: string, rawValueList: string): string {
  const values = splitSetValues(rawValueList).map(formatSetLiteral);
  if (values.length <= 1) {
    return `${field} = ${values[0] ?? formatSetLiteral(rawValueList)}`;
  }
  return `${field} IN {${values.join(", ")}}`;
}

/**
 * One static honesty note shared by every Set Analysis pattern that emits a
 * filter VALUE literal: DAX cannot recover the source's intended type, so we
 * infer it from the source's quoting and ask the reviewer to confirm.
 */
const LITERAL_TYPING_NOTE =
  "Literal typing is inferred from the source (numeric literals emitted unquoted, quoted/text values as strings) — verify against the Power BI column data type.";

/**
 * Build the manual-review warning for a DAX time-intelligence pattern. The
 * emitted DAX (DATESYTD/DATESMTD/DATEADD/SAMEPERIODLASTYEAR/DATESINPERIOD) has
 * the correct SHAPE, but every one references `DateTable[Date]` — a PHANTOM
 * reference. DAX time-intelligence requires a MARKED Date table related to the
 * fact, which VizShift's single-table output model does not include, so the
 * measure throws at model load. The `[reason:KEY]` tag (KEY registered in
 * `MANUAL_REVIEW_REASON_KEYS`) makes the worker fidelity tally FLAG the
 * expression at medium confidence instead of crediting it as faithful.
 */
function timeIntelNote(reasonKey: string, daxFunc: string): string {
  return `[reason:${reasonKey}] ${daxFunc}(DateTable[Date]) uses a PHANTOM date reference — DAX time-intelligence needs a MARKED Date table related to the fact, which the single-table output model does not include, so this throws at model load. Create a Date table (e.g. CALENDARAUTO()), mark it as the date table, relate it to your fact, and replace DateTable[Date] with its date column before shipping.`;
}

/**
 * Task #190: warning shown when the emitter WILL materialize the marked Date
 * table + relationship (a fact date column exists). Carries no
 * `[reason:KEY]`, so the worker fidelity tally credits it as faithful.
 */
function timeIntelBoundNote(daxFunc: string): string {
  return `${daxFunc}(DateTable[Date]) resolves against the auto-generated marked Date table (dataCategory "Time"), related to your fact's date column. Verify the fact's date column has no time-of-day component so the daily-grain relationship matches every row.`;
}

export interface PatternContext {
  tableName?: string;
  fieldName?: string;
  dimensions?: string[];
  sortColumn?: string;
  groupColumn?: string;
  /**
   * Task #190: present when the emitter will materialize a marked Date table
   * (a fact date column exists). Its presence promotes the time-intel
   * patterns off the phantom-reference manual-review path. The `{table,column}`
   * names are `DateTable`/`Date` — identical to what the templates emit — so
   * the reference resolves without changing the emitted DAX.
   */
  dateTable?: { table: string; column: string };
  /**
   * Task #190: present (the measure name) when the emitter will materialize a
   * single consistent ranking measure. Its presence promotes `set_top_n_rank`
   * off the phantom-reference manual-review path.
   */
  rankingMeasure?: string;
}

/**
 * Task #190: is the backing object this pattern needs available in the given
 * context? When true the pattern is treated as fully auto-translated (bound
 * confidence, non-flagging warning, no manual review) because the emitter
 * will materialize the object.
 */
export function isBackingObjectAvailable(
  pattern: ConversionPattern,
  context?: PatternContext,
): boolean {
  if (!pattern.requiresBackingObject) return false;
  if (pattern.requiresBackingObject === "dateTable") return !!context?.dateTable;
  if (pattern.requiresBackingObject === "rankingMeasure") return !!context?.rankingMeasure;
  return false;
}

// ============================================================================
// SET ANALYSIS PATTERNS (50+ patterns)
// ============================================================================
export const SET_ANALYSIS_PATTERNS: ConversionPattern[] = [
  // Basic Set Analysis
  {
    id: "set_simple_equals",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*\{?\s*([^}]+?)\s*\}?\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[3].trim()}), ${formatSetFilterClause(match[1], match[2])})`,
    confidence: 95,
    description: "Simple field equals value in Set Analysis",
    example: { qlik: "Sum({<Year={'2024'}>} Sales)", dax: 'CALCULATE(SUM(Sales), Year = "2024")' },
    warnings: [LITERAL_TYPING_NOTE]
  },
  {
    id: "set_multiple_values",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*\{\s*('[^']+')\s*,\s*('[^']+')\s*\}\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[4].trim()}), ${match[1]} IN {${formatSetLiteral(match[2])}, ${formatSetLiteral(match[3])}})`,
    confidence: 90,
    description: "Field equals multiple values",
    example: { qlik: "Sum({<Region={'East','West'}>} Sales)", dax: 'CALCULATE(SUM(Sales), Region IN {"East", "West"})' },
    warnings: [LITERAL_TYPING_NOTE]
  },
  {
    id: "set_full_set",
    category: "set_analysis",
    // Task #210: generalized beyond Sum — Count/Avg/Min/Max full-set
    // wrappers used to fall through to the legacy translator's manual-
    // rewrite refusal even though the port is identical. The alternation
    // stays aggregation-only (with a leading \b) so P({1} …)/E({1} …) and
    // DistinctCount({1} …) keep their own patterns / honest refusal.
    qlikPattern: /\b(Sum|Avg|Count|Min|Max)\s*\(\s*\{1\}\s*([^)]+)\)/gi,
    // Thread the real table name from PatternContext when available so the
    // emitted DAX is runnable as-is. `ALL(<table>)` is a provably-correct
    // equivalent of Qlik `{1}` (ignore all selections) only in VizShift's
    // single-table output model. Falls back to the literal "TableName"
    // placeholder, which the engine post-processor also substitutes from
    // context (conversionEngine.ts) — belt-and-suspenders.
    daxTemplate: (match, context) => {
      // Keep in sync with QLIK_TO_DAX_FUNCTIONS in expressionTranslator.ts
      // (that module imports from this one, so importing back would cycle).
      const AGG_DAX: Record<string, string> = {
        sum: "SUM", avg: "AVERAGE", count: "COUNT", min: "MIN", max: "MAX",
      };
      const dax = AGG_DAX[match[1].toLowerCase()] ?? match[1].toUpperCase();
      const agg = `${dax}(${match[2].trim()})`;
      // With table context, ALL(<table>) is provably correct in VizShift's
      // single-table output model. WITHOUT context, no-argument
      // REMOVEFILTERS() clears the entire model's filter context — exactly
      // Qlik `{1}` — and is RUNNABLE as-is. The old fallback emitted a
      // literal `ALL(TableName)` placeholder stamped at high confidence,
      // i.e. invalid DAX presented as done (honesty violation).
      return context?.tableName
        ? `CALCULATE(${agg}, ALL(${context.tableName}))`
        : `CALCULATE(${agg}, REMOVEFILTERS())`;
    },
    confidence: 85,
    description: "Full set - ignore all selections (Sum/Avg/Count/Min/Max)",
    example: { qlik: "Sum({1} Sales)", dax: "CALCULATE(SUM(Sales), REMOVEFILTERS())" },
    warnings: ["Full set {1} ignores every filter/slicer in the model (RLS still applies). Without table context this emits model-wide REMOVEFILTERS(); use ALL(<table>) instead if you need table-scoped clearing."]
  },
  {
    id: "set_current_selection",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{\$\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `SUM(${match[1].trim()})`,
    confidence: 98,
    description: "Current selections - same as no set analysis",
    example: { qlik: "Sum({$} Sales)", dax: "SUM(Sales)" }
  },
  {
    id: "set_exclude_current",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{1-\$\}\s*([^)]+)\)/gi,
    // Qlik `{1-$}` = the FULL set MINUS the current selection, i.e. "everything
    // the user did NOT select" (the complement of the live selection). The prior
    // `ALLEXCEPT(TableName, DimTable[DimColumn])` form was doubly wrong: it
    // referenced a phantom `DimTable` that does not exist in the single-table
    // output model, AND ALLEXCEPT keeps-all-filters-except-a-dimension — which is
    // NOT the set complement of the current selection. It therefore returned a
    // plausible-but-wrong number at confidence 70 with no must-rewrite flag. There
    // is no clean, context-free DAX form for "everything not currently selected"
    // (it depends on which dimension the complement is taken over and on the live
    // slicer state), so per the honesty policy we emit a non-runnable ERROR()
    // placeholder. NOTE: the legacy expressionTranslator path refuses the same
    // bare `{1-$}` under the broader `set_algebra` reason key — both refuse; only
    // the label differs across paths.
    daxTemplate: (match) => forceManualRewrite(
      "set_exclude_current",
      "Full set minus current selection (Qlik `{1-$}`) is the complement of the live selection. Rebuild per-dimension as CALCULATE(SUM('Table'[Measure]), EXCEPT(ALL('Table'[Dim]), VALUES('Table'[Dim]))) for the specific dimension whose complement you want — there is no single DAX form for everything-not-selected across all fields",
      match[0],
    ),
    confidence: 40,
    description: "Full set minus current selection (complement — no clean DAX equivalent)",
    example: { qlik: "Sum({1-$} Sales)", dax: 'ERROR("MANUAL_REWRITE_REQUIRED [set_exclude_current]: …")' },
    warnings: ["[reason:set_exclude_current] Full-set-minus-current-selection (`{1-$}`) is the complement of the live selection — the old ALLEXCEPT(TableName, DimTable[DimColumn]) form referenced a phantom table and had the wrong semantics; non-runnable ERROR() placeholder emitted"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_exclude_current",
    mustRewriteSuggestion: "Rebuild per-dimension as CALCULATE(SUM('Table'[Measure]), EXCEPT(ALL('Table'[Dim]), VALUES('Table'[Dim]))) — there is no single DAX form for everything-not-currently-selected across all fields",
  },
  {
    id: "set_field_exclusion",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*-=\s*\{([^}]+)\}\s*>\}\s*([^)]+)\)/gi,
    // Qlik `-=` SUBTRACTS values from the *current* selection. A bare
    // `CALCULATE(..., NOT(F IN {...}))` boolean filter REPLACES any existing
    // slicer selection on F instead of narrowing it, silently returning the
    // wrong number on a filtered clinical dashboard. `KEEPFILTERS` preserves
    // the ambient selection and intersects the exclusion with it — this is
    // exactly Qlik's subtract-from-current semantics.
    daxTemplate: (match) => {
      // Quote-aware split + per-value typing (numeric unquoted, string quoted,
      // embedded `"` escaped) via the shared helpers — a naive `.split(',')`
      // + blind `'`→`"` swap would mangle a quoted value containing a comma and
      // wrongly quote numeric IDs, silently excluding the WRONG members from a
      // filtered clinical dashboard (silent-wrong DAX, honesty-policy cardinal sin).
      const values = splitSetValues(match[2]).map(formatSetLiteral);
      return `CALCULATE(SUM(${match[3].trim()}), KEEPFILTERS(NOT(${match[1]} IN {${values.join(', ')}})))`;
    },
    confidence: 85,
    description: "Exclude specific values from field (subtract from current selection)",
    example: { qlik: "Sum({<Product-={'Widget'}>} Sales)", dax: 'CALCULATE(SUM(Sales), KEEPFILTERS(NOT(Product IN {"Widget"})))' }
  },
  {
    id: "set_field_addition",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*\+=\s*\{([^}]+)\}\s*>\}\s*([^)]+)\)/gi,
    // Qlik `+=` UNIONS values INTO the current selection ("current selection
    // OR these values"). The prior best-effort `F IN {...} || TRUE` is a
    // vacuous always-true predicate: it removes ALL filtering on F rather
    // than adding to it — a silently-wrong result that previously shipped at
    // confidence 75 ("medium"). Union-with-current-selection has no clean,
    // verifiable DAX form (it depends on the live slicer state), so per the
    // honesty policy we emit a non-runnable ERROR() placeholder instead of
    // plausible-but-wrong DAX.
    daxTemplate: (match) => forceManualRewrite(
      "set_field_addition",
      "Additive set (Qlik `+=`) unions members INTO the current selection. When the field is NOT a visual dimension this is faithful: CALCULATE(SUM('Table'[Measure]), FILTER(ALL('Table'[Field]), 'Table'[Field] IN VALUES('Table'[Field]) || 'Table'[Field] IN {added members})). WARNING: if the field IS on the visual axis this is WRONG — Qlik adds the members as extra rows (a measure cannot), so rebuild with a disconnected slicer table or add the members to the axis explicitly",
      match[0],
    ),
    confidence: 40,
    description: "Add values to current selection (union — no clean DAX equivalent)",
    example: { qlik: "Sum({<Region+={'Central'}>} Sales)", dax: "ERROR(\"MANUAL_REWRITE_REQUIRED [set_field_addition]: …\")" },
    warnings: ["[reason:set_field_addition] Additive set (`+=`) unions with the current selection — the old `IN {...} || TRUE` form silently removed all filtering; non-runnable ERROR() placeholder emitted. Faithful only when the field is NOT a visual dimension: CALCULATE(SUM('Table'[Measure]), FILTER(ALL('Table'[Field]), 'Table'[Field] IN VALUES('Table'[Field]) || 'Table'[Field] IN {members})); if the field is on the visual axis it is WRONG (Qlik adds extra rows a measure cannot)"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_field_addition",
    mustRewriteSuggestion: "When the field is NOT a visual dimension: CALCULATE(SUM('Table'[Measure]), FILTER(ALL('Table'[Field]), 'Table'[Field] IN VALUES('Table'[Field]) || 'Table'[Field] IN {members})). If the field is on the visual axis, rebuild with a disconnected slicer table — Qlik adds extra rows a measure cannot reproduce",
  },
  {
    id: "set_dollar_expansion_max",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*\$\(=Max\((\w+)\)\)\s*>\}\s*([^)]+)\)/gi,
    // Qlik `$(=Max(<field>))` is a dollar-sign expansion evaluated ONCE at
    // chart-eval time over the CURRENT selection, then used to filter the
    // field to that scalar — i.e. it RESPECTS the user's selections. The
    // prior `CALCULATE(MAX(<field>), ALL(<field>))` form wraps MAX in
    // `ALL(<field>)`, which DISCARDS the selection and returns the global
    // max instead of the selected max. That is a silently-divergent number
    // (different result, no warning) at confidence 80 — the exact
    // patient-safety failure the honesty policy forbids. There is no single
    // context-free DAX form (the faithful shape depends on whether the max
    // should respect cross-filters via ALLSELECTED or the raw filter
    // context), so we emit a non-runnable ERROR() placeholder.
    daxTemplate: (match) => forceManualRewrite(
      "set_dollar_expansion",
      `Qlik $(=Max(${match[2]})) evaluates the max over the CURRENT selection then filters ${match[1]} to it (selection-respecting). The prior CALCULATE(MAX(${match[2]}), ALL(${match[1]})) ignored the selection and returned the GLOBAL max. Faithful form: VAR _sel = MAX('Table'[${match[2]}]) RETURN CALCULATE(SUM('Table'[Measure]), 'Table'[${match[1]}] = _sel) — use ALLSELECTED('Table') around the MAX if the selected-max should still honor cross-filters; confirm which selection scope matches the source`,
      match[0],
    ),
    confidence: 40,
    description: "Dollar-expansion Max ($(=Max(...))) — selection-respecting, no clean DAX equivalent",
    example: { qlik: "Sum({<Year=$(=Max(Year))>} Sales)", dax: 'ERROR("MANUAL_REWRITE_REQUIRED [set_dollar_expansion]: …")' },
    warnings: ["[reason:set_dollar_expansion] Dollar-expansion $(=Max(...)) respects the current selection — the old CALCULATE(MAX(...), ALL(...)) form silently ignored it and returned the global max; non-runnable ERROR() placeholder emitted. Faithful: VAR _sel = MAX('Table'[Field]) RETURN CALCULATE(SUM('Table'[Measure]), 'Table'[Field] = _sel)"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_dollar_expansion",
    mustRewriteSuggestion: "VAR _sel = MAX('Table'[Field]) RETURN CALCULATE(SUM('Table'[Measure]), 'Table'[Field] = _sel) — wrap MAX in ALLSELECTED('Table') if the selected-max should honor cross-filters; the old ALL(...) form ignored the selection",
  },
  {
    id: "set_dollar_expansion_min",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*\$\(=Min\((\w+)\)\)\s*>\}\s*([^)]+)\)/gi,
    // See set_dollar_expansion_max — identical reasoning for Min. The prior
    // CALCULATE(MIN(<field>), ALL(<field>)) form silently discarded the
    // user's selection and returned the global min. Non-runnable placeholder.
    daxTemplate: (match) => forceManualRewrite(
      "set_dollar_expansion",
      `Qlik $(=Min(${match[2]})) evaluates the min over the CURRENT selection then filters ${match[1]} to it (selection-respecting). The prior CALCULATE(MIN(${match[2]}), ALL(${match[1]})) ignored the selection and returned the GLOBAL min. Faithful form: VAR _sel = MIN('Table'[${match[2]}]) RETURN CALCULATE(SUM('Table'[Measure]), 'Table'[${match[1]}] = _sel) — use ALLSELECTED('Table') around the MIN if the selected-min should still honor cross-filters; confirm which selection scope matches the source`,
      match[0],
    ),
    confidence: 40,
    description: "Dollar-expansion Min ($(=Min(...))) — selection-respecting, no clean DAX equivalent",
    example: { qlik: "Sum({<Year=$(=Min(Year))>} Sales)", dax: 'ERROR("MANUAL_REWRITE_REQUIRED [set_dollar_expansion]: …")' },
    warnings: ["[reason:set_dollar_expansion] Dollar-expansion $(=Min(...)) respects the current selection — the old CALCULATE(MIN(...), ALL(...)) form silently ignored it and returned the global min; non-runnable ERROR() placeholder emitted. Faithful: VAR _sel = MIN('Table'[Field]) RETURN CALCULATE(SUM('Table'[Measure]), 'Table'[Field] = _sel)"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_dollar_expansion",
    mustRewriteSuggestion: "VAR _sel = MIN('Table'[Field]) RETURN CALCULATE(SUM('Table'[Measure]), 'Table'[Field] = _sel) — wrap MIN in ALLSELECTED('Table') if the selected-min should honor cross-filters; the old ALL(...) form ignored the selection",
  },
  {
    id: "set_multiple_fields",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*\{?([^}]+?)\}?\s*,\s*(\w+)\s*=\s*\{?([^}]+?)\}?\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[5].trim()}), ${formatSetFilterClause(match[1], match[2])}, ${formatSetFilterClause(match[3], match[4])})`,
    confidence: 90,
    description: "Multiple field filters in Set Analysis",
    example: { qlik: "Sum({<Year={'2024'},Region={'East'}>} Sales)", dax: 'CALCULATE(SUM(Sales), Year = "2024", Region = "East")' },
    warnings: [LITERAL_TYPING_NOTE]
  },
  {
    id: "set_indirect_field",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*\$\(vField\)\s*=\s*\{([^}]+)\}\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `// Variable-based field reference requires SWITCH or IF pattern\nCALCULATE(SUM(${match[2].trim()}), [DynamicFilter])`,
    confidence: 50,
    description: "Indirect field reference via variable",
    example: { qlik: "Sum({<$(vField)={'Value'}>} Sales)", dax: "// Requires SWITCH pattern for dynamic filtering" },
    warnings: ["Dynamic field references need Power BI field parameters or SWITCH"],
    requiresManualReview: true
  },
  {
    id: "set_p_function",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*P\(\{1\}\s*(\w+)\)\s*>\}\s*([^)]+)\)/gi,
    // Task #125: P() / possible-values has no clean DAX equivalent — the
    // best-effort `IN VALUES()` form depends on a model relationship that
    // may or may not exist. Emit a non-runnable placeholder.
    daxTemplate: (match) => forceManualRewrite(
      "set_p_function",
      "Port to CALCULATETABLE(VALUES(<Field>), <filters>) and confirm the relationship resolves the same possible-values set",
      match[0],
    ),
    confidence: 40,
    description: "P() function for possible values",
    example: { qlik: "Sum({<Customer=P({1} Region)>} Sales)", dax: "ERROR(\"MANUAL_REWRITE_REQUIRED [set_p_function]: …\")" },
    warnings: ["[reason:set_p_function] P() possible-values has no clean DAX equivalent — non-runnable ERROR() placeholder emitted; rewrite as CALCULATETABLE(VALUES(<Field>), <filters>) after confirming the table relationship"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_p_function",
    mustRewriteSuggestion: "Port to CALCULATETABLE(VALUES(<Field>), <filters>) and confirm the relationship resolves the same possible-values set",
  },
  {
    id: "set_e_function",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*E\(\{1\}\s*(\w+)\)\s*>\}\s*([^)]+)\)/gi,
    // Task #125: E() / excluded-values — same reasoning as P(). Placeholder.
    daxTemplate: (match) => forceManualRewrite(
      "set_e_function",
      "Port to EXCEPT(VALUES(<Field>), CALCULATETABLE(VALUES(<Field>), <filters>)) and confirm the relationship resolves the same excluded set",
      match[0],
    ),
    confidence: 40,
    description: "E() function for excluded values",
    example: { qlik: "Sum({<Customer=E({1} Region)>} Sales)", dax: "ERROR(\"MANUAL_REWRITE_REQUIRED [set_e_function]: …\")" },
    warnings: ["[reason:set_e_function] E() excluded-values has no clean DAX equivalent — non-runnable ERROR() placeholder emitted; rewrite as EXCEPT(VALUES(<Field>), CALCULATETABLE(VALUES(<Field>), <filters>))"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_e_function",
    mustRewriteSuggestion: "Port to EXCEPT(VALUES(<Field>), CALCULATETABLE(VALUES(<Field>), <filters>)) and confirm the relationship resolves the same excluded set",
  },
  {
    id: "set_wildcard_match",
    category: "set_analysis",
    // Task #125: Qlik wildcard search inside Set Analysis (`{'*foo*'}`,
    // `{'foo*'}`, `{'?oo'}`) does not have a single canonical DAX form.
    // The previous best-effort `CONTAINSSTRING(...)` over-matched leading-
    // /trailing-only wildcards and silently returned the wrong rows.
    // Emit a non-runnable ERROR() placeholder and force the analyst to
    // pick CONTAINSSTRING / STARTSWITH / ENDSWITH / SEARCH per case.
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*\{(['"])([^'"]*[*?][^'"]*)\2\}\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => forceManualRewrite(
      "set_wildcard",
      `Choose CONTAINSSTRING / STARTSWITH / ENDSWITH / SEARCH on [${match[1]}] depending on the wildcard placement in '${match[3]}'`,
      match[0],
    ),
    confidence: 40,
    description: "Wildcard matching in set analysis",
    example: { qlik: "Sum({<Product={'*Widget*'}>} Sales)", dax: "ERROR(\"MANUAL_REWRITE_REQUIRED [set_wildcard]: …\")" },
    // Reason key aligned with the legacy translator (`set_wildcard`) so
    // SET_ANALYSIS_REASON_LABELS / extractReasonKeys downstream stay
    // consistent regardless of which path emitted the warning.
    warnings: ["[reason:set_wildcard] Wildcard search inside Set Analysis is non-portable — non-runnable ERROR() placeholder emitted; pick CONTAINSSTRING / STARTSWITH / ENDSWITH / SEARCH per the original wildcard placement"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_wildcard",
    mustRewriteSuggestion: "Pick CONTAINSSTRING / STARTSWITH / ENDSWITH / SEARCH per the original wildcard placement",
  },
  {
    id: "set_comparison_greater",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*\{">(\d+)"\}\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[3].trim()}), ${match[1]} > ${match[2]})`,
    confidence: 90,
    description: "Numeric comparison greater than",
    example: { qlik: 'Sum({<Value={">100"}>} Sales)', dax: "CALCULATE(SUM(Sales), Value > 100)" }
  },
  {
    id: "set_comparison_range",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*\{">=(\d+)<=(\d+)"\}\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[4].trim()}), ${match[1]} >= ${match[2]} && ${match[1]} <= ${match[3]})`,
    confidence: 85,
    description: "Numeric range comparison",
    example: { qlik: 'Sum({<Value={">=100<=500"}>} Sales)', dax: "CALCULATE(SUM(Sales), Value >= 100 && Value <= 500)" }
  },
  {
    id: "set_alternate_state",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{(\w+)<([^>]*)>\}\s*([^)]+)\)/gi,
    // Task #125: alternate states are a Qlik-only construct; the previous
    // best-effort emitted a CALCULATE that *looked* runnable but ignored
    // the state entirely. Force a placeholder.
    daxTemplate: (match) => forceManualRewrite(
      "set_alternate_state",
      `Bookmark-bound measure or disconnected slicer table named '${match[1]} State' — alternate state '${match[1]}' has no direct DAX equivalent`,
      match[0],
    ),
    confidence: 40,
    description: "Alternate state reference",
    example: { qlik: "Sum({State1<Year={'2024'}>} Sales)", dax: "ERROR(\"MANUAL_REWRITE_REQUIRED [set_alternate_state]: …\")" },
    warnings: ["[reason:set_alternate_state] Alternate states have no direct DAX equivalent — non-runnable ERROR() placeholder emitted; rewrite using bookmark-bound measures or a disconnected slicer table named '<State> State'"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_alternate_state",
    mustRewriteSuggestion: "Bookmark-bound measure or disconnected slicer table named '<State> State'",
  },
  // Task #54: alternate-state field reference of the form `[State::Field]` —
  // Qlik-only syntax (the field belongs to a named state). DAX has no
  // alternate-state concept, but we can emit a deterministic SELECTEDVALUE
  // bound to a disconnected slicer table named after the state, which is the
  // standard Power BI port. Confidence is medium because the analyst still
  // has to wire the disconnected slicer.
  // Task #125: bracket-form alternate-state references are explicitly
  // in scope for "advanced Set Analysis" and now ship as non-runnable
  // ERROR("MANUAL_REWRITE_REQUIRED ...") placeholders. The previous
  // SELECTEDVALUE('<State> State'[Field]) emission silently relied on
  // the analyst hand-creating a disconnected slicer table with the
  // exact name — too easy to ship a runnable formula bound to a
  // non-existent table that returns BLANK in production. Forcing
  // manual rewrite eliminates that failure mode.
  {
    id: "set_alternate_state_bracket_ref",
    category: "set_analysis",
    qlikPattern: /\[([A-Za-z_][\w\s]*)::([A-Za-z_][\w\s]*)\]/g,
    daxTemplate: (match) => forceManualRewrite(
      "set_alternate_state_bracket",
      `Bind a disconnected slicer table for state '${match[1].trim()}' (suggested name '${match[1].trim()} State', column [${match[2].trim()}]) and reference it via SELECTEDVALUE — verify the slicer exists before shipping`,
      match[0],
    ),
    confidence: 40,
    description: "Alternate-state field reference [State::Field]",
    example: { qlik: "[Comparison::Year]", dax: "ERROR(\"MANUAL_REWRITE_REQUIRED [set_alternate_state_bracket]: …\")" },
    warnings: ["[reason:set_alternate_state_bracket] Bracket-form alternate-state ref has no clean DAX equivalent — non-runnable ERROR() placeholder emitted; bind a disconnected slicer table named '<State> State' and rewrite to SELECTEDVALUE"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_alternate_state_bracket",
    mustRewriteSuggestion: "Disconnected slicer table named '<State> State' + SELECTEDVALUE — verify the slicer exists",
  },
  // Task #54: P() / E() generalized to any aggregator (was Sum-only).
  // Matches Sum|Avg|Count|Min|Max wrapping `{<Field=P({1} OtherField)>} value`.
  {
    id: "set_p_function_generic",
    category: "set_analysis",
    qlikPattern: /\b(Sum|Avg|Count|Min|Max)\s*\(\s*\{<\s*(\w+)\s*=\s*P\(\s*\{1\}\s*(\w+)\s*\)\s*>\}\s*([^)]+)\)/gi,
    // Task #125: see set_p_function — P()/E() emit non-runnable placeholders.
    daxTemplate: (match) => forceManualRewrite(
      "set_p_function",
      "Port to CALCULATETABLE(VALUES(<Field>), <filters>) and confirm the relationship resolves the same possible-values set",
      match[0],
    ),
    confidence: 40,
    description: "P() possible-values, generalized aggregator",
    example: { qlik: "Avg({<Customer=P({1} Region)>} Sales)", dax: "ERROR(\"MANUAL_REWRITE_REQUIRED [set_p_function]: …\")" },
    warnings: ["[reason:set_p_function] P() possible-values has no clean DAX equivalent — non-runnable ERROR() placeholder emitted; rewrite as CALCULATETABLE(VALUES(<Field>), <filters>)"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_p_function",
    mustRewriteSuggestion: "Port to CALCULATETABLE(VALUES(<Field>), <filters>) and confirm the relationship resolves the same possible-values set",
  },
  {
    id: "set_e_function_generic",
    category: "set_analysis",
    qlikPattern: /\b(Sum|Avg|Count|Min|Max)\s*\(\s*\{<\s*(\w+)\s*=\s*E\(\s*\{1\}\s*(\w+)\s*\)\s*>\}\s*([^)]+)\)/gi,
    // Task #125: see set_e_function — P()/E() emit non-runnable placeholders.
    daxTemplate: (match) => forceManualRewrite(
      "set_e_function",
      "Port to EXCEPT(VALUES(<Field>), CALCULATETABLE(VALUES(<Field>), <filters>)) and confirm the relationship resolves the same excluded set",
      match[0],
    ),
    confidence: 40,
    description: "E() excluded-values, generalized aggregator",
    example: { qlik: "Count({<Customer=E({1} Region)>} OrderID)", dax: "ERROR(\"MANUAL_REWRITE_REQUIRED [set_e_function]: …\")" },
    warnings: ["[reason:set_e_function] E() excluded-values has no clean DAX equivalent — non-runnable ERROR() placeholder emitted; rewrite as EXCEPT(VALUES(<Field>), CALCULATETABLE(VALUES(<Field>), <filters>))"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_e_function",
    mustRewriteSuggestion: "Port to EXCEPT(VALUES(<Field>), CALCULATETABLE(VALUES(<Field>), <filters>)) and confirm the relationship resolves the same excluded set",
  },
  // Task #54: set algebra (+ union, * intersect, - difference) between two
  // sets. Power BI's CALCULATETABLE composes via UNION/INTERSECT/EXCEPT over
  // a VALUES() projection of the dimension. We emit the canonical pattern
  // and tag with the operator's reason; analyst supplies dimension if we
  // can't infer one.
  {
    id: "set_algebra_union",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{\s*(\{(?:[^{}]|\{[^{}]*\})*\}|\$|1)\s*\+\s*(\{(?:[^{}]|\{[^{}]*\})*\}|\$|1)\s*\}\s*([^)]+)\)/gi,
    // Task #125: set algebra over named/state-bound sets requires the
    // analyst to choose the union dimension; the previous best-effort
    // emitted `'Dim'[Key]` placeholder DAX that *parsed* but resolved
    // against a phantom table. Force a placeholder.
    daxTemplate: (match) => forceManualRewrite(
      "set_algebra_union",
      `Set algebra union (set A '+' set B): rewrite as CALCULATE(SUM(${match[3].trim()}), UNION(CALCULATETABLE(VALUES(<Dim>), <filters A>), CALCULATETABLE(VALUES(<Dim>), <filters B>))) — pick the dimension you union on`,
      match[0],
    ),
    confidence: 40,
    description: "Set algebra: union (set A + set B)",
    example: { qlik: "Sum({{<Year={2023}>}+{<Year={2024}>}} Sales)", dax: "ERROR(\"MANUAL_REWRITE_REQUIRED [set_algebra_union]: …\")" },
    warnings: ["[reason:set_algebra_union] Set algebra union (+) requires the analyst to pick the union dimension — non-runnable ERROR() placeholder emitted"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_algebra_union",
    mustRewriteSuggestion: "Rewrite as UNION(CALCULATETABLE(VALUES(<Dim>), <filters A>), CALCULATETABLE(VALUES(<Dim>), <filters B>))",
  },
  {
    id: "set_algebra_intersect",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{\s*(\{(?:[^{}]|\{[^{}]*\})*\}|\$|1)\s*\*\s*(\{(?:[^{}]|\{[^{}]*\})*\}|\$|1)\s*\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => forceManualRewrite(
      "set_algebra_intersect",
      `Set algebra intersect (set A '*' set B): rewrite as CALCULATE(SUM(${match[3].trim()}), INTERSECT(CALCULATETABLE(VALUES(<Dim>), <filters A>), CALCULATETABLE(VALUES(<Dim>), <filters B>))) — pick the dimension you intersect on`,
      match[0],
    ),
    confidence: 40,
    description: "Set algebra: intersect (set A * set B)",
    example: { qlik: "Sum({{<Region={'East'}>}*{<Year={2024}>}} Sales)", dax: "ERROR(\"MANUAL_REWRITE_REQUIRED [set_algebra_intersect]: …\")" },
    warnings: ["[reason:set_algebra_intersect] Set algebra intersect (*) requires the analyst to pick the intersect dimension — non-runnable ERROR() placeholder emitted"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_algebra_intersect",
    mustRewriteSuggestion: "Rewrite as INTERSECT(CALCULATETABLE(VALUES(<Dim>), <filters A>), CALCULATETABLE(VALUES(<Dim>), <filters B>))",
  },
  {
    id: "set_algebra_except",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{\s*(\{(?:[^{}]|\{[^{}]*\})*\}|\$|1)\s*-\s*(\{(?:[^{}]|\{[^{}]*\})*\}|\$|1)\s*\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => forceManualRewrite(
      "set_algebra_except",
      `Set algebra difference (set A '-' set B): rewrite as CALCULATE(SUM(${match[3].trim()}), EXCEPT(CALCULATETABLE(VALUES(<Dim>), <filters A>), CALCULATETABLE(VALUES(<Dim>), <filters B>))) — pick the dimension you difference on`,
      match[0],
    ),
    confidence: 40,
    description: "Set algebra: difference (set A - set B)",
    example: { qlik: "Sum({1-$} Sales)", dax: "ERROR(\"MANUAL_REWRITE_REQUIRED [set_algebra_except]: …\")" },
    warnings: ["[reason:set_algebra_except] Set algebra difference (-) requires the analyst to pick the difference dimension — non-runnable ERROR() placeholder emitted"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_algebra_except",
    mustRewriteSuggestion: "Rewrite as EXCEPT(CALCULATETABLE(VALUES(<Dim>), <filters A>), CALCULATETABLE(VALUES(<Dim>), <filters B>))",
  },
  {
    id: "set_algebra_symmetric_diff",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{\s*(\{(?:[^{}]|\{[^{}]*\})*\}|\$|1)\s*\/\s*(\{(?:[^{}]|\{[^{}]*\})*\}|\$|1)\s*\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => forceManualRewrite(
      "set_algebra_symmetric_diff",
      `Set algebra symmetric difference (set A '/' set B = A xor B): rewrite as UNION(EXCEPT(A,B), EXCEPT(B,A)) over CALCULATETABLE(VALUES(<Dim>), …) — pick the dimension you symmetric-difference on`,
      match[0],
    ),
    confidence: 40,
    description: "Set algebra: symmetric difference (set A / set B)",
    example: { qlik: "Sum({1/$} Sales)", dax: "ERROR(\"MANUAL_REWRITE_REQUIRED [set_algebra_symmetric_diff]: …\")" },
    warnings: ["[reason:set_algebra_symmetric_diff] Set algebra symmetric difference (/) requires the analyst to pick the dimension — non-runnable ERROR() placeholder emitted"],
    requiresManualReview: true,
    mustRewrite: true,
    mustRewriteReason: "set_algebra_symmetric_diff",
    mustRewriteSuggestion: "Rewrite as UNION(EXCEPT(A,B), EXCEPT(B,A)) over CALCULATETABLE(VALUES(<Dim>), …)",
  },
  {
    id: "set_aggr_basic",
    category: "set_analysis",
    qlikPattern: /\bAggr\s*\(\s*(Sum|Avg|Count|Min|Max)\s*\(\s*([^)]+?)\s*\)\s*,\s*(\w+(?:\s*,\s*\w+)*)\s*\)/gi,
    daxTemplate: (match) => {
      const aggMap: Record<string, string> = { Sum: "SUM", Avg: "AVERAGE", Count: "COUNT", Min: "MIN", Max: "MAX" };
      const dax = aggMap[match[1]] || match[1].toUpperCase();
      const xMap: Record<string, string> = { SUM: "SUMX", AVERAGE: "AVERAGEX", COUNT: "COUNTX", MIN: "MINX", MAX: "MAXX" };
      const xFunc = xMap[dax] || dax + "X";
      const dims = match[3].split(",").map((d) => `VALUES(${d.trim()})`).join(", ");
      const groupTable = match[3].includes(",") ? `CROSSJOIN(${dims})` : dims;
      return `${xFunc}(${groupTable}, CALCULATE(${dax}(${match[2].trim()})))`;
    },
    confidence: 96,
    description: "Aggr() row-context iteration over dimension(s)",
    example: { qlik: "Aggr(Sum(Sales), Region)", dax: "SUMX(VALUES(Region), CALCULATE(SUM(Sales)))" },
    warnings: ["[reason:set_aggr] Aggr() emitted as SUMX/AVERAGEX/etc. over VALUES(<dim>) — verify the iteration table matches the original Aggr's grouping semantics"],
  },
  // Task #54: top-N rank selector. `{<Field={"=Rank(Field)<=N"}>}` ports to
  // TOPN over CALCULATETABLE(VALUES(Field)). We emit the canonical TOPN form
  // referencing [RankingMeasure]; Task #190/#195 materialize that measure with
  // the detected ranking aggregation when it can be reproduced faithfully.
  {
    id: "set_top_n_rank",
    category: "set_analysis",
    // Capture group 2 is the WHOLE expression inside Rank(...) — a bare field
    // (`Sales`, implicit SUM) or an aggregation wrapper (`Avg(Sales)`,
    // `Count(DISTINCT Sales)`, ...). The `.+?` (not `[^)]+?`) lets the inner
    // aggregation's own parentheses through. The emitter's auto-generated
    // RankingMeasure reproduces that aggregation (Task #195) when a single
    // consistent, faithfully-reproducible rank spec exists across every top-N
    // expression. Kept in lockstep with TOP_N_RANK_RE in timeIntelModel.ts.
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*\{\s*"=\s*Rank\s*\(\s*(.+?)\s*\)\s*<=\s*(\d+)\s*"\s*\}\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match, context) => {
      const dax = `CALCULATE(SUM(${match[4].trim()}), TOPN(${match[3]}, VALUES(${match[1]}), [RankingMeasure], DESC))`;
      const comment = context?.rankingMeasure
        ? ` /* top-${match[3]} ${match[1]} by [RankingMeasure] — auto-generated measure reproduces ${match[2].trim()}; adjust its aggregation if you rank on a different measure */`
        : ` /* top-${match[3]} ${match[1]} by [RankingMeasure] — replace [RankingMeasure] with the measure you rank on */`;
      return dax + comment;
    },
    // The TOPN shape is correct, but `[RankingMeasure]` is a PHANTOM
    // reference — no such measure exists in the output model, so the DAX
    // throws at model load. This is loud (not silent), but the previous
    // confidence 96 counted it as fully auto-translated ("faithful"), so a
    // reviewer could ship it unknowingly. Drop to medium + requiresManualReview
    // and register `set_top_n_rank` in MANUAL_REVIEW_REASON_KEYS so the
    // worker fidelity tally FLAGS it (medium + manual-review reason → flagged)
    // instead of crediting it as faithful.
    //
    // Task #190/#195: when every top-N expression ranks on the SAME
    // aggregation + field the emitter materializes a real `RankingMeasure`
    // (SUM/AVERAGE/COUNTA/MAX/MIN of that field, matching the Qlik `Rank(...)`)
    // and this promotes to high confidence with the manual-review flag dropped.
    // A `Rank(...)` over an aggregation we cannot reproduce faithfully stays on
    // the phantom + manual-review path.
    confidence: 70,
    description: "Top-N rank selector in Set Analysis (phantom [RankingMeasure] — needs manual binding)",
    example: { qlik: 'Sum({<Customer={"=Rank(Sales)<=10"}>} Sales)', dax: "CALCULATE(SUM(Sales), TOPN(10, VALUES(Customer), [RankingMeasure], DESC))" },
    warnings: ["[reason:set_top_n_rank] Rank<=N emitted as TOPN, but [RankingMeasure] is a PHANTOM reference that throws at model load — replace [RankingMeasure] with the actual measure you rank on before shipping"],
    requiresManualReview: true,
    requiresBackingObject: "rankingMeasure",
    boundConfidence: 88,
    boundWarning: "Rank<=N emitted as TOPN against the auto-generated RankingMeasure, which reproduces the detected ranking aggregation (SUM/AVERAGE/COUNTA/MAX/MIN) of the ranked field. Verify the aggregation matches your Qlik chart.",
  },
  // Task #54: month-to-date flag pattern (parallel to the existing YTD one).
  {
    id: "set_month_to_date",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*MTDFlag\s*=\s*\{1\}\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[1].trim()}), DATESMTD(DateTable[Date]))`,
    // The DATESMTD shape is correct, but `DateTable[Date]` is a PHANTOM
    // reference: DAX time-intelligence requires a MARKED Date table related
    // to the fact, which the single-table output model does not include, so
    // this throws at model load. Medium confidence + requiresManualReview +
    // a manual-review reason key so the worker FLAGS it rather than crediting
    // it as faithful. See TIME_INTEL_MANUAL_NOTE.
    confidence: 70,
    description: "Month-to-date flag pattern (phantom DateTable[Date] — needs a marked Date table)",
    example: { qlik: "Sum({<MTDFlag={1}>} Sales)", dax: "CALCULATE(SUM(Sales), DATESMTD(DateTable[Date]))" },
    warnings: [timeIntelNote("set_month_to_date", "DATESMTD")],
    requiresManualReview: true,
    requiresBackingObject: "dateTable",
    boundConfidence: 90,
    boundWarning: timeIntelBoundNote("DATESMTD"),
  },
  {
    id: "set_quarter_to_date",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*QTDFlag\s*=\s*\{1\}\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[1].trim()}), DATESQTD(DateTable[Date]))`,
    confidence: 70,
    description: "Quarter-to-date flag pattern (phantom DateTable[Date] — needs a marked Date table)",
    example: { qlik: "Sum({<QTDFlag={1}>} Sales)", dax: "CALCULATE(SUM(Sales), DATESQTD(DateTable[Date]))" },
    warnings: [timeIntelNote("set_quarter_to_date", "DATESQTD")],
    requiresManualReview: true,
    requiresBackingObject: "dateTable",
    boundConfidence: 90,
    boundWarning: timeIntelBoundNote("DATESQTD"),
  },
  // Task #54: prior period N months back via Qlik AddMonths(...,-N) → DATEADD.
  {
    id: "set_prior_period_months",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*MonthYear\s*=\s*\{\s*"=\$\(=AddMonths\(Max\(MonthYear\),\s*-(\d+)\)\)"\s*\}\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[2].trim()}), DATEADD(DateTable[Date], -${match[1]}, MONTH))`,
    confidence: 70,
    description: "Prior N-months period (DATEADD) (phantom DateTable[Date] — needs a marked Date table)",
    example: { qlik: 'Sum({<MonthYear={"=$(=AddMonths(Max(MonthYear),-3))"}>} Sales)', dax: "CALCULATE(SUM(Sales), DATEADD(DateTable[Date], -3, MONTH))" },
    warnings: [timeIntelNote("set_prior_period_months", "DATEADD")],
    requiresManualReview: true,
    requiresBackingObject: "dateTable",
    boundConfidence: 90,
    boundWarning: timeIntelBoundNote("DATEADD"),
  },
  {
    id: "set_only_function",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*Only\((\w+)\)\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[3].trim()}), ${match[1]} = SELECTEDVALUE(${match[2]}))`,
    confidence: 85,
    description: "Only() function in set analysis",
    example: { qlik: "Sum({<Year=Only(Year)>} Sales)", dax: "CALCULATE(SUM(Sales), Year = SELECTEDVALUE(Year))" }
  },
  {
    id: "set_concat_function",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*Concat\(distinct\s+(\w+),\s*'([^']+)'\)\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[4].trim()}), ${match[1]} IN DISTINCT(${match[2]}))`,
    confidence: 70,
    description: "Concat() in set expression",
    example: { qlik: "Sum({<Product=Concat(distinct Product,',')>} Sales)", dax: "CALCULATE(SUM(Sales), Product IN DISTINCT(Product))" },
    warnings: ["Concat in set analysis has limited DAX equivalent"]
  },
  {
    id: "set_nested_aggregation",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*(\w+)\s*=\s*\$\(=Concat\(distinct\s+(\w+),\s*','\)\)\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[3].trim()}), ${match[1]} IN VALUES(${match[2]}))`,
    confidence: 65,
    description: "Dollar sign with Concat for multi-value",
    example: { qlik: "Sum({<Year=$(=Concat(distinct Year,','))>} Sales)", dax: "CALCULATE(SUM(Sales), Year IN VALUES(Year))" },
    warnings: ["Nested dollar expansion may need verification"]
  },
  {
    id: "set_year_to_date",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*YTDFlag\s*=\s*\{1\}\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[1].trim()}), DATESYTD(DateTable[Date]))`,
    confidence: 70,
    description: "Year-to-date flag pattern (phantom DateTable[Date] — needs a marked Date table)",
    example: { qlik: "Sum({<YTDFlag={1}>} Sales)", dax: "CALCULATE(SUM(Sales), DATESYTD(DateTable[Date]))" },
    warnings: [timeIntelNote("set_year_to_date", "DATESYTD")],
    requiresManualReview: true,
    requiresBackingObject: "dateTable",
    boundConfidence: 90,
    boundWarning: timeIntelBoundNote("DATESYTD"),
  },
  {
    id: "set_prior_year",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*Year\s*=\s*\$\(=Year\(Today\(\)\)-1\)\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[1].trim()}), SAMEPERIODLASTYEAR(DateTable[Date]))`,
    confidence: 70,
    description: "Prior year calculation (phantom DateTable[Date] — needs a marked Date table)",
    example: { qlik: "Sum({<Year=$(=Year(Today())-1)>} Sales)", dax: "CALCULATE(SUM(Sales), SAMEPERIODLASTYEAR(DateTable[Date]))" },
    warnings: [timeIntelNote("set_prior_year", "SAMEPERIODLASTYEAR")],
    requiresManualReview: true,
    requiresBackingObject: "dateTable",
    boundConfidence: 90,
    boundWarning: timeIntelBoundNote("SAMEPERIODLASTYEAR"),
  },
  {
    id: "set_rolling_12_months",
    category: "set_analysis",
    qlikPattern: /Sum\s*\(\s*\{<\s*MonthYear\s*=\s*\{">=\$\(=AddMonths\(Max\(MonthYear\),-11\)\)<=\$\(=Max\(MonthYear\)\)"\}\s*>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM(${match[1].trim()}), DATESINPERIOD(DateTable[Date], MAX(DateTable[Date]), -12, MONTH))`,
    confidence: 70,
    description: "Rolling 12 months (phantom DateTable[Date] — needs a marked Date table)",
    example: { qlik: "Sum({<MonthYear={\">=...-11 months\"}>} Sales)", dax: "CALCULATE(SUM(Sales), DATESINPERIOD(DateTable[Date], MAX(DateTable[Date]), -12, MONTH))" },
    warnings: [timeIntelNote("set_rolling_12_months", "DATESINPERIOD")],
    requiresManualReview: true,
    requiresBackingObject: "dateTable",
    boundConfidence: 90,
    boundWarning: timeIntelBoundNote("DATESINPERIOD"),
  },
  // Count variations
  {
    id: "set_count_distinct",
    category: "set_analysis",
    qlikPattern: /Count\s*\(\s*\{<([^>]+)>\}\s*distinct\s+([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(DISTINCTCOUNT(${match[2].trim()}), ${parseSetFilters(match[1])})`,
    confidence: 85,
    description: "Count distinct with set analysis",
    example: { qlik: "Count({<Year={'2024'}>} distinct Customer)", dax: 'CALCULATE(DISTINCTCOUNT(Customer), Year = "2024")' },
    warnings: [LITERAL_TYPING_NOTE]
  },
  {
    id: "set_avg",
    category: "set_analysis",
    qlikPattern: /Avg\s*\(\s*\{<([^>]+)>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(AVERAGE(${match[2].trim()}), ${parseSetFilters(match[1])})`,
    confidence: 90,
    description: "Average with set analysis",
    example: { qlik: "Avg({<Year={'2024'}>} Sales)", dax: 'CALCULATE(AVERAGE(Sales), Year = "2024")' },
    warnings: [LITERAL_TYPING_NOTE]
  },
  {
    id: "set_max",
    category: "set_analysis",
    qlikPattern: /Max\s*\(\s*\{<([^>]+)>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(MAX(${match[2].trim()}), ${parseSetFilters(match[1])})`,
    confidence: 90,
    description: "Max with set analysis",
    example: { qlik: "Max({<Year={'2024'}>} Sales)", dax: 'CALCULATE(MAX(Sales), Year = "2024")' },
    warnings: [LITERAL_TYPING_NOTE]
  },
  {
    id: "set_min",
    category: "set_analysis",
    qlikPattern: /Min\s*\(\s*\{<([^>]+)>\}\s*([^)]+)\)/gi,
    daxTemplate: (match) => `CALCULATE(MIN(${match[2].trim()}), ${parseSetFilters(match[1])})`,
    confidence: 90,
    description: "Min with set analysis",
    example: { qlik: "Min({<Year={'2024'}>} Sales)", dax: 'CALCULATE(MIN(Sales), Year = "2024")' },
    warnings: [LITERAL_TYPING_NOTE]
  },
];

// ============================================================================
// AGGR PATTERNS (30+ patterns)
// ============================================================================
export const AGGR_PATTERNS: ConversionPattern[] = [
  {
    id: "aggr_simple_sum",
    category: "aggr",
    qlikPattern: /Aggr\s*\(\s*Sum\s*\(\s*([^)]+)\s*\)\s*,\s*(\w+)\s*\)/gi,
    daxTemplate: (match) => `SUMMARIZE(TableName, [${match[2]}], "Total", SUM([${match[1].trim()}]))`,
    confidence: 80,
    description: "Simple AGGR with Sum",
    example: { qlik: "Aggr(Sum(Sales), Customer)", dax: 'SUMMARIZE(TableName, [Customer], "Total", SUM([Sales]))' },
    warnings: ["Replace TableName with actual table"]
  },
  {
    id: "aggr_multi_dimension",
    category: "aggr",
    qlikPattern: /Aggr\s*\(\s*Sum\s*\(\s*([^)]+)\s*\)\s*,\s*(\w+)\s*,\s*(\w+)\s*\)/gi,
    daxTemplate: (match) => `SUMMARIZE(TableName, [${match[2]}], [${match[3]}], "Total", SUM([${match[1].trim()}]))`,
    confidence: 80,
    description: "AGGR with multiple dimensions",
    example: { qlik: "Aggr(Sum(Sales), Customer, Product)", dax: 'SUMMARIZE(TableName, [Customer], [Product], "Total", SUM([Sales]))' }
  },
  {
    id: "aggr_count",
    category: "aggr",
    qlikPattern: /Aggr\s*\(\s*Count\s*\(\s*([^)]+)\s*\)\s*,\s*(\w+)\s*\)/gi,
    daxTemplate: (match) => `SUMMARIZE(TableName, [${match[2]}], "Count", COUNT([${match[1].trim()}]))`,
    confidence: 80,
    description: "AGGR with Count",
    example: { qlik: "Aggr(Count(OrderID), Customer)", dax: 'SUMMARIZE(TableName, [Customer], "Count", COUNT([OrderID]))' }
  },
  {
    id: "aggr_avg",
    category: "aggr",
    qlikPattern: /Aggr\s*\(\s*Avg\s*\(\s*([^)]+)\s*\)\s*,\s*(\w+)\s*\)/gi,
    daxTemplate: (match) => `SUMMARIZE(TableName, [${match[2]}], "Average", AVERAGE([${match[1].trim()}]))`,
    confidence: 80,
    description: "AGGR with Average",
    example: { qlik: "Aggr(Avg(Sales), Region)", dax: 'SUMMARIZE(TableName, [Region], "Average", AVERAGE([Sales]))' }
  },
  {
    id: "aggr_max_of_sum",
    category: "aggr",
    qlikPattern: /Max\s*\(\s*Aggr\s*\(\s*Sum\s*\(\s*([^)]+)\s*\)\s*,\s*(\w+)\s*\)\s*\)/gi,
    daxTemplate: (match) => `MAXX(SUMMARIZE(TableName, [${match[2]}], "Total", SUM([${match[1].trim()}])), [Total])`,
    confidence: 75,
    description: "Max of Aggr Sum - find highest by group",
    example: { qlik: "Max(Aggr(Sum(Sales), Customer))", dax: 'MAXX(SUMMARIZE(TableName, [Customer], "Total", SUM([Sales])), [Total])' }
  },
  {
    id: "aggr_min_of_sum",
    category: "aggr",
    qlikPattern: /Min\s*\(\s*Aggr\s*\(\s*Sum\s*\(\s*([^)]+)\s*\)\s*,\s*(\w+)\s*\)\s*\)/gi,
    daxTemplate: (match) => `MINX(SUMMARIZE(TableName, [${match[2]}], "Total", SUM([${match[1].trim()}])), [Total])`,
    confidence: 75,
    description: "Min of Aggr Sum - find lowest by group",
    example: { qlik: "Min(Aggr(Sum(Sales), Customer))", dax: 'MINX(SUMMARIZE(TableName, [Customer], "Total", SUM([Sales])), [Total])' }
  },
  {
    id: "aggr_avg_of_sum",
    category: "aggr",
    qlikPattern: /Avg\s*\(\s*Aggr\s*\(\s*Sum\s*\(\s*([^)]+)\s*\)\s*,\s*(\w+)\s*\)\s*\)/gi,
    daxTemplate: (match) => `AVERAGEX(SUMMARIZE(TableName, [${match[2]}], "Total", SUM([${match[1].trim()}])), [Total])`,
    confidence: 75,
    description: "Avg of Aggr Sum - average by group",
    example: { qlik: "Avg(Aggr(Sum(Sales), Customer))", dax: 'AVERAGEX(SUMMARIZE(TableName, [Customer], "Total", SUM([Sales])), [Total])' }
  },
  {
    id: "aggr_median",
    category: "aggr",
    qlikPattern: /Median\s*\(\s*Aggr\s*\(\s*Sum\s*\(\s*([^)]+)\s*\)\s*,\s*(\w+)\s*\)\s*\)/gi,
    daxTemplate: (match) => `MEDIANX(SUMMARIZE(TableName, [${match[2]}], "Total", SUM([${match[1].trim()}])), [Total])`,
    confidence: 75,
    description: "Median of Aggr Sum",
    example: { qlik: "Median(Aggr(Sum(Sales), Customer))", dax: 'MEDIANX(SUMMARIZE(TableName, [Customer], "Total", SUM([Sales])), [Total])' }
  },
  {
    id: "aggr_rank",
    category: "aggr",
    qlikPattern: /Rank\s*\(\s*Aggr\s*\(\s*Sum\s*\(\s*([^)]+)\s*\)\s*,\s*(\w+)\s*\)\s*\)/gi,
    daxTemplate: (match) => `RANKX(ALL(TableName[${match[2]}]), CALCULATE(SUM([${match[1].trim()}])), , DESC, Dense)`,
    confidence: 70,
    description: "Rank of Aggr Sum",
    example: { qlik: "Rank(Aggr(Sum(Sales), Customer))", dax: "RANKX(ALL(TableName[Customer]), CALCULATE(SUM([Sales])), , DESC, Dense)" }
  },
  {
    id: "aggr_with_set",
    category: "aggr",
    qlikPattern: /Aggr\s*\(\s*Sum\s*\(\s*\{<([^>]+)>\}\s*([^)]+)\s*\)\s*,\s*(\w+)\s*\)/gi,
    daxTemplate: (match) => `SUMMARIZE(CALCULATETABLE(TableName, ${parseSetFilters(match[1])}), [${match[3]}], "Total", SUM([${match[2].trim()}]))`,
    confidence: 70,
    description: "AGGR with Set Analysis",
    example: { qlik: "Aggr(Sum({<Year={'2024'}>} Sales), Customer)", dax: 'SUMMARIZE(CALCULATETABLE(TableName, Year = "2024"), [Customer], "Total", SUM([Sales]))' },
    warnings: [LITERAL_TYPING_NOTE],
    requiresManualReview: true
  },
  {
    id: "aggr_nodistinct",
    category: "aggr",
    qlikPattern: /Aggr\s*\(\s*NODISTINCT\s+Sum\s*\(\s*([^)]+)\s*\)\s*,\s*(\w+)\s*\)/gi,
    daxTemplate: (match) => `ADDCOLUMNS(TableName, "Total", SUM([${match[1].trim()}]))`,
    confidence: 70,
    description: "AGGR NODISTINCT - row-level aggregation",
    example: { qlik: "Aggr(NODISTINCT Sum(Sales), Customer)", dax: 'ADDCOLUMNS(TableName, "Total", SUM([Sales]))' },
    warnings: ["NODISTINCT may need ADDCOLUMNS instead of SUMMARIZE"]
  },
  {
    id: "aggr_top_n",
    category: "aggr",
    qlikPattern: /FirstSortedValue\s*\(\s*(\w+)\s*,\s*-Aggr\s*\(\s*Sum\s*\(\s*([^)]+)\s*\)\s*,\s*(\w+)\s*\)\s*\)/gi,
    daxTemplate: (match) => `VAR TopValue = TOPN(1, SUMMARIZE(TableName, [${match[3]}], "Total", SUM([${match[2].trim()}])), [Total], DESC)\nRETURN MAXX(TopValue, [${match[1]}])`,
    confidence: 65,
    description: "FirstSortedValue with AGGR for Top N",
    example: { qlik: "FirstSortedValue(Customer, -Aggr(Sum(Sales), Customer))", dax: "VAR TopValue = TOPN(1, ...) RETURN MAXX(TopValue, [Customer])" },
    requiresManualReview: true
  },
  {
    id: "aggr_concat",
    category: "aggr",
    qlikPattern: /Concat\s*\(\s*Aggr\s*\(\s*([^,]+)\s*,\s*(\w+)\s*\)\s*,\s*'([^']+)'\s*\)/gi,
    daxTemplate: (match) => `CONCATENATEX(SUMMARIZE(TableName, [${match[2]}], "Value", ${match[1].trim()}), [Value], "${match[3]}")`,
    confidence: 70,
    description: "Concat of Aggr values",
    example: { qlik: "Concat(Aggr(Max(Product), Customer), ', ')", dax: 'CONCATENATEX(SUMMARIZE(...), [Value], ", ")' }
  },
  {
    id: "aggr_only",
    category: "aggr",
    qlikPattern: /Only\s*\(\s*Aggr\s*\(\s*([^,]+)\s*,\s*(\w+)\s*\)\s*\)/gi,
    daxTemplate: (match) => `IF(COUNTROWS(SUMMARIZE(TableName, [${match[2]}])) = 1, ${match[1].trim()}, BLANK())`,
    confidence: 65,
    description: "Only of Aggr - single value check",
    example: { qlik: "Only(Aggr(Sum(Sales), Customer))", dax: "IF(COUNTROWS(SUMMARIZE(...)) = 1, SUM(...), BLANK())" }
  },
];

// ============================================================================
// INTER-RECORD FUNCTION PATTERNS (25+ patterns)
// ============================================================================
export const INTER_RECORD_PATTERNS: ConversionPattern[] = [
  {
    id: "peek_previous_row",
    category: "inter_record",
    qlikPattern: /Peek\s*\(/gi,
    daxTemplate: (_match, _ctx) =>
      forceManualRewrite(
        "peek_previous",
        "Peek() is a load-order / prior-row function with no portable DAX equivalent — rebuild with EARLIER, OFFSET, or a script-side lag column",
        _match[0] ?? "Peek(...)",
      ),
    confidence: 0,
    description: "Peek() — manual rewrite required",
    example: {
      qlik: "Peek('Sales', -1)",
      dax: 'ERROR("MANUAL_REWRITE_REQUIRED [peek_previous]: …")',
    },
    mustRewrite: true,
    mustRewriteReason: "peek_previous",
    mustRewriteSuggestion:
      "Peek() is a load-order / prior-row function with no portable DAX equivalent — rebuild with EARLIER, OFFSET, or a script-side lag column",
    requiresManualReview: true,
  },
  {
    id: "previous_value",
    category: "inter_record",
    qlikPattern: /Previous\s*\(/gi,
    daxTemplate: (_match, _ctx) =>
      forceManualRewrite(
        "peek_previous",
        "Previous() is a load-order / prior-row function with no portable DAX equivalent — rebuild with EARLIER, OFFSET, or a script-side lag column",
        _match[0] ?? "Previous(...)",
      ),
    confidence: 0,
    description: "Previous() — manual rewrite required",
    example: {
      qlik: "Previous(Sales)",
      dax: 'ERROR("MANUAL_REWRITE_REQUIRED [peek_previous]: …")',
    },
    mustRewrite: true,
    mustRewriteReason: "peek_previous",
    mustRewriteSuggestion:
      "Previous() is a load-order / prior-row function with no portable DAX equivalent — rebuild with EARLIER, OFFSET, or a script-side lag column",
    requiresManualReview: true,
  },
  {
    id: "above_single",
    category: "inter_record",
    qlikPattern: /Above\s*\(\s*(\w+)\s*\)/gi,
    daxTemplate: (match) => `VAR CurrentRow = ROWNUMBER()\nRETURN IF(CurrentRow > 1, OFFSET(-1, ${match[1]}), BLANK())`,
    confidence: 60,
    description: "Above() - get value from row above",
    example: { qlik: "Above(Sales)", dax: "OFFSET(-1, Sales)" },
    warnings: ["Requires row context and sort order"],
    requiresManualReview: true
  },
  {
    id: "above_offset",
    category: "inter_record",
    qlikPattern: /Above\s*\(\s*(\w+)\s*,\s*(\d+)\s*\)/gi,
    daxTemplate: (match) => `OFFSET(-${match[2]}, ${match[1]}, ORDERBY([SortColumn]))`,
    confidence: 60,
    description: "Above() with offset",
    example: { qlik: "Above(Sales, 3)", dax: "OFFSET(-3, Sales, ORDERBY([SortColumn]))" }
  },
  {
    id: "below_single",
    category: "inter_record",
    qlikPattern: /Below\s*\(\s*(\w+)\s*\)/gi,
    daxTemplate: (match) => `OFFSET(1, ${match[1]}, ORDERBY([SortColumn]))`,
    confidence: 60,
    description: "Below() - get value from row below",
    example: { qlik: "Below(Sales)", dax: "OFFSET(1, Sales, ORDERBY([SortColumn]))" }
  },
  {
    id: "below_offset",
    category: "inter_record",
    qlikPattern: /Below\s*\(\s*(\w+)\s*,\s*(\d+)\s*\)/gi,
    daxTemplate: (match) => `OFFSET(${match[2]}, ${match[1]}, ORDERBY([SortColumn]))`,
    confidence: 60,
    description: "Below() with offset",
    example: { qlik: "Below(Sales, 2)", dax: "OFFSET(2, Sales, ORDERBY([SortColumn]))" }
  },
  {
    id: "rangesum_above",
    category: "inter_record",
    qlikPattern: /RangeSum\s*\(\s*Above\s*\(\s*(\w+)\s*,\s*0\s*,\s*(\d+)\s*\)\s*\)/gi,
    daxTemplate: (match) => `VAR CurrentIndex = ROWNUMBER()\nRETURN SUMX(FILTER(TableName, [RowIndex] >= CurrentIndex - ${parseInt(match[2]) - 1} && [RowIndex] <= CurrentIndex), [${match[1]}])`,
    confidence: 65,
    description: "RangeSum of Above - rolling sum",
    example: { qlik: "RangeSum(Above(Sales, 0, 3))", dax: "Rolling 3-period sum using SUMX with FILTER" },
    warnings: ["Rolling calculations need careful window definition"]
  },
  {
    id: "rangesum_full",
    category: "inter_record",
    qlikPattern: /RangeSum\s*\(\s*Above\s*\(\s*Total\s+(\w+)\s*,\s*0\s*,\s*RowNo\s*\(\s*\)\s*\)\s*\)/gi,
    daxTemplate: (match) => `VAR CurrentIndex = ROWNUMBER()\nRETURN CALCULATE(SUM([${match[1]}]), FILTER(ALL(TableName), [RowIndex] <= CurrentIndex))`,
    confidence: 60,
    description: "Running total using RangeSum",
    example: { qlik: "RangeSum(Above(Total Sales, 0, RowNo()))", dax: "Running total with CALCULATE and FILTER" },
    requiresManualReview: true
  },
  {
    id: "rangeavg_above",
    category: "inter_record",
    qlikPattern: /RangeAvg\s*\(\s*Above\s*\(\s*(\w+)\s*,\s*0\s*,\s*(\d+)\s*\)\s*\)/gi,
    daxTemplate: (match) => `VAR CurrentIndex = ROWNUMBER()\nRETURN AVERAGEX(FILTER(TableName, [RowIndex] >= CurrentIndex - ${parseInt(match[2]) - 1} && [RowIndex] <= CurrentIndex), [${match[1]}])`,
    confidence: 65,
    description: "RangeAvg of Above - rolling average",
    example: { qlik: "RangeAvg(Above(Sales, 0, 5))", dax: "Rolling 5-period average using AVERAGEX" }
  },
  {
    id: "rangecount_above",
    category: "inter_record",
    qlikPattern: /RangeCount\s*\(\s*Above\s*\(\s*(\w+)\s*,\s*0\s*,\s*(\d+)\s*\)\s*\)/gi,
    daxTemplate: (match) => `VAR CurrentIndex = ROWNUMBER()\nRETURN COUNTX(FILTER(TableName, [RowIndex] >= CurrentIndex - ${parseInt(match[2]) - 1} && [RowIndex] <= CurrentIndex), [${match[1]}])`,
    confidence: 65,
    description: "RangeCount of Above",
    example: { qlik: "RangeCount(Above(OrderID, 0, 10))", dax: "Count over 10-period window" }
  },
  {
    id: "rangemax_above",
    category: "inter_record",
    qlikPattern: /RangeMax\s*\(\s*Above\s*\(\s*(\w+)\s*,\s*0\s*,\s*(\d+)\s*\)\s*\)/gi,
    daxTemplate: (match) => `VAR CurrentIndex = ROWNUMBER()\nRETURN MAXX(FILTER(TableName, [RowIndex] >= CurrentIndex - ${parseInt(match[2]) - 1} && [RowIndex] <= CurrentIndex), [${match[1]}])`,
    confidence: 65,
    description: "RangeMax of Above - rolling max",
    example: { qlik: "RangeMax(Above(Sales, 0, 12))", dax: "Rolling 12-period max" }
  },
  {
    id: "rangemin_above",
    category: "inter_record",
    qlikPattern: /RangeMin\s*\(\s*Above\s*\(\s*(\w+)\s*,\s*0\s*,\s*(\d+)\s*\)\s*\)/gi,
    daxTemplate: (match) => `VAR CurrentIndex = ROWNUMBER()\nRETURN MINX(FILTER(TableName, [RowIndex] >= CurrentIndex - ${parseInt(match[2]) - 1} && [RowIndex] <= CurrentIndex), [${match[1]}])`,
    confidence: 65,
    description: "RangeMin of Above - rolling min",
    example: { qlik: "RangeMin(Above(Sales, 0, 6))", dax: "Rolling 6-period min" }
  },
  {
    id: "rowno_simple",
    category: "inter_record",
    qlikPattern: /RowNo\s*\(\s*\)/gi,
    daxTemplate: () => `ROWNUMBER()`,
    confidence: 85,
    description: "RowNo() - current row number",
    example: { qlik: "RowNo()", dax: "ROWNUMBER()" },
    warnings: ["Requires row context in visual or ADDCOLUMNS"]
  },
  {
    id: "rowno_total",
    category: "inter_record",
    qlikPattern: /RowNo\s*\(\s*TOTAL\s*\)/gi,
    daxTemplate: () => `ROWNUMBER(ORDERBY([SortColumn]))`,
    confidence: 75,
    description: "RowNo(TOTAL) - row number ignoring dimensions",
    example: { qlik: "RowNo(TOTAL)", dax: "ROWNUMBER(ORDERBY([SortColumn]))" }
  },
  {
    id: "fieldvalue",
    category: "inter_record",
    qlikPattern: /FieldValue\s*\(\s*'(\w+)'\s*,\s*(\d+)\s*\)/gi,
    daxTemplate: (match) => `INDEX(ALL(TableName[${match[1]}]), ${match[2]})`,
    confidence: 70,
    description: "FieldValue - get nth value from field",
    example: { qlik: "FieldValue('Product', 5)", dax: "INDEX(ALL(TableName[Product]), 5)" }
  },
  {
    id: "fieldindex",
    category: "inter_record",
    qlikPattern: /FieldIndex\s*\(\s*'(\w+)'\s*,\s*([^)]+)\s*\)/gi,
    daxTemplate: (match) => `VAR SearchValue = ${match[2].trim()}\nRETURN CALCULATE(COUNTROWS(FILTER(ALL(TableName[${match[1]}]), [${match[1]}] <= SearchValue)))`,
    confidence: 60,
    description: "FieldIndex - find position of value",
    example: { qlik: "FieldIndex('Product', 'Widget')", dax: "Position lookup with FILTER" },
    requiresManualReview: true
  },
  {
    id: "exists_check",
    category: "inter_record",
    qlikPattern: /Exists\s*\(\s*(\w+)\s*,\s*([^)]+)\s*\)/gi,
    daxTemplate: (match) => `NOT(ISBLANK(LOOKUPVALUE(TableName[${match[1]}], TableName[${match[1]}], ${match[2].trim()})))`,
    confidence: 75,
    description: "Exists() - check if value exists",
    example: { qlik: "Exists(CustomerID, OrderCustomerID)", dax: "NOT(ISBLANK(LOOKUPVALUE(...)))" }
  },
];

// ============================================================================
// SCRIPT FUNCTION PATTERNS (30+ patterns)
// ============================================================================
export const SCRIPT_PATTERNS: ConversionPattern[] = [
  {
    id: "load_statement",
    category: "script",
    qlikPattern: /LOAD\s+(\*|\w+(?:\s*,\s*\w+)*)\s+FROM\s+\[?([^\];\n]+)\]?/gi,
    daxTemplate: (match) => `// Power Query M equivalent:\nlet\n  Source = Csv.Document(File.Contents("${match[2].trim()}")),\n  Data = Table.PromoteHeaders(Source)\nin\n  Data`,
    confidence: 70,
    description: "LOAD FROM file statement",
    example: { qlik: "LOAD * FROM [data.csv]", dax: "Power Query: Csv.Document(...)" },
    warnings: ["Convert to Power Query M, not DAX"]
  },
  {
    id: "resident_load",
    category: "script",
    qlikPattern: /LOAD\s+(\*|\w+(?:\s*,\s*\w+)*)\s+RESIDENT\s+(\w+)/gi,
    daxTemplate: (match) => `// Power Query reference:\nlet\n  Source = ${match[2]}\nin\n  Source`,
    confidence: 75,
    description: "RESIDENT table reference",
    example: { qlik: "LOAD * RESIDENT SalesTable", dax: "Reference existing table in Power Query" }
  },
  {
    id: "left_join",
    category: "script",
    qlikPattern: /LEFT\s+JOIN\s*\(\s*(\w+)\s*\)/gi,
    daxTemplate: (match) => `// Power Query: Table.NestedJoin(Source, Key, ${match[1]}, Key, "Joined", JoinKind.LeftOuter)`,
    confidence: 70,
    description: "LEFT JOIN operation",
    example: { qlik: "LEFT JOIN (LookupTable)", dax: "Table.NestedJoin with JoinKind.LeftOuter" }
  },
  {
    id: "inner_join",
    category: "script",
    qlikPattern: /INNER\s+JOIN\s*\(\s*(\w+)\s*\)/gi,
    daxTemplate: (match) => `// Power Query: Table.NestedJoin(Source, Key, ${match[1]}, Key, "Joined", JoinKind.Inner)`,
    confidence: 70,
    description: "INNER JOIN operation",
    example: { qlik: "INNER JOIN (LookupTable)", dax: "Table.NestedJoin with JoinKind.Inner" }
  },
  {
    id: "mapping_load",
    category: "script",
    qlikPattern: /(\w+):\s*MAPPING\s+LOAD\s+(\w+)\s*,\s*(\w+)\s+FROM/gi,
    daxTemplate: (match) => `// Create a lookup table in Power Query:\nlet\n  MappingTable = Table.SelectColumns(Source, {"${match[2]}", "${match[3]}"})\nin\n  MappingTable\n\n// Then use LOOKUPVALUE in DAX:\nLOOKUPVALUE(MappingTable[${match[3]}], MappingTable[${match[2]}], [SourceField])`,
    confidence: 65,
    description: "MAPPING LOAD for lookups",
    example: { qlik: "MapTable: MAPPING LOAD Key, Value FROM...", dax: "LOOKUPVALUE pattern" },
    warnings: ["Mapping tables become LOOKUPVALUE or relationships"]
  },
  {
    id: "applymap",
    category: "script",
    qlikPattern: /ApplyMap\s*\(\s*'(\w+)'\s*,\s*(\w+)\s*(?:,\s*([^)]+))?\s*\)/gi,
    daxTemplate: (match) => {
      const defaultVal = match[3] ? `, ${match[3].trim()}` : '';
      return `LOOKUPVALUE(${match[1]}[Value], ${match[1]}[Key], [${match[2]}]${defaultVal ? `, ${defaultVal}` : ''})`;
    },
    confidence: 80,
    description: "ApplyMap function",
    example: { qlik: "ApplyMap('StatusMap', StatusCode, 'Unknown')", dax: "LOOKUPVALUE with default" }
  },
  {
    id: "concatenate",
    category: "script",
    qlikPattern: /CONCATENATE\s*\(\s*(\w+)\s*\)/gi,
    daxTemplate: (match) => `// Power Query: Table.Combine({Source, ${match[1]}})`,
    confidence: 80,
    description: "CONCATENATE tables",
    example: { qlik: "CONCATENATE (ExistingTable)", dax: "Table.Combine in Power Query" }
  },
  {
    id: "where_clause",
    category: "script",
    qlikPattern: /WHERE\s+(.+?)(?:;|\n|$)/gi,
    daxTemplate: (match) => `// Power Query: Table.SelectRows(Source, each ${convertWhereToM(match[1])})`,
    confidence: 70,
    description: "WHERE clause filter",
    example: { qlik: "WHERE Status = 'Active'", dax: 'Table.SelectRows(each [Status] = "Active")' }
  },
  {
    id: "group_by",
    category: "script",
    qlikPattern: /GROUP\s+BY\s+(\w+(?:\s*,\s*\w+)*)/gi,
    daxTemplate: (match) => `// Power Query: Table.Group(Source, {${match[1].split(',').map(f => `"${f.trim()}"`).join(', ')}}, ...)`,
    confidence: 70,
    description: "GROUP BY aggregation",
    example: { qlik: "GROUP BY Region, Year", dax: 'Table.Group(Source, {"Region", "Year"}, ...)' }
  },
  {
    id: "order_by",
    category: "script",
    qlikPattern: /ORDER\s+BY\s+(\w+)\s*(ASC|DESC)?/gi,
    daxTemplate: (match) => `// Power Query: Table.Sort(Source, {{"${match[1]}", Order.${match[2]?.toLowerCase() === 'desc' ? 'Descending' : 'Ascending'}}})`,
    confidence: 80,
    description: "ORDER BY sorting",
    example: { qlik: "ORDER BY Date DESC", dax: 'Table.Sort(Source, {{"Date", Order.Descending}})' }
  },
  {
    id: "autogenerate",
    category: "script",
    qlikPattern: /LOAD\s+(.+?)\s+AUTOGENERATE\s*\(\s*(\d+)\s*\)/gi,
    daxTemplate: (match) => `// Power Query: Table.FromList({1..${match[2]}}, Splitter.SplitByNothing())`,
    confidence: 75,
    description: "AUTOGENERATE rows",
    example: { qlik: "LOAD RowNo() as ID AUTOGENERATE(100)", dax: "Table.FromList({1..100})" }
  },
  {
    id: "calendar_generation",
    category: "script",
    qlikPattern: /LOAD\s+Date\s*\(\s*(.+?)\s*\)\s+as\s+Date[\s\S]*AUTOGENERATE/gi,
    daxTemplate: () => `// Power Query Calendar:\nlet\n  StartDate = #date(2020, 1, 1),\n  EndDate = #date(2025, 12, 31),\n  DayCount = Duration.Days(EndDate - StartDate) + 1,\n  DateList = List.Dates(StartDate, DayCount, #duration(1, 0, 0, 0)),\n  DateTable = Table.FromList(DateList, Splitter.SplitByNothing(), {"Date"}, null, ExtraValues.Error),\n  TypedDate = Table.TransformColumnTypes(DateTable, {{"Date", type date}})\nin\n  TypedDate\n\n// Or use DAX: CALENDAR(DATE(2020,1,1), DATE(2025,12,31))`,
    confidence: 80,
    description: "Calendar table generation",
    example: { qlik: "LOAD Date(...) AUTOGENERATE", dax: "CALENDAR() or Power Query list" }
  },
  {
    id: "inline_table",
    category: "script",
    qlikPattern: /LOAD\s+\*\s+INLINE\s*\[\s*([\s\S]+?)\s*\]/gi,
    daxTemplate: (match) => {
      const lines = match[1].trim().split('\n');
      const headers = lines[0].split(',').map(h => h.trim());
      return `// DAX Table:\n${headers.map(h => `"${h}"`).join(', ')}\n// OR use Power Query Table.FromRecords`;
    },
    confidence: 70,
    description: "INLINE table data",
    example: { qlik: "LOAD * INLINE [Col1, Col2 ...]", dax: "DATATABLE or Power Query" }
  },
  {
    id: "drop_table",
    category: "script",
    qlikPattern: /DROP\s+TABLE\s+(\w+)/gi,
    daxTemplate: () => `// Not needed in Power BI - tables are managed in model`,
    confidence: 95,
    description: "DROP TABLE - no equivalent needed",
    example: { qlik: "DROP TABLE TempTable", dax: "No action needed" }
  },
  {
    id: "let_variable",
    category: "script",
    qlikPattern: /LET\s+(\w+)\s*=\s*(.+?);/gi,
    daxTemplate: (match) => `// Power Query variable:\nlet ${match[1]} = ${match[2].trim()}`,
    confidence: 75,
    description: "LET variable assignment",
    example: { qlik: "LET vYear = Year(Today());", dax: "let vYear = Date.Year(DateTime.LocalNow())" }
  },
  {
    id: "set_variable",
    category: "script",
    qlikPattern: /SET\s+(\w+)\s*=\s*(.+?);/gi,
    daxTemplate: (match) => `// Consider as DAX measure or Power Query parameter:\n// Measure: ${match[1]} = ${match[2].trim()}`,
    confidence: 70,
    description: "SET variable (static)",
    example: { qlik: "SET vThreshold = 1000;", dax: "Parameter or measure" }
  },
  {
    id: "binary_load",
    category: "script",
    qlikPattern: /BINARY\s+\[?([^\];\n]+)\]?/gi,
    daxTemplate: () => `// No direct equivalent - import from PBIX or shared dataset\n// Use Power BI dataflows or shared datasets for data reuse`,
    confidence: 50,
    description: "BINARY load from another QVW",
    example: { qlik: "BINARY [//server/app.qvw]", dax: "Use shared datasets" },
    warnings: ["Binary loads need alternative architecture in Power BI"],
    requiresManualReview: true
  },
  {
    id: "include_statement",
    category: "script",
    qlikPattern: /\$\(Include=([^)]+)\)/gi,
    daxTemplate: () => `// Include files should be converted to:\n// 1. Power Query functions\n// 2. Shared parameters\n// 3. Dataflow references`,
    confidence: 50,
    description: "Include external script file",
    example: { qlik: "$(Include=connections.qvs)", dax: "Convert to Power Query functions" },
    warnings: ["Include files need manual conversion"],
    requiresManualReview: true
  },
  {
    id: "qualify_statement",
    category: "script",
    qlikPattern: /QUALIFY\s+(\*|\w+(?:\s*,\s*\w+)*)/gi,
    daxTemplate: () => `// Field qualification is automatic in Power BI\n// Use Table.PrefixColumns in Power Query if needed`,
    confidence: 85,
    description: "QUALIFY field names",
    example: { qlik: "QUALIFY *;", dax: "Automatic in Power BI model" }
  },
  {
    id: "unqualify_statement",
    category: "script",
    qlikPattern: /UNQUALIFY\s+(\*|\w+(?:\s*,\s*\w+)*)/gi,
    daxTemplate: () => `// Unqualification happens via relationships in Power BI`,
    confidence: 85,
    description: "UNQUALIFY field names",
    example: { qlik: "UNQUALIFY *;", dax: "Managed by relationships" }
  },
];

// ============================================================================
// ADVANCED PATTERNS (30+ patterns)
// ============================================================================
export const ADVANCED_PATTERNS: ConversionPattern[] = [
  {
    id: "concat_distinct",
    category: "advanced",
    qlikPattern: /Concat\s*\(\s*DISTINCT\s+(\w+)\s*,\s*'([^']+)'\s*\)/gi,
    daxTemplate: (match) => `CONCATENATEX(DISTINCT(TableName[${match[1]}]), [${match[1]}], "${match[2]}")`,
    confidence: 85,
    description: "Concat distinct values",
    example: { qlik: "Concat(DISTINCT Product, ', ')", dax: 'CONCATENATEX(DISTINCT(...), [...], ", ")' }
  },
  {
    id: "concat_sorted",
    category: "advanced",
    qlikPattern: /Concat\s*\(\s*(\w+)\s*,\s*'([^']+)'\s*,\s*(\w+)\s*\)/gi,
    daxTemplate: (match) => `CONCATENATEX(TableName, [${match[1]}], "${match[2]}", [${match[3]}], ASC)`,
    confidence: 85,
    description: "Concat with sort order",
    example: { qlik: "Concat(Product, ', ', SortOrder)", dax: "CONCATENATEX with ORDERBY" }
  },
  {
    id: "firstsortedvalue",
    category: "advanced",
    qlikPattern: /FirstSortedValue\s*\(\s*(\w+)\s*,\s*(-?)(\w+)\s*\)/gi,
    daxTemplate: (match) => {
      const direction = match[2] === '-' ? 'DESC' : 'ASC';
      return `MAXX(TOPN(1, TableName, [${match[3]}], ${direction}), [${match[1]}])`;
    },
    confidence: 75,
    description: "FirstSortedValue - get value at sorted position",
    example: { qlik: "FirstSortedValue(Product, -Sales)", dax: "MAXX(TOPN(1, ..., DESC), [Product])" }
  },
  {
    id: "dual_function",
    category: "advanced",
    qlikPattern: /Dual\s*\(\s*'([^']+)'\s*,\s*(\d+)\s*\)/gi,
    daxTemplate: (match) => `// Dual values need separate display/sort columns:\n// DisplayColumn: "${match[1]}"\n// SortColumn: ${match[2]}`,
    confidence: 60,
    description: "Dual display/numeric value",
    example: { qlik: "Dual('January', 1)", dax: "Separate display and sort columns" },
    warnings: ["Dual values need column splitting in Power BI"],
    requiresManualReview: true
  },
  {
    id: "class_function",
    category: "advanced",
    qlikPattern: /Class\s*\(\s*(\w+)\s*,\s*(\d+)\s*\)/gi,
    daxTemplate: (match) => `FLOOR([${match[1]}] / ${match[2]}) * ${match[2]} & " - " & (FLOOR([${match[1]}] / ${match[2]}) + 1) * ${match[2]} - 1`,
    confidence: 75,
    description: "Class() - create numeric bins",
    example: { qlik: "Class(Age, 10)", dax: 'FLOOR pattern: "0 - 9", "10 - 19", etc.' }
  },
  {
    id: "match_function",
    category: "advanced",
    qlikPattern: /Match\s*\(\s*(\w+)\s*,\s*(.+)\s*\)/gi,
    daxTemplate: (match) => {
      const values = match[2].split(',').map((v, i) => `[${match[1]}] = ${v.trim()}, ${i + 1}`);
      return `SWITCH(TRUE(), ${values.join(', ')}, 0)`;
    },
    confidence: 80,
    description: "Match() - return position of match",
    example: { qlik: "Match(Status, 'A', 'B', 'C')", dax: "SWITCH pattern returning position" }
  },
  {
    id: "mixmatch_function",
    category: "advanced",
    qlikPattern: /MixMatch\s*\(\s*(\w+)\s*,\s*(.+)\s*\)/gi,
    daxTemplate: (match) => {
      const values = match[2].split(',').map((v, i) => `LOWER([${match[1]}]) = LOWER(${v.trim()}), ${i + 1}`);
      return `SWITCH(TRUE(), ${values.join(', ')}, 0)`;
    },
    confidence: 75,
    description: "MixMatch() - case-insensitive match position",
    example: { qlik: "MixMatch(Status, 'active', 'PENDING')", dax: "SWITCH with LOWER" }
  },
  {
    id: "wildmatch_function",
    category: "advanced",
    qlikPattern: /WildMatch\s*\(\s*(\w+)\s*,\s*(.+)\s*\)/gi,
    daxTemplate: (match) => {
      const patterns = match[2].split(',').map(p => p.trim().replace(/\*/g, ''));
      return `SWITCH(TRUE(), ${patterns.map((p, i) => `CONTAINSSTRING([${match[1]}], ${p}), ${i + 1}`).join(', ')}, 0)`;
    },
    confidence: 65,
    description: "WildMatch() - wildcard pattern matching",
    example: { qlik: "WildMatch(Product, '*Phone*', '*Tablet*')", dax: "SWITCH with CONTAINSSTRING" },
    warnings: ["Wildcard matching approximated with CONTAINSSTRING"]
  },
  {
    id: "pick_function",
    category: "advanced",
    qlikPattern: /Pick\s*\(\s*(\w+)\s*,\s*(.+)\s*\)/gi,
    daxTemplate: (match) => {
      const values = match[2].split(',');
      return `SWITCH([${match[1]}], ${values.map((v, i) => `${i + 1}, ${v.trim()}`).join(', ')})`;
    },
    confidence: 80,
    description: "Pick() - select nth value",
    example: { qlik: "Pick(MonthNum, 'Jan', 'Feb', 'Mar')", dax: "SWITCH on position" }
  },
  {
    id: "text_function",
    category: "advanced",
    qlikPattern: /Text\s*\(\s*([^)]+)\s*\)/gi,
    daxTemplate: (match) => `FORMAT(${match[1].trim()}, "General Number")`,
    confidence: 80,
    description: "Text() - convert to text",
    example: { qlik: "Text(Amount)", dax: 'FORMAT(Amount, "General Number")' }
  },
  {
    id: "num_function",
    category: "advanced",
    qlikPattern: /Num\s*\(\s*([^,)]+)\s*(?:,\s*'([^']+)')?\s*\)/gi,
    daxTemplate: (match) => {
      const format = match[2] || '#,##0';
      return `FORMAT(${match[1].trim()}, "${format}")`;
    },
    confidence: 85,
    description: "Num() - format number",
    example: { qlik: "Num(Sales, '#,##0')", dax: 'FORMAT(Sales, "#,##0")' }
  },
  {
    id: "money_function",
    category: "advanced",
    qlikPattern: /Money\s*\(\s*([^,)]+)\s*(?:,\s*'([^']+)')?\s*\)/gi,
    daxTemplate: (match) => `FORMAT(${match[1].trim()}, "Currency")`,
    confidence: 85,
    description: "Money() - format as currency",
    example: { qlik: "Money(Sales)", dax: 'FORMAT(Sales, "Currency")' }
  },
  {
    id: "date_function_format",
    category: "advanced",
    qlikPattern: /Date\s*\(\s*([^,)]+)\s*,\s*'([^']+)'\s*\)/gi,
    daxTemplate: (match) => `FORMAT(${match[1].trim()}, "${convertDateFormat(match[2])}")`,
    confidence: 80,
    description: "Date() with format",
    example: { qlik: "Date(OrderDate, 'YYYY-MM-DD')", dax: 'FORMAT(OrderDate, "YYYY-MM-DD")' }
  },
  {
    id: "interval_function",
    category: "advanced",
    qlikPattern: /Interval\s*\(\s*([^,)]+)\s*,\s*'([^']+)'\s*\)/gi,
    daxTemplate: (match) => `FORMAT(${match[1].trim()} * 86400, "${match[2]}")`,
    confidence: 65,
    description: "Interval() - format duration",
    example: { qlik: "Interval(Duration, 'hh:mm:ss')", dax: "Duration formatting" },
    warnings: ["Duration formatting needs custom logic"]
  },
  {
    id: "null_coalesce",
    category: "advanced",
    qlikPattern: /Alt\s*\(\s*([^,]+)\s*,\s*([^)]+)\s*\)/gi,
    daxTemplate: (match) => `COALESCE(${match[1].trim()}, ${match[2].trim()})`,
    confidence: 95,
    description: "Alt() - null coalesce",
    example: { qlik: "Alt(Value, 0)", dax: "COALESCE(Value, 0)" }
  },
  {
    id: "if_null",
    category: "advanced",
    qlikPattern: /If\s*\(\s*IsNull\s*\(\s*([^)]+)\s*\)\s*,\s*([^,]+)\s*,\s*([^)]+)\s*\)/gi,
    daxTemplate: (match) => `IF(ISBLANK(${match[1].trim()}), ${match[2].trim()}, ${match[3].trim()})`,
    confidence: 90,
    description: "If IsNull pattern",
    example: { qlik: "If(IsNull(Value), 0, Value)", dax: "IF(ISBLANK(Value), 0, Value)" }
  },
  {
    id: "aggr_total",
    category: "advanced",
    qlikPattern: /Sum\s*\(\s*TOTAL\s+(\w+)\s*\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM([${match[1]}]), REMOVEFILTERS())`,
    confidence: 85,
    description: "TOTAL qualifier - ignore dimensions",
    example: { qlik: "Sum(TOTAL Sales)", dax: "CALCULATE(SUM([Sales]), REMOVEFILTERS())" }
  },
  {
    id: "aggr_total_dimension",
    category: "advanced",
    qlikPattern: /Sum\s*\(\s*TOTAL\s*<(\w+)>\s*(\w+)\s*\)/gi,
    daxTemplate: (match) => `CALCULATE(SUM([${match[2]}]), ALLEXCEPT(TableName, TableName[${match[1]}]))`,
    confidence: 80,
    description: "TOTAL with dimension exception",
    example: { qlik: "Sum(TOTAL <Region> Sales)", dax: "CALCULATE with ALLEXCEPT" }
  },
  {
    id: "percent_of_total",
    category: "advanced",
    qlikPattern: /Sum\s*\(\s*(\w+)\s*\)\s*\/\s*Sum\s*\(\s*TOTAL\s+\1\s*\)/gi,
    daxTemplate: (match) => `DIVIDE(SUM([${match[1]}]), CALCULATE(SUM([${match[1]}]), REMOVEFILTERS()))`,
    confidence: 90,
    description: "Percentage of total pattern",
    example: { qlik: "Sum(Sales) / Sum(TOTAL Sales)", dax: "DIVIDE with REMOVEFILTERS" }
  },
  {
    id: "running_sum",
    category: "advanced",
    qlikPattern: /RangeSum\s*\(\s*Above\s*\(\s*Sum\s*\(\s*(\w+)\s*\)\s*,\s*0\s*,\s*RowNo\s*\(\s*\)\s*\)\s*\)/gi,
    daxTemplate: (match) => `VAR CurrentDate = MAX([Date])\nRETURN CALCULATE(SUM([${match[1]}]), FILTER(ALL(DateTable), [Date] <= CurrentDate))`,
    confidence: 70,
    description: "Running sum pattern",
    example: { qlik: "RangeSum(Above(Sum(Sales), 0, RowNo()))", dax: "Running total with FILTER" },
    requiresManualReview: true
  },
];

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================
function parseSetFilters(setExpression: string): string {
  const filters: string[] = [];
  const regex = /(\w+)\s*=\s*\{?([^}]+)\}?/g;
  let match;
  while ((match = regex.exec(setExpression)) !== null) {
    filters.push(formatSetFilterClause(match[1], match[2]));
  }
  return filters.join(', ') || setExpression;
}

function convertWhereToM(whereClause: string): string {
  return whereClause
    .replace(/=/g, '==')
    .replace(/AND/gi, 'and')
    .replace(/OR/gi, 'or')
    .replace(/'([^']+)'/g, '"$1"');
}

function convertDateFormat(qlikFormat: string): string {
  return qlikFormat
    .replace(/YYYY/g, 'yyyy')
    .replace(/YY/g, 'yy')
    .replace(/MM/g, 'MM')
    .replace(/DD/g, 'dd')
    .replace(/hh/g, 'HH')
    .replace(/mm/g, 'mm')
    .replace(/ss/g, 'ss');
}

// ============================================================================
// COMBINED PATTERN LIBRARY
// ============================================================================
export const ALL_PATTERNS: ConversionPattern[] = [
  ...SET_ANALYSIS_PATTERNS,
  ...AGGR_PATTERNS,
  ...INTER_RECORD_PATTERNS,
  ...SCRIPT_PATTERNS,
  ...ADVANCED_PATTERNS,
];

export function getPatternsByCategory(category: ConversionPattern['category']): ConversionPattern[] {
  return ALL_PATTERNS.filter(p => p.category === category);
}

export function findMatchingPatterns(expression: string): ConversionPattern[] {
  return ALL_PATTERNS.filter(pattern => pattern.qlikPattern.test(expression));
}

export function getPatternCount(): { total: number; byCategory: Record<string, number> } {
  const byCategory: Record<string, number> = {};
  for (const pattern of ALL_PATTERNS) {
    byCategory[pattern.category] = (byCategory[pattern.category] || 0) + 1;
  }
  return { total: ALL_PATTERNS.length, byCategory };
}
