/**
 * Qlik to DAX Expression Translation Engine
 * Translates QlikScript expressions to Power BI DAX equivalents
 */
import { SET_ANALYSIS_PATTERNS as SET_ANALYSIS_PATTERN_LIB, forceManualRewrite, formatSetLiteral, splitSetValues, isBackingObjectAvailable, isLiteralAggPatternMatch, type PatternContext } from "./services/patternLibrary";
import { parseSetAggregation, translateSimpleSetAnalysis, scoreSetAnalysisConversion } from "./services/simpleSetAnalysis";

export interface TranslatedExpression {
  original: string;
  translated: string;
  type: "measure" | "calculated_column" | "variable";
  confidence: "high" | "medium" | "low";
  warnings: string[];
  /**
   * Task #125: when true, the translated expression is a non-runnable
   * `ERROR("MANUAL_REWRITE_REQUIRED ...")` placeholder. The analyst MUST
   * rewrite by hand — the previous best-effort DAX (which often parsed
   * but referenced phantom tables like `'Dim'[Key]`) has been suppressed
   * to prevent reviewers from accidentally trusting it.
   */
  mustRewrite?: boolean;
  mustRewriteReasons?: string[];
  /**
   * Task #235: true when this result came from the whole-expression pattern
   * library pass (rolling-12, prior-period, YTD/MTD/QTD/prior-year, top-N-rank,
   * basic AGGR, P()/E(), set algebra, dollar-expansion, wildcard). These are
   * authoritative, honestly-flagged translations that the interactive
   * step-by-step converter (`convertSetAnalysisToDax`) does NOT model and must
   * defer to, so the two engines cannot drift into emitting plausible-but-wrong
   * DAX for the same advanced shape. Simple field-modifier shapes are NOT
   * whole-expression hits and never set this flag.
   */
  wholeExprPattern?: boolean;
}

export interface ExpressionTranslationResult {
  measures: TranslatedExpression[];
  calculatedColumns: TranslatedExpression[];
  variables: TranslatedExpression[];
  untranslatable: { expression: string; reason: string }[];
}

/**
 * Task #210: the aggregation wrappers eligible for the runnable
 * `{1}` → CALCULATE(<agg>, REMOVEFILTERS()) port. Deliberately a
 * whitelist — P()/E() and non-aggregation wrappers containing `{1}`
 * must keep flowing to their own handling / the honesty refusal.
 */
const FULL_SET_SIMPLE_AGGS = new Set(["sum", "avg", "count", "min", "max"]);

const QLIK_TO_DAX_FUNCTIONS: Record<string, { dax: string; notes?: string }> = {
  // Aggregation Functions
  "sum": { dax: "SUM" },
  "count": { dax: "COUNT" },
  "avg": { dax: "AVERAGE" },
  "min": { dax: "MIN" },
  "max": { dax: "MAX" },
  "median": { dax: "MEDIAN" },
  "stdev": { dax: "STDEV.S" },
  "rangesum": { dax: "SUMX", notes: "Requires table iteration" },
  "rangecount": { dax: "COUNTX", notes: "Requires table iteration" },
  "rangeavg": { dax: "AVERAGEX", notes: "Requires table iteration" },
  
  // Count Variations
  "distinctcount": { dax: "DISTINCTCOUNT" },
  "countdistinct": { dax: "DISTINCTCOUNT" },
  "nullcount": { dax: "COUNTBLANK" },
  "missingcount": { dax: "COUNTBLANK" },
  
  // Text Functions
  "len": { dax: "LEN" },
  "left": { dax: "LEFT" },
  "right": { dax: "RIGHT" },
  "mid": { dax: "MID" },
  "upper": { dax: "UPPER" },
  "lower": { dax: "LOWER" },
  "trim": { dax: "TRIM" },
  "ltrim": { dax: "TRIM", notes: "DAX TRIM handles both sides" },
  "rtrim": { dax: "TRIM", notes: "DAX TRIM handles both sides" },
  "replace": { dax: "SUBSTITUTE" },
  "substringcount": { dax: "PATHLENGTH", notes: "Requires custom implementation" },
  "capitalize": { dax: "UPPER", notes: "Use UPPER for first letter only requires custom" },
  "purgechar": { dax: "SUBSTITUTE", notes: "Multiple SUBSTITUTE calls needed" },
  "keepchar": { dax: "SUBSTITUTE", notes: "Custom implementation needed" },
  "repeat": { dax: "REPT" },
  "textbetween": { dax: "MID", notes: "Custom logic required" },
  
  // Date Functions
  "year": { dax: "YEAR" },
  "month": { dax: "MONTH" },
  "day": { dax: "DAY" },
  "weekday": { dax: "WEEKDAY" },
  "week": { dax: "WEEKNUM" },
  "weeknum": { dax: "WEEKNUM" },
  "hour": { dax: "HOUR" },
  "minute": { dax: "MINUTE" },
  "second": { dax: "SECOND" },
  "today": { dax: "TODAY" },
  "now": { dax: "NOW" },
  "date": { dax: "DATE" },
  "makedate": { dax: "DATE" },
  "monthname": { dax: "FORMAT", notes: "FORMAT([Date], \"MMMM\")" },
  "dayname": { dax: "FORMAT", notes: "FORMAT([Date], \"dddd\")" },
  "monthstart": { dax: "STARTOFMONTH" },
  "monthend": { dax: "ENDOFMONTH" },
  "yearstart": { dax: "STARTOFYEAR" },
  "yearend": { dax: "ENDOFYEAR" },
  "quarterstart": { dax: "STARTOFQUARTER" },
  "quarterend": { dax: "ENDOFQUARTER" },
  "addmonths": { dax: "EDATE" },
  "addyears": { dax: "DATE", notes: "DATE(YEAR([Date])+n, MONTH([Date]), DAY([Date]))" },
  "networkdays": { dax: "NETWORKDAYS", notes: "Custom calculation needed" },
  "inmonth": { dax: "MONTH", notes: "Use comparison" },
  "inyear": { dax: "YEAR", notes: "Use comparison" },
  "inquarter": { dax: "QUARTER", notes: "Use comparison" },
  
  // Math Functions
  "round": { dax: "ROUND" },
  "ceil": { dax: "CEILING" },
  "floor": { dax: "FLOOR" },
  "abs": { dax: "ABS" },
  "sign": { dax: "SIGN" },
  "sqrt": { dax: "SQRT" },
  "sqr": { dax: "POWER", notes: "POWER([Value], 2)" },
  "pow": { dax: "POWER" },
  "exp": { dax: "EXP" },
  "log": { dax: "LOG" },
  "log10": { dax: "LOG10" },
  "mod": { dax: "MOD" },
  "div": { dax: "QUOTIENT" },
  "frac": { dax: "MOD", notes: "[Value] - INT([Value])" },
  "pi": { dax: "PI" },
  "rand": { dax: "RAND" },
  "randbetween": { dax: "RANDBETWEEN" },
  
  // Logical Functions
  "if": { dax: "IF" },
  "isnull": { dax: "ISBLANK" },
  "isnum": { dax: "ISNUMBER" },
  "istext": { dax: "ISTEXT" },
  "pick": { dax: "SWITCH", notes: "Use SWITCH for index-based selection" },
  "match": { dax: "SWITCH", notes: "SWITCH with TRUE for pattern matching" },
  "alt": { dax: "COALESCE" },
  "coalesce": { dax: "COALESCE" },
  "nullif": { dax: "IF", notes: "IF([A] = [B], BLANK(), [A])" },
  
  // Ranking Functions
  "rank": { dax: "RANKX" },
  "rowno": { dax: "ROWNUMBER", notes: "Requires window context" },
  
  // Financial Functions
  "fv": { dax: "FV" },
  "pv": { dax: "PV" },
  "pmt": { dax: "PMT" },
  "rate": { dax: "RATE" },
  "nper": { dax: "NPER" },
};

const SET_ANALYSIS_PATTERNS = [
  { pattern: /\{<(\w+)=\{([^}]+)\}>\}/g, description: "Simple field selection" },
  { pattern: /\{<(\w+)-=\{([^}]+)\}>\}/g, description: "Field exclusion" },
  { pattern: /\{<(\w+)\+=\{([^}]+)\}>\}/g, description: "Field addition" },
  { pattern: /\{1\}/g, description: "Full set" },
  { pattern: /\{\$\}/g, description: "Current selections" },
  { pattern: /\{1-\$\}/g, description: "Exclude current selections" },
];

export function translateQlikToDAX(
  qlikExpression: string,
  context?: PatternContext,
): TranslatedExpression {
  const original = qlikExpression.trim();
  const warnings: string[] = [];
  let translated = original;
  let confidence: "high" | "medium" | "low" = "high";

  // Must-fix #4 / Sam pre-pilot: Peek()/Previous() are load-order /
  // prior-row functions with no portable DAX. Emit an explicit ERROR()
  // + mustRewrite rather than keeping the unknown fn at silent low
  // confidence (which left punch-list expression_rewrite empty).
  if (/\b(?:Peek|Previous)\s*\(/i.test(original)) {
    const reason = "peek_previous";
    const suggestion =
      "Peek()/Previous() have no portable DAX equivalent — rebuild with EARLIER, OFFSET, or a script-side lag column";
    return {
      original,
      translated: forceManualRewrite(reason, suggestion, original),
      type: determineExpressionType(original),
      confidence: "low",
      warnings: [`[reason:${reason}] ${suggestion}`],
      mustRewrite: true,
      mustRewriteReasons: [reason],
    };
  }

  // Task #54: route the new specific patterns through the library
  // before the legacy regex gets a chance to mangle them. Two tiers:
  // (1) TOKEN_PATTERNS substitute in-place (e.g. [State::Field] inside a
  //     larger expression like If([Comparison::Year]=2024, Sum(Sales), 0)
  //     must preserve the surrounding logic). Token substitution runs
  //     first and continues through the rest of the pipeline.
  // (2) WHOLE_EXPR_PATTERNS replace the entire expression with the
  //     library's authoritative DAX (Sum/Avg/Count wrappers around
  //     P()/E(), set algebra, top-N, YTD, etc.). On hit we short-circuit
  //     and skip cleanup passes (which would over-bracket DAX keywords
  //     like IN/DESC and mangle the trailing /* Qlik: ... */ comment).
  const TOKEN_PATTERN_IDS = new Set(["set_alternate_state_bracket_ref"]);
  const WHOLE_EXPR_PATTERN_IDS = new Set([
    "set_p_function_generic",
    "set_e_function_generic",
    "set_algebra_union",
    "set_algebra_intersect",
    "set_algebra_except",
    "set_algebra_symmetric_diff",
    "set_top_n_rank",
    "set_month_to_date",
    "set_quarter_to_date",
    "set_prior_period_months",
    "set_wildcard_match",
    "set_aggr_basic",
    "set_year_to_date",
    "set_prior_year",
    // Task #186: rolling-12 was previously absent (fell through to the legacy
    // regex which never emitted its reason tag); dollar-expansion Max/Min are
    // now mustRewrite refusals. Route all three through the whole-expr pass so
    // the flag/refusal is honored in the worker engine, not just conversionEngine.
    "set_rolling_12_months",
    "set_dollar_expansion_max",
    "set_dollar_expansion_min",
  ]);
  // Token substitution pass — replace ALL occurrences in-place,
  // accumulating warnings. Task #125: if a token pattern is flagged
  // mustRewrite (bracket-form alternate-state references) the whole
  // expression is locked to a non-runnable ERROR() placeholder and we
  // return immediately — the surrounding logic cannot be safely
  // preserved when one of its operands has no DAX equivalent.
  for (const p of SET_ANALYSIS_PATTERN_LIB) {
    if (!TOKEN_PATTERN_IDS.has(p.id)) continue;
    p.qlikPattern.lastIndex = 0;
    if (typeof p.daxTemplate !== "function") continue;
    const before = translated;
    translated = translated.replace(p.qlikPattern, (...args) => {
      const m = args.slice(0, -2);
      // Honesty guard: leave numeric-literal aggregation arguments
      // untouched (return the original substring) so the legacy
      // translator's literal-aggregation port handles them instead of
      // templating invalid SUM(1)-style DAX.
      if (isLiteralAggPatternMatch(p, m as unknown as RegExpMatchArray)) {
        return args[0] as string;
      }
      return (p.daxTemplate as (match: RegExpMatchArray) => string)(m as unknown as RegExpMatchArray);
    });
    if (translated !== before) {
      if (p.warnings) warnings.push(...p.warnings);
      if (p.mustRewrite) {
        // Lock the WHOLE expression to a non-runnable ERROR()
        // placeholder built from the *original* (un-substituted)
        // input. The in-place substitution above produced a
        // partially-translated string with the error embedded as a
        // sub-expression (e.g. `If(ERROR("…"), 1, 0)`) — that still
        // looks like best-effort DAX around an error, which is
        // exactly what Task #125 forbids. Replace it wholesale.
        const reason = p.mustRewriteReason ?? p.id;
        const suggestion = p.mustRewriteSuggestion
          ?? "Bracket-form alternate-state references have no portable DAX equivalent — rewrite using a CALCULATE() with an explicit comparison filter against the appropriate dimension";
        return {
          original,
          translated: forceManualRewrite(reason, suggestion, original),
          type: determineExpressionType(original),
          confidence: "low",
          warnings,
          mustRewrite: true,
          mustRewriteReasons: [reason],
        };
      }
      // Non-mustRewrite token substitutions stay at high confidence —
      // they produce fully-valid DAX and the worker fidelity tally
      // counts (high + reason note) as auto-translated.
    }
  }
  // Whole-expression pass. Critical: only short-circuit if the regex
  // matches the ENTIRE expression (modulo surrounding whitespace).
  // Otherwise nested forms like `If(X, Sum({<MTDFlag={1}>} Sales), 0)`
  // would collapse to just the inner CALCULATE(DATESMTD(...)), dropping
  // the surrounding If/X/0 logic. Substring matches fall through to
  // the legacy translator pipeline.
  const trimmedOriginal = original.trim();
  let patternLibraryHit = false;
  let bestPatternConfidence = 0;
  // Task #125: mustRewrite hits lock the result and force low confidence.
  let mustRewrite = false;
  const mustRewriteReasons: string[] = [];
  let placeholderResult: string | null = null;
  for (const p of SET_ANALYSIS_PATTERN_LIB) {
    if (!WHOLE_EXPR_PATTERN_IDS.has(p.id)) continue;
    p.qlikPattern.lastIndex = 0;
    const m = p.qlikPattern.exec(trimmedOriginal);
    if (!m) continue;
    if (m[0].trim() !== trimmedOriginal) continue;
    // Honesty guard: a numeric-literal aggregation argument (Sum({1} 1),
    // Count({<F={'X'}>} 1)) would be templated into invalid SUM(1)-style
    // DAX at pattern confidence. Skip the pattern so these fall through
    // to the legacy translator's literal-aggregation port (COUNTROWS +
    // disclosed <TABLE> placeholder / manual refusal).
    if (isLiteralAggPatternMatch(p, m)) continue;
    const dax = typeof p.daxTemplate === "function" ? p.daxTemplate(m, context) : p.daxTemplate;
    // Task #190: when the emitter will materialize this pattern's backing
    // object (marked Date table / ranking measure), promote confidence and
    // emit the non-flagging bound warning instead of the phantom-reference
    // warning. Unbound behavior is unchanged.
    const bound = isBackingObjectAvailable(p, context);
    const effectiveConfidence = bound ? p.boundConfidence ?? p.confidence : p.confidence;
    if (p.mustRewrite) {
      mustRewrite = true;
      if (p.mustRewriteReason) mustRewriteReasons.push(p.mustRewriteReason);
      if (placeholderResult === null) {
        placeholderResult = `${dax} /* Qlik: ${original} */`;
      }
      bestPatternConfidence = Math.max(bestPatternConfidence, effectiveConfidence);
      patternLibraryHit = true;
    } else if (effectiveConfidence > bestPatternConfidence) {
      bestPatternConfidence = effectiveConfidence;
      if (placeholderResult === null) {
        translated = `${dax} /* Qlik: ${original} */`;
      }
      patternLibraryHit = true;
    }
    if (bound && p.boundWarning) {
      warnings.push(p.boundWarning);
    } else if (p.warnings) {
      warnings.push(...p.warnings);
    }
  }
  if (patternLibraryHit) {
    if (placeholderResult !== null) translated = placeholderResult;
    confidence = mustRewrite
      ? "low"
      : bestPatternConfidence >= 85
        ? "high"
        : bestPatternConfidence >= 65
          ? "medium"
          : "low";
    return {
      original,
      translated,
      type: determineExpressionType(original),
      confidence,
      warnings,
      mustRewrite,
      mustRewriteReasons: mustRewrite ? Array.from(new Set(mustRewriteReasons)) : undefined,
      wholeExprPattern: true,
    };
  }

  // Handle set analysis first
  const setAnalysisResult = translateSetAnalysis(original, context);

  // Task #238: consolidate simple field-modifier Set Analysis with the
  // interactive converter. The legacy fallback (`translateSetAnalysis`) above
  // only recognizes the plain `{<Field={val}>}` form — its regex requires a
  // literal `{<`. The very common current-state `{$<Field={val}>}` and the
  // full-set-with-modifiers `{1<...>}` shapes fall through UNTRANSLATED and would
  // be mangled by the function/field/operator passes below into garbage like
  // `{$<[Year]={2024}>} [Sales]`. Route those two shapes through the SAME shared
  // simple parser the interactive `convertSetAnalysisToDax` uses, so the two
  // engines can never emit different DAX for the same input. Advanced shapes
  // ({$1<...>} alternate-state, wildcard, set algebra, P()/E(), `+=`) are caught
  // by `translateSetAnalysis` (hasSetAnalysis=true → mustRewrite) BEFORE this
  // point, so only genuinely simple field selections reach the shared parser.
  if (!setAnalysisResult.hasSetAnalysis) {
    const agg = parseSetAggregation(trimmedOriginal);
    const setExpr = agg?.setExpression.trim() ?? "";
    if (agg && (setExpr.startsWith("$<") || setExpr.startsWith("1<"))) {
      const simple = translateSimpleSetAnalysis(trimmedOriginal);
      if (simple.matched) {
        const { level } = scoreSetAnalysisConversion(simple.dax, simple.warnings, simple.patternsUsed);
        return {
          original,
          translated: simple.dax,
          type: determineExpressionType(original),
          confidence: level,
          warnings: simple.warnings,
        };
      }
    }
  }

  let legacyMustRewrite = false;
  const legacyMustRewriteReasons: string[] = [];
  if (setAnalysisResult.hasSetAnalysis) {
    translated = setAnalysisResult.translated;
    warnings.push(...setAnalysisResult.warnings);
    if (setAnalysisResult.warnings.length > 0) {
      confidence = "medium";
    }
    if (setAnalysisResult.mustRewrite) {
      legacyMustRewrite = true;
      legacyMustRewriteReasons.push(...(setAnalysisResult.mustRewriteReasons ?? []));
      // Replace the converted DAX with the placeholder so it cannot be
      // accidentally executed.
      translated = setAnalysisResult.translated;
      confidence = "low";
    }
  }

  // Translate function calls
  const functionResult = translateFunctions(translated);
  translated = functionResult.translated;
  warnings.push(...functionResult.warnings);
  if (functionResult.warnings.length > 0 && confidence === "high") {
    confidence = "medium";
  }

  // Translate field references
  translated = translateFieldReferences(translated);

  // Translate operators
  translated = translateOperators(translated);

  // Determine expression type
  const type = determineExpressionType(original);

  // Check for untranslatable patterns
  if (hasUntranslatablePatterns(translated)) {
    confidence = "low";
    warnings.push("Contains patterns that may not translate directly to DAX");
  }

  return {
    original,
    translated,
    type,
    confidence,
    warnings,
    mustRewrite: legacyMustRewrite || undefined,
    mustRewriteReasons: legacyMustRewrite ? Array.from(new Set(legacyMustRewriteReasons)) : undefined,
  };
}

/**
 * Must-fix #2: resolve the table COUNTROWS should target for
 * `Sum/Count({…} 1)` ports. When PatternContext.tableName is known
 * (worker / PBIX emitter / ConversionEngine), bind it so the DAX is
 * runnable. Otherwise keep the disclosed `<TABLE>` placeholder and a
 * MANUAL warning — prefer warning-until-bound over silent wrong DAX.
 */
function resolveLiteralAggTable(context?: PatternContext): {
  tableRef: string;
  bound: boolean;
} {
  const name = context?.tableName?.trim();
  if (name) return { tableRef: name, bound: true };
  return { tableRef: "<TABLE>", bound: false };
}

function translateSetAnalysis(expression: string, context?: PatternContext): {
  hasSetAnalysis: boolean;
  translated: string;
  warnings: string[];
  // Task #125: when true the legacy fallback detected an advanced
  // shape (P()/E(), alternate-state, set algebra, wildcard) that the
  // whole-expression library couldn't terminate. We refuse to ship the
  // best-effort DAX and emit a non-runnable placeholder instead.
  mustRewrite?: boolean;
  mustRewriteReasons?: string[];
} {
  const warnings: string[] = [];
  let translated = expression;
  let hasSetAnalysis = false;
  const mustRewriteReasons: string[] = [];
  const { tableRef, bound: tableBound } = resolveLiteralAggTable(context);

  // Pattern: Sum({<Year={2024}>} Sales) -> CALCULATE(SUM([Sales]), [Year] = 2024)
  const setAnalysisRegex = /(\w+)\s*\(\s*\{<([^>]+)>\}\s*([^)]+)\)/gi;
  
  translated = expression.replace(setAnalysisRegex, (match, func, setExpr, field) => {
    hasSetAnalysis = true;
    const daxFunc = QLIK_TO_DAX_FUNCTIONS[func.toLowerCase()]?.dax || func.toUpperCase();
    const filters = parseSetExpression(setExpr);
    const cleanField = field.trim();
    const filterStr = filters.join(", ");

    // Qlik's `Sum({<…>} 1)` / `Count({<…>} 1)` idiom counts rows under the
    // set filters. Wrapping the literal (`SUM(1)`) is NOT legal DAX — SUM
    // takes a column — so the old output was invalid DAX shipped without a
    // warning. Port the idiom to COUNTROWS; bind the owning table from
    // PatternContext when known, otherwise keep a disclosed <TABLE>
    // placeholder (same manual-completion contract as ApplyMap's
    // <KEY_COL>/<VALUE_COL>). Other literal aggregations are flagged for a
    // manual rewrite instead of fabricating a plausible-looking wrapper.
    if (/^\d+(?:\.\d+)?$/.test(cleanField)) {
      const lower = func.toLowerCase();
      const rows = filters.length > 0 ? `CALCULATE(COUNTROWS(${tableRef}), ${filterStr})` : `COUNTROWS(${tableRef})`;
      if (lower === "count" || (lower === "sum" && cleanField === "1")) {
        if (!tableBound) {
          warnings.push(
            `[reason:literal_agg_countrows] ${func}({<…>} ${cleanField}) counts rows under the set filters — rewritten to COUNTROWS(<TABLE>). MANUAL: replace <TABLE> with the owning table name before publishing.`,
          );
        }
        return rows;
      }
      if (lower === "sum") {
        if (!tableBound) {
          warnings.push(
            `[reason:literal_agg_countrows] Sum({<…>} ${cleanField}) = ${cleanField} × row count — rewritten to ${cleanField} * COUNTROWS(<TABLE>). MANUAL: replace <TABLE> with the owning table name before publishing.`,
          );
        }
        return `${cleanField} * ${rows}`;
      }
      warnings.push(
        `${func}() over the numeric literal ${cleanField} has no direct DAX equivalent - manual rewrite required`,
      );
      return match;
    }

    if (filters.length > 0) {
      // Return the translated expression without field brackets - they'll be added later
      return `CALCULATE(${daxFunc}(${cleanField}), ${filterStr})`;
    }
    return `${daxFunc}(${cleanField})`;
  });

  // Handle full set {1} (ignore ALL selections). Task #210: the simple
  // aggregation wrappers are RUNNABLE without any table context —
  // no-argument REMOVEFILTERS() inside CALCULATE clears the filter context
  // of the ENTIRE model, which is exactly Qlik `{1}` (RLS still applies,
  // matching section access under `{1}`). The pattern library's
  // `set_full_set` entry stays preferred when the engine has table context
  // (it emits ALL(<table>)); this branch fixes the batch / direct-translate
  // paths that used to stamp a manual-rewrite placeholder on trivially
  // portable shapes like `Count({1} Sales)`. Function mapping mirrors the
  // `{<...>}` branch above (QLIK_TO_DAX_FUNCTIONS lookup) so both set
  // shapes translate aggregations identically.
  if (translated.includes("{1}")) {
    let convertedFullSet = false;
    translated = translated.replace(
      /\b([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*\{\s*1\s*\}\s*([^(){}]+)\)/g,
      (whole, func: string, arg: string) => {
        const key = func.toLowerCase();
        // Whitelist real aggregations only — P()/E() and other wrappers
        // that can contain `{1}` must fall through to their own handling
        // (or the honesty refusal below), never a bogus CALCULATE.
        if (!FULL_SET_SIMPLE_AGGS.has(key)) return whole;
        const cleanArg = arg.trim();
        // Literal-argument idiom: `Count({1} 1)` / `Sum({1} 1)` count ALL
        // rows. `COUNT(1)`/`SUM(1)` are not legal DAX (column required) —
        // port to COUNTROWS over a disclosed <TABLE> placeholder; other
        // aggregations over a literal fall through to the honest refusal.
        if (/^\d+(?:\.\d+)?$/.test(cleanArg)) {
          if (key === "count" || (key === "sum" && cleanArg === "1")) {
            convertedFullSet = true;
            if (!tableBound) {
              warnings.push(
                `[reason:literal_agg_countrows] ${func}({1} ${cleanArg}) counts all rows — rewritten to CALCULATE(COUNTROWS(<TABLE>), REMOVEFILTERS()). MANUAL: replace <TABLE> with the owning table name before publishing.`,
              );
            }
            return `CALCULATE(COUNTROWS(${tableRef}), REMOVEFILTERS())`;
          }
          if (key === "sum") {
            // Parity with the `{<…>}` and `{$}` literal ports: Sum({1} N)
            // = N × total row count.
            convertedFullSet = true;
            if (!tableBound) {
              warnings.push(
                `[reason:literal_agg_countrows] Sum({1} ${cleanArg}) = ${cleanArg} × row count of ALL rows — rewritten to ${cleanArg} * CALCULATE(COUNTROWS(<TABLE>), REMOVEFILTERS()). MANUAL: replace <TABLE> with the owning table name before publishing.`,
              );
            }
            return `${cleanArg} * CALCULATE(COUNTROWS(${tableRef}), REMOVEFILTERS())`;
          }
          return whole;
        }
        const daxFunc = QLIK_TO_DAX_FUNCTIONS[key]?.dax || func.toUpperCase();
        convertedFullSet = true;
        return `CALCULATE(${daxFunc}(${cleanArg}), REMOVEFILTERS())`;
      },
    );
    if (convertedFullSet) {
      hasSetAnalysis = true;
      warnings.push(
        "Full set `{1}` → CALCULATE(<agg>, REMOVEFILTERS()): ignores every filter/slicer in the model (RLS still applies — parity with Qlik section access under {1})",
      );
    }
  }
  // Shapes the inline port above could not cover (nested parentheses in the
  // aggregation argument, non-aggregation wrappers): per the honesty policy,
  // emit a non-runnable ERROR() placeholder instead of plausible-but-wrong
  // DAX.
  if (translated.includes("{1}")) {
    warnings.push(
      "[reason:set_full_set] Full set `{1}` (ignore all selections) — non-runnable ERROR() placeholder emitted; port to CALCULATE(<agg>, ALL(<table>)) / REMOVEFILTERS(<table>) with the real table name",
    );
    hasSetAnalysis = true;
    mustRewriteReasons.push("set_full_set");
    translated = forceManualRewrite(
      "set_full_set",
      "Wrap the aggregation in CALCULATE(<agg>, ALL(<table>)) or REMOVEFILTERS(<table>) with the real table name to ignore all selections",
      expression,
    );
  }

  // Handle current selection {$}
  if (translated.includes("{$}")) {
    // Literal-argument idiom FIRST: `Count({$} 1)` / `Sum({$} N)` count/sum
    // rows under the CURRENT selections — which is DAX's default filter
    // context, so the honest port is plain COUNTROWS over a disclosed
    // <TABLE> placeholder (no CALCULATE needed). Without this guard the
    // blanket strip below leaves `SUM( 1)`-style invalid DAX. Mirrors the
    // `{<…>}` / `{1}` literal-aggregation guards above.
    let dollarLiteralRefused = false;
    translated = translated.replace(
      /\b([A-Za-z_][A-Za-z0-9_]*)\s*\(\s*\{\s*\$\s*\}\s*([^(){}]+)\)/g,
      (whole, func: string, arg: string) => {
        const key = func.toLowerCase();
        if (!FULL_SET_SIMPLE_AGGS.has(key)) return whole;
        const cleanArg = arg.trim();
        if (!/^\d+(?:\.\d+)?$/.test(cleanArg)) return whole;
        hasSetAnalysis = true;
        if (key === "count" || (key === "sum" && cleanArg === "1")) {
          if (!tableBound) {
            warnings.push(
              `[reason:literal_agg_countrows] ${func}({$} ${cleanArg}) counts rows under the current selections — DAX's default filter context — rewritten to COUNTROWS(<TABLE>). MANUAL: replace <TABLE> with the owning table name before publishing.`,
            );
          }
          return `COUNTROWS(${tableRef})`;
        }
        if (key === "sum") {
          if (!tableBound) {
            warnings.push(
              `[reason:literal_agg_countrows] Sum({$} ${cleanArg}) = ${cleanArg} × row count under current selections — rewritten to ${cleanArg} * COUNTROWS(<TABLE>). MANUAL: replace <TABLE> with the owning table name before publishing.`,
            );
          }
          return `${cleanArg} * COUNTROWS(${tableRef})`;
        }
        dollarLiteralRefused = true;
        warnings.push(
          `${func}() over the numeric literal ${cleanArg} has no direct DAX equivalent - manual rewrite required`,
        );
        return whole;
      },
    );
    // Blanket strip — skipped when a literal-aggregation refusal above must
    // keep its Qlik `{$}` remnant visible (stripping would turn it into
    // plausible-but-invalid `AVERAGE(3)`-style DAX).
    if (!dollarLiteralRefused && translated.includes("{$}")) {
      translated = translated.replace(/\{\$\}/g, "");
      warnings.push("Removed {$} (current selections) - DAX uses filter context by default");
      hasSetAnalysis = true;
    }
  }

  // Sprint #11: detect advanced Set Analysis patterns we cannot safely
  // auto-translate, and flag them for manual review with a *specific*
  // notes string the translation report can group on. These do not throw —
  // we still emit the original (or partial) DAX so a human can finish the
  // job without losing context.

  // P()/E() — possible/excluded values. e.g. Sum({<Country=P({1<Year={2023}>}Country)>} Sales)
  // The DAX equivalent depends on the specific intent (often CALCULATETABLE +
  // VALUES) and cannot be inferred from syntax alone, so we tag as low.
  // Task #54: P()/E() generalized patterns are now translated by
  // patternLibrary (set_p_function_generic / set_e_function_generic) for
  // Sum|Avg|Count|Min|Max wrappers. We still emit a low-confidence reason
  // tag here for the *unrecognized* shapes (nested P() chains, P() inside
  // arithmetic, etc.) so the report can group them.
  if (/\b[PE]\s*\(\s*\{/i.test(expression)) {
    warnings.push(
      "[reason:set_p_e_function] Set Analysis P()/E() — non-runnable ERROR() placeholder emitted; rewrite as CALCULATETABLE(VALUES(<Field>), <filters>)",
    );
    hasSetAnalysis = true;
    mustRewriteReasons.push("set_p_e_function");
    translated = forceManualRewrite(
      "set_p_e_function",
      "Port to CALCULATETABLE(VALUES(<Field>), <filters>); for E(), use EXCEPT(VALUES(<Field>), CALCULATETABLE(...))",
      expression,
    );
  }

  // Alternate-state references: {$1<...>}, {$_1<...>}, {[State Name]<...>}.
  // Power BI has no built-in alternate-states concept; the usual port is to
  // separate measures bound to bookmark states or to use SELECTEDVALUE +
  // disconnected slicer tables.
  if (/\{\$_?\d+(<|\})/.test(expression) || /\{\[[^\]]+\]\s*</.test(expression)) {
    warnings.push(
      "[reason:set_alternate_state] Alternate-state reference — non-runnable ERROR() placeholder emitted; port to bookmark-bound measures or disconnected slicer tables",
    );
    hasSetAnalysis = true;
    mustRewriteReasons.push("set_alternate_state");
    translated = forceManualRewrite(
      "set_alternate_state",
      "Port to bookmark-bound measures or SELECTEDVALUE() over a disconnected slicer table",
      expression,
    );
  }

  // Set algebra: {1+$}, {$*<Year={2024}>}, {1-$<Country={'US'}>},
  // {1/$} (symmetric difference). Task #125 review: include `/` in
  // the legacy fallback regex so non-Sum / non-pattern-library shapes
  // using symmetric-diff still trip the placeholder lock for parity
  // with the pattern-library coverage.
  if (/\{[^{}]*\}\s*[+*\-/]\s*\{[^{}]*\}/.test(expression) || /\{[1\$][_\d]*\s*[+*\-/]\s*[\$1\[]/.test(expression)) {
    warnings.push(
      "[reason:set_algebra] Set algebra operator (+/*/-//) between sets — non-runnable ERROR() placeholder emitted; rewrite as UNION/INTERSECT/EXCEPT/symmetric-diff(CALCULATETABLE(VALUES(<Dim>), …), …)",
    );
    hasSetAnalysis = true;
    mustRewriteReasons.push("set_algebra");
    translated = forceManualRewrite(
      "set_algebra",
      "Rewrite as UNION/INTERSECT/EXCEPT/symmetric-diff over CALCULATETABLE(VALUES(<Dim>), <filters>); pick the dimension you operate on",
      expression,
    );
  }

  // Search expressions: {<Country={"A*"}>} (wildcard) and
  // {<Sales={">1000"}>} (numeric search). Wildcards in Qlik translate to
  // SEARCH/SUBSTITUTE patterns in DAX, not equality.
  if (/=\s*\{\s*"[^"]*[*?][^"]*"\s*\}/.test(expression)) {
    warnings.push(
      "[reason:set_wildcard] Wildcard search ({\"...*...\"}) — non-runnable ERROR() placeholder emitted; port to CONTAINSSTRING()/SEARCH(), not equality",
    );
    hasSetAnalysis = true;
    mustRewriteReasons.push("set_wildcard");
    translated = forceManualRewrite(
      "set_wildcard",
      "Replace equality on \"A*\" with CONTAINSSTRING(<Field>, \"A\") or SEARCH(\"A\", <Field>, 1, BLANK())",
      expression,
    );
  }

  // Additive set `Field+={...}` UNIONS values INTO the current selection
  // ("current selection OR these values"). There is no clean, verifiable DAX
  // equivalent — it depends on the live slicer state. The naive `IN {...} ||
  // TRUE` form is a vacuous always-true predicate that silently removes ALL
  // filtering on the field, and the legacy parser otherwise drops the `+=`
  // constraint entirely (the `=` regex can't see `+=`). Per the honesty policy
  // emit a non-runnable ERROR() placeholder (mirrors patternLibrary
  // set_field_addition) instead of plausible-but-wrong DAX.
  if (/\w+\s*\+=\s*\{/.test(expression)) {
    warnings.push(
      "[reason:set_field_addition] Additive set (`+=`) unions with the current selection — no clean DAX equivalent; non-runnable ERROR() placeholder emitted (the old `IN {...} || TRUE` form silently removed all filtering). Faithful only when the field is NOT a visual dimension; on the visual axis Qlik adds extra rows a measure cannot",
    );
    hasSetAnalysis = true;
    mustRewriteReasons.push("set_field_addition");
    translated = forceManualRewrite(
      "set_field_addition",
      "Additive set (Qlik `+=`) unions members INTO the current selection. When the field is NOT a visual dimension this is faithful: CALCULATE(SUM('Table'[Measure]), FILTER(ALL('Table'[Field]), 'Table'[Field] IN VALUES('Table'[Field]) || 'Table'[Field] IN {added members})). WARNING: if the field IS on the visual axis this is WRONG — Qlik adds the members as extra rows (a measure cannot), so rebuild with a disconnected slicer table",
      expression,
    );
  }

  return {
    hasSetAnalysis,
    translated,
    warnings,
    mustRewrite: mustRewriteReasons.length > 0,
    mustRewriteReasons: mustRewriteReasons.length > 0 ? Array.from(new Set(mustRewriteReasons)) : undefined,
  };
}

/**
 * Task #54: stable reason → human label map. The `[reason:KEY]` prefix on
 * translator/pattern warnings is the grouping key the conversion-report
 * Expressions tab tallies. New patterns must register their reason key
 * here so the UI shows a label instead of the raw key.
 *
 * Task #189: the label text now lives in `shared/reasonLabels.ts` — the single
 * source of truth shared by the server and every client consumer, so the two
 * sides can never disagree on a label. This alias preserves the historic
 * `SET_ANALYSIS_REASON_LABELS` name for existing imports.
 */
export { EXPRESSION_REASON_LABELS as SET_ANALYSIS_REASON_LABELS } from "@shared/reasonLabels";

/**
 * Task #54 (round 5): reason keys that mean "the legacy translator
 * detected a Set Analysis shape it could NOT auto-translate" — i.e.
 * the analyst must rewrite by hand. The worker fidelity tally uses
 * this set to distinguish:
 *   - medium-confidence + manual-review reason → flagged (legacy
 *     fallback for nested P() chains, non-Sum wildcard wrappers,
 *     `{$1<...>}` alternate-state, untranslated set algebra)
 *   - medium-confidence + informational reason → auto-translated
 *     (e.g. token-substituted [State::Field] which produces valid
 *     SELECTEDVALUE DAX but the legacy pipeline downgrades confidence
 *     because of unrelated function/field detection)
 *   - high-confidence → always auto-translated (Task #54 patterns)
 *   - low-confidence → always flagged
 */
export const MANUAL_REVIEW_REASON_KEYS = new Set<string>([
  "peek_previous",
  "set_p_e_function",
  "set_alternate_state",
  "set_algebra",
  "set_wildcard",
  "set_field_addition",
  "set_exclude_current",
  "set_full_set",
  // Task #186: phantom-reference patterns. The DAX shape is right but it
  // references a table/measure the single-table output model lacks
  // (DateTable[Date] for time-intelligence, [RankingMeasure] for TOPN), so
  // it throws at model load. Dropped to MEDIUM confidence in patternLibrary;
  // registering the reason key here makes the worker fidelity tally FLAG them
  // (medium + manual-review reason → flagged) instead of crediting faithful.
  "set_top_n_rank",
  "set_month_to_date",
  "set_quarter_to_date",
  "set_year_to_date",
  "set_prior_period_months",
  "set_prior_year",
  "set_rolling_12_months",
  // $(=Max/Min(...)) dollar-expansion is a mustRewrite refusal (silent
  // selection-divergence) — always low confidence, but keep the key here so
  // its flaggedReasons tally carries a stable, groupable label.
  "set_dollar_expansion",
]);

/**
 * Extracts `[reason:KEY]` tokens from a list of warnings so the worker
 * can stamp `expressionFidelity.flaggedReasons[KEY]++`. Unknown reasons
 * (no entry in `SET_ANALYSIS_REASON_LABELS`) still get counted under
 * their raw key — better surface drift than swallow it.
 */
export function extractReasonKeys(warnings: string[]): string[] {
  const keys: string[] = [];
  for (const w of warnings) {
    const m = w.match(/\[reason:([a-z0-9_]+)\]/i);
    if (m) keys.push(m[1]);
  }
  return keys;
}

function parseSetExpression(setExpr: string): string[] {
  const filters: string[] = [];

  // Qlik field exclusion `Field-={...}` SUBTRACTS values from the CURRENT
  // selection. A bare `NOT(...)` boolean filter would REPLACE any ambient
  // slicer selection on that field instead of narrowing it — silently wrong on
  // a filtered clinical dashboard. KEEPFILTERS preserves the ambient selection
  // and intersects the exclusion with it, exactly matching Qlik's
  // subtract-from-current semantics (mirrors patternLibrary set_field_exclusion).
  // NOTE: the general `=` regex below cannot see `-=` (a `-` sits immediately
  // before the `=`), so before this dedicated pass the `-=` constraint was
  // dropped ENTIRELY — a silent filter loss with no warning. We emit the
  // legacy path's native `[F] = v` / `|| ` comparison form (NOT the `IN {...}`
  // form) on purpose: `translateFieldReferences` runs downstream and would
  // bracket the bare `IN` keyword into `[IN]`, corrupting the DAX.
  // Field captures are dot-tolerant ([\w.]+): real Qlik models routinely use
  // dotted FIELD names (e.g. `Country.Region` — dots are ordinary characters
  // in Qlik field names, not qualifiers). The old `\w+` capture matched only
  // the segment after the last dot, silently emitting a filter on a
  // NONEXISTENT field (`[Region]` instead of [Country.Region]). Only the
  // field side broadens — value captures stay untouched (see the multi-value
  // swallowing incident in the set-analysis history).
  const fieldExclusionRegex = /([\w.]+)\s*-=\s*\{([^}]*)\}/g;
  let exMatch;
  while ((exMatch = fieldExclusionRegex.exec(setExpr)) !== null) {
    const [, field, valuesStr] = exMatch;
    // Quote-aware split + shared literal typing (numeric unquoted, string
    // quoted, embedded `"` escaped) — a naive `.split(",")` would mangle a
    // quoted value that itself contains a comma (e.g. {'Smith, Jr'}), silently
    // excluding the WRONG members. We keep the `[F] = v || ...` comparison form
    // (NOT `IN {...}`) on purpose — see the block comment above.
    const values = splitSetValues(valuesStr);
    if (values.length === 0) continue;
    const eq = values.map(v => `[${field}] = ${formatSetLiteral(v)}`);
    const inner = eq.length > 1 ? `(${eq.join(" || ")})` : eq[0];
    filters.push(`KEEPFILTERS(NOT(${inner}))`);
  }

  // Parse field=value patterns including list values like {<Field={'A','B'}>}
  // Pattern: FieldName={value} or FieldName={'value1','value2'} or FieldName={Value1,Value2}
  const fieldValueRegex = /([\w.]+)\s*=\s*\{([^}]*)\}/g;
  let match;
  
  while ((match = fieldValueRegex.exec(setExpr)) !== null) {
    const [, field, valuesStr] = match;
    
    // Preserve the source's quoting so formatSetLiteral can honour it: a bare
    // numeric literal ({2024}) stays an unquoted number, a quoted literal
    // ({'2024'} / {'East'}) becomes a DAX string. Range operators are detected
    // on a quote-stripped copy so a search literal like {">100"} still parses.
    const rawValues = splitSetValues(valuesStr);
    
    if (rawValues.length > 1) {
      // Multiple values - use IN pattern with || (OR)
      const conditions = rawValues.map(v => `[${field}] = ${formatSetLiteral(v)}`);
      filters.push(`(${conditions.join(" || ")})`);
    } else if (rawValues.length === 1) {
      const rawValue = rawValues[0];
      const stripped = rawValue.replace(/['"]/g, "");
      
      // Handle range operators like >=, <=, >, <
      if (stripped.match(/^[><=]/)) {
        const operator = stripped.match(/^([><=]+)/)?.[1] || "=";
        const numValue = stripped.replace(/^[><=]+/, "");
        filters.push(`[${field}] ${operator} ${numValue}`);
      } else {
        filters.push(`[${field}] = ${formatSetLiteral(rawValue)}`);
      }
    }
  }
  
  // Also handle simple Field=Value patterns without braces
  const simpleFieldValueRegex = /([\w.]+)\s*=\s*([^,}\s]+)(?![^{]*\})/g;
  while ((match = simpleFieldValueRegex.exec(setExpr)) !== null) {
    const [fullMatch, field, value] = match;
    // Skip if already processed
    if (filters.some(f => f.includes(`[${field}]`))) continue;
    
    filters.push(`[${field}] = ${formatSetLiteral(value)}`);
  }
  
  return filters;
}

function translateFunctions(expression: string): { translated: string; warnings: string[] } {
  const warnings: string[] = [];
  let translated = expression;

  // Handle Count(DISTINCT field) -> DISTINCTCOUNT([field]) first
  // Support both FieldName and [Field Name] patterns. The bare-field capture
  // is dot-tolerant: `Count(DISTINCT Country.CodeThreeLetters)` must become
  // DISTINCTCOUNT([Country.CodeThreeLetters]) — with `\w+` the shape failed
  // to match, fell through to the generic pass, and the stranded DISTINCT
  // keyword got bracketed into invalid `COUNT([DISTINCT] …)`.
  translated = translated.replace(/\bCount\s*\(\s*DISTINCT\s+\[([^\]]+)\]\s*\)/gi, (match, field) => {
    return `DISTINCTCOUNT([${field}])`;
  });
  translated = translated.replace(/\bCount\s*\(\s*DISTINCT\s+([\w.]+)\s*\)/gi, (match, field) => {
    return `DISTINCTCOUNT([${field}])`;
  });

  // ApplyMap('MapTable', KeyExpr [, defaultExpr]) -> LOOKUPVALUE rewrite.
  // Qlik's ApplyMap is the canonical mapping-table lookup; Power BI's
  // equivalent is LOOKUPVALUE against a mapping table modeled with key/value
  // columns. The mapping table's actual key/value column NAMES come from the
  // analyst's MAPPING LOAD field aliases (preserved by `emitMappingHelper`
  // in `powerQueryEmitter.ts`) and are not visible at expression-translation
  // time. We therefore emit LOOKUPVALUE with `<KEY_COL>` / `<VALUE_COL>`
  // placeholders + a "low" confidence signal + a manual-review warning so
  // the analyst is forced to substitute the real column names before the
  // expression is executable. This avoids shipping a syntactically valid
  // but semantically wrong DAX expression that points at columns that may
  // not exist on the mapping table.
  translated = translated.replace(
    /\bApplyMap\s*\(\s*'([^']+)'\s*,\s*([^,)]+?)(?:\s*,\s*([^)]+))?\s*\)/gi,
    (_match, mapName: string, keyExpr: string, defaultExpr?: string) => {
      warnings.push(
        `[reason:applymap_lookupvalue] ApplyMap('${mapName}', …) was rewritten to LOOKUPVALUE(${mapName}[<VALUE_COL>], ${mapName}[<KEY_COL>], …). MANUAL: replace <KEY_COL>/<VALUE_COL> with the MAPPING LOAD's declared key/value field aliases before publishing.`,
      );
      const tail = defaultExpr ? `, ${defaultExpr.trim()}` : "";
      return `LOOKUPVALUE(${mapName}[<VALUE_COL>], ${mapName}[<KEY_COL>], ${keyExpr.trim()}${tail})`;
    },
  );

  // Concat([DISTINCT] field, 'delim') → CONCATENATEX. Qlik's Concat is a
  // string-aggregation over rows (or distinct values); the DAX equivalent
  // needs an explicit table argument that is not visible at
  // expression-translation time, so emit a <TABLE> placeholder + a
  // manual-review warning — the same honesty contract as the ApplyMap →
  // LOOKUPVALUE rewrite above. Only the literal-delimiter shape rewrites;
  // anything fancier falls through to the problematic-pattern flag.
  translated = translated.replace(
    /\bConcat\s*\(\s*(DISTINCT\s+)?([\w.]+)\s*,\s*('[^']*'|"[^"]*")\s*\)/gi,
    (_match, distinct: string | undefined, field: string, delim: string) => {
      const d = delim.startsWith("'") ? `"${delim.slice(1, -1)}"` : delim;
      warnings.push(
        `[reason:concat_concatenatex] Concat(${distinct ?? ""}${field}, …) was rewritten to CONCATENATEX over ${distinct ? `VALUES(<TABLE>[${field}])` : "<TABLE>"}. MANUAL: replace <TABLE> with the owning table name (and verify row vs distinct-value semantics) before publishing.`,
      );
      return distinct
        ? `CONCATENATEX(VALUES(<TABLE>[${field}]), <TABLE>[${field}], ${d})`
        : `CONCATENATEX(<TABLE>, [${field}], ${d})`;
    },
  );

  // Match function calls: FunctionName(args)
  const funcRegex = /\b(\w+)\s*\(/gi;
  
  translated = translated.replace(funcRegex, (match, funcName) => {
    const lowerFunc = funcName.toLowerCase();
    const mapping = QLIK_TO_DAX_FUNCTIONS[lowerFunc];
    
    if (mapping) {
      if (mapping.notes) {
        warnings.push(`${funcName}() -> ${mapping.dax}(): ${mapping.notes}`);
      }
      return `${mapping.dax}(`;
    }
    
    // Skip DAX keywords that we've already translated — including the
    // functions this translator EMITS itself (REMOVEFILTERS from the
    // full-set {1} port, KEEPFILTERS from exclusion sets, COUNTROWS from
    // the literal-aggregation port, CONCATENATEX from the Concat rewrite,
    // LOOKUPVALUE from the ApplyMap rewrite); warning "Unknown function"
    // about our own output confuses operators.
    const daxKeywords = ["calculate", "distinctcount", "sum", "count", "average", "min", "max", "if", "filter", "all", "values", "removefilters", "keepfilters", "countrows", "concatenatex", "lookupvalue"];
    if (daxKeywords.includes(lowerFunc)) {
      return match;
    }

    // Qlik constructs we RECOGNIZE but intentionally do not auto-translate
    // here — calling them "Unknown function" was misleading (Qlik is
    // case-insensitive, so lowercase `aggr(` is still Aggr). Name the
    // construct and the manual port honestly; the problematic-pattern flag
    // downstream already drives confidence to low.
    const knownManualQlik: Record<string, string> = {
      aggr: "Aggr() nested aggregation — unmatched shapes need a manual SUMMARIZE/ADDCOLUMNS port (basic shapes auto-translate via the pattern library)",
      concat: "Concat() without a literal delimiter — needs a manual CONCATENATEX port over the owning table",
    };
    if (knownManualQlik[lowerFunc]) {
      warnings.push(`${funcName}(): ${knownManualQlik[lowerFunc]}`);
      return match;
    }

    // Unknown function - keep as-is but warn
    if (!["and", "or", "not"].includes(lowerFunc)) {
      warnings.push(`Unknown function: ${funcName}() - kept unchanged`);
    }
    return match;
  });

  return { translated, warnings };
}

function translateFieldReferences(expression: string): string {
  // Qlik uses FieldName, DAX uses [FieldName]
  // This is a simplified approach - more robust parsing would be needed for production
  
  let translated = expression;
  
  // First, preserve strings by replacing them with placeholders
  const strings: string[] = [];
  translated = translated.replace(/"([^"]*)"/g, (match, content) => {
    strings.push(`"${content}"`);
    return `__STRING_${strings.length - 1}__`;
  });
  translated = translated.replace(/'([^']*)'/g, (match, content) => {
    // Convert single quotes to double quotes for DAX
    strings.push(`"${content}"`);
    return `__STRING_${strings.length - 1}__`;
  });
  
  // Preserve already-qualified DAX table-column references (e.g. emitted by
  // the ApplyMap rewrite as `OrderStatusMap[Value]`). Without this guard the
  // word-bracketing pass below would absorb the table identifier into the
  // following bracket placeholder and emit invalid `[OrderStatusMap[Value]]`.
  const brackets: string[] = [];
  translated = translated.replace(
    /\b([A-Za-z_][A-Za-z0-9_]*)\s*\[([^\]]+)\]/g,
    (_m, table: string, col: string) => {
      brackets.push(`${table}[${col}]`);
      return `__BRACKET_${brackets.length - 1}__`;
    },
  );
  // Preserve any remaining bare bracket references.
  translated = translated.replace(/\[([^\]]+)\]/g, (_m, content: string) => {
    brackets.push(`[${content}]`);
    return `__BRACKET_${brackets.length - 1}__`;
  });
  // Preserve manual-completion placeholders (<TABLE>, <KEY_COL>, <VALUE_COL>
  // from the ApplyMap/Concat/literal-aggregation rewrites): without this the
  // word-bracketing pass below would corrupt `<TABLE>` into `<[TABLE]>`.
  translated = translated.replace(/<[A-Z_]+>/g, (m) => {
    brackets.push(m);
    return `__BRACKET_${brackets.length - 1}__`;
  });
  // Must-fix #2: preserve COUNTROWS(<table>) so the word-bracketing pass
  // does not turn a bound table into invalid COUNTROWS([EdVisits]). Unbound
  // COUNTROWS(<TABLE>) is already covered by the placeholder guard above
  // (inner token becomes __BRACKET_n__ first); this also covers bound forms.
  translated = translated.replace(
    /\bCOUNTROWS\s*\(\s*([^)]+?)\s*\)/gi,
    (_m, inner: string) => {
      brackets.push(`COUNTROWS(${inner.trim()})`);
      return `__BRACKET_${brackets.length - 1}__`;
    },
  );
  
  // DAX keywords that should not be bracketed
  const daxKeywords = ["SUM", "COUNT", "AVERAGE", "MIN", "MAX", "IF", "CALCULATE", "ALL", "FILTER", "VALUES", "AND", "OR", "NOT", "TRUE", "FALSE", "BLANK", "DISTINCTCOUNT", "MEDIAN", "STDEV", "YEAR", "MONTH", "DAY", "DATE", "FLOOR", "CEILING", "TODAY", "NOW", "FORMAT", "LEFT", "RIGHT", "MID", "LEN", "UPPER", "LOWER", "TRIM", "ROUND", "ABS", "SQRT", "POWER", "INT", "DIVIDE", "RELATED", "LOOKUPVALUE", "SWITCH", "CONCATENATE", "SUMX", "AVERAGEX", "COUNTX", "MINX", "MAXX", "FIRSTDATE", "LASTDATE", "DATEADD", "DATEDIFF", "EOMONTH", "STARTOFMONTH", "ENDOFMONTH", "STARTOFYEAR", "ENDOFYEAR"];
  
  // Convert Qlik-style field references to DAX brackets
  // Pattern: standalone words that look like field names (not in quotes, not
  // function names). Dotted identifiers (`Country.Region`) are ONE token —
  // dots are ordinary characters in Qlik field names, not qualifiers. The
  // old per-word pass bracketed each segment separately, emitting invalid
  // `[Country].[Region]` for a field that exists only as [Country.Region].
  translated = translated.replace(/\b([A-Z][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\b(?!\s*\()/g, (match, field) => {
    if (daxKeywords.includes(field.toUpperCase())) {
      return match;
    }
    // Skip string/bracket placeholders
    if (field.startsWith("__STRING_") || field.startsWith("__BRACKET_")) {
      return match;
    }
    return `[${field}]`;
  });

  // Clean up any double brackets
  translated = translated.replace(/\[\[/g, "[").replace(/\]\]/g, "]");

  // Restore brackets in reverse so nested placeholders (e.g.
  // COUNTROWS(__BRACKET_k__) where k is an inner <TABLE> token) expand
  // correctly. Forward restore left `COUNTROWS(__BRACKET_k__)` literal in
  // the output and defeated hasUntranslatablePatterns / unbound honesty.
  for (let idx = brackets.length - 1; idx >= 0; idx--) {
    translated = translated.replace(`__BRACKET_${idx}__`, brackets[idx]!);
  }

  // Restore strings
  strings.forEach((str, idx) => {
    translated = translated.replace(`__STRING_${idx}__`, str);
  });

  return translated;
}

function translateOperators(expression: string): string {
  let translated = expression;

  // Qlik uses & for string concatenation, DAX uses &
  // This is the same, so no change needed

  // Qlik uses <> for not equal, DAX uses <>
  // This is the same, so no change needed

  // Qlik uses AND, OR, NOT - same in DAX
  // No change needed

  return translated;
}

function determineExpressionType(expression: string): "measure" | "calculated_column" | "variable" {
  const lowerExpr = expression.toLowerCase();
  
  // If it contains aggregation, it's a measure
  const aggregations = ["sum", "count", "avg", "average", "min", "max", "distinctcount", "median"];
  for (const agg of aggregations) {
    if (lowerExpr.includes(`${agg}(`)) {
      return "measure";
    }
  }

  // If it starts with LET or SET in Qlik, it's a variable
  if (lowerExpr.startsWith("let ") || lowerExpr.startsWith("set ")) {
    return "variable";
  }

  // Default to calculated column
  return "calculated_column";
}

function hasUntranslatablePatterns(expression: string): boolean {
  // ApplyMap/Concat/literal-aggregation rewrites leave <KEY_COL>/<VALUE_COL>/
  // <TABLE> placeholders that the analyst MUST substitute before the DAX is
  // runnable — drive confidence to "low" so the report flags the
  // manual-review requirement.
  if (/<(?:KEY_COL|VALUE_COL|TABLE)>/.test(expression)) return true;
  const problematicPatterns = [
    /class\s*\(/i,          // Classification function
    /dual\s*\(/i,           // Dual values
    /aggr\s*\(/i,           // Aggr — basic shapes auto-translated by patternLibrary
                            // short-circuit; unmatched (nested Aggr,
                            // complex grouping) falls through here and
                            // is correctly flagged low-confidence.
    /peek\s*\(/i,           // Previous row reference
    /previous\s*\(/i,       // Previous value
    /fieldvalue\s*\(/i,     // Field value lookup
    /concat\s*\(/i,         // Concatenate with delimiter
    /dimensionality\s*\(/i, // Qlik-specific
  ];

  return problematicPatterns.some(pattern => pattern.test(expression));
}

export function translateExpressionBatch(expressions: string[]): ExpressionTranslationResult {
  const result: ExpressionTranslationResult = {
    measures: [],
    calculatedColumns: [],
    variables: [],
    untranslatable: [],
  };

  for (const expr of expressions) {
    try {
      const translated = translateQlikToDAX(expr);
      
      if (translated.confidence === "low") {
        result.untranslatable.push({
          expression: expr,
          reason: translated.warnings.join("; "),
        });
      } else {
        switch (translated.type) {
          case "measure":
            result.measures.push(translated);
            break;
          case "calculated_column":
            result.calculatedColumns.push(translated);
            break;
          case "variable":
            result.variables.push(translated);
            break;
        }
      }
    } catch (error) {
      result.untranslatable.push({
        expression: expr,
        reason: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }

  return result;
}

export function generateDAXMeasures(expressions: TranslatedExpression[]): Record<string, string> {
  const measures: Record<string, string> = {};
  
  for (let i = 0; i < expressions.length; i++) {
    const expr = expressions[i];
    const measureName = `Measure_${i + 1}`;
    measures[measureName] = expr.translated;
  }

  return measures;
}

export function getCommonTranslations(): { qlik: string; dax: string; description: string }[] {
  return [
    { qlik: "Sum(Sales)", dax: "SUM([Sales])", description: "Simple sum aggregation" },
    { qlik: "Count(OrderID)", dax: "COUNT([OrderID])", description: "Count of values" },
    { qlik: "Sum({<Year={2024}>} Sales)", dax: "CALCULATE(SUM([Sales]), [Year] = 2024)", description: "Sum with filter" },
    { qlik: "Avg(Price)", dax: "AVERAGE([Price])", description: "Average calculation" },
    { qlik: "If(Status='Active', 1, 0)", dax: "IF([Status]=\"Active\", 1, 0)", description: "Conditional logic" },
    { qlik: "Year(OrderDate)", dax: "YEAR([OrderDate])", description: "Extract year" },
    { qlik: "Month(OrderDate)", dax: "MONTH([OrderDate])", description: "Extract month" },
    { qlik: "Num(Sales, '#,##0.00')", dax: "FORMAT([Sales], \"#,##0.00\")", description: "Number formatting" },
    { qlik: "Left(ProductName, 5)", dax: "LEFT([ProductName], 5)", description: "Left substring" },
    { qlik: "Len(Description)", dax: "LEN([Description])", description: "String length" },
  ];
}
