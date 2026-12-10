/**
 * Shared "simple" Set-Analysis translator (Task #238).
 *
 * This is the SINGLE source of truth for translating the simple Qlik
 * field-modifier Set-Analysis shapes — `{$<Field={val}>}`, clear-selection
 * `{$<Field=>}`, multi-value IN lists, comparisons, and full-set-with-modifiers
 * `{1<...>}` — into DAX.
 *
 * BOTH Qlik→DAX engines call it:
 *  - the batch/primary engine (`server/expressionTranslator.ts`
 *    `translateQlikToDAX`) routes the `{$<...>}` / `{1<...>}` shapes it used to
 *    leave UNTRANSLATED through this function, and
 *  - the interactive step-by-step converter (`server/services/scriptAnalyzer.ts`
 *    `convertSetAnalysisToDax`) uses it to build its friendly narration while
 *    taking its authoritative DAX/warnings/confidence from the batch engine.
 *
 * Because there is now exactly ONE parser, the two engines can no longer drift
 * into emitting different DAX (or a faithful translation in one and
 * plausible-but-wrong DAX in the other) for the same input.
 *
 * NOTE: this module deliberately imports ONLY the pure literal helpers from
 * `patternLibrary` (no dependency on `expressionTranslator`), so it can be
 * imported by the batch engine without creating an import cycle.
 */
import type { SetAnalysisStep } from "@shared/analytics";
import { splitSetValues, formatSetLiteral, daxAggName, formatCalculateBlock } from "./patternLibrary";

// Thresholds mirror engine #1's `getConfidenceLevel`. A conversion that raised
// a warning, or that produced only a comment placeholder (nothing actually
// translated), is capped strictly BELOW the "high" threshold (85) so a partial
// / placeholder / needs-verification translation can never look as trustworthy
// as a faithful one.
export const SET_ANALYSIS_HIGH_THRESHOLD = 85;

export function scoreSetAnalysisConversion(
  dax: string,
  warnings: string[],
  patternsUsed: string[],
): { level: "high" | "medium" | "low"; score: number } {
  // A comment-only DAX string ("-- ...") means nothing was actually translated
  // into runnable DAX — it is a placeholder that always needs a human.
  const placeholderOnly = dax.trim().startsWith("--");
  const requiresManualReview = warnings.length > 0 || placeholderOnly;

  let score: number;
  if (placeholderOnly && patternsUsed.length === 0) {
    score = 30; // nothing recognized at all
  } else if (patternsUsed.length === 0) {
    score = 60; // ran, but matched no known pattern
  } else {
    score = 90; // clean, pattern-driven translation
  }

  // Honesty clamp: a result that needs manual review must never be reported at
  // or above the "high" threshold — mirrors conversionEngine Task #191/#194.
  if (requiresManualReview && score >= SET_ANALYSIS_HIGH_THRESHOLD) {
    score = SET_ANALYSIS_HIGH_THRESHOLD - 1; // 84
  }

  const level: "high" | "medium" | "low" =
    score >= SET_ANALYSIS_HIGH_THRESHOLD ? "high" : score >= 65 ? "medium" : "low";
  return { level, score };
}

// Extract `AggFunc({ <set> } <measure>)` by balancing braces so a nested value
// brace inside the set (e.g. `{$<Year={2024}>}`) does not terminate the set body
// early. A naive `\{([^}]*)\}` regex stops at the FIRST `}`, so it mis-parsed the
// converter's own showcased single-value / multi-value / comparison examples and
// emitted garbage DAX like `SUM(>} Sales)`. Returns null when the outer set brace
// is unbalanced or the trailing aggregation paren is missing.
export function parseSetAggregation(
  trimmed: string,
): { aggFunc: string; setExpression: string; measure: string } | null {
  const head = trimmed.match(/^(\w+)\s*\(\s*\{/);
  if (!head) return null;
  const aggFunc = head[1];
  const braceStart = head[0].length - 1; // index of the opening `{`

  let depth = 0;
  let closeIdx = -1;
  for (let i = braceStart; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        closeIdx = i;
        break;
      }
    }
  }
  if (closeIdx === -1) return null; // unbalanced set braces

  const setExpression = trimmed.slice(braceStart + 1, closeIdx);
  const rest = trimmed.slice(closeIdx + 1).trim();
  if (!rest.endsWith(")")) return null; // missing trailing aggregation paren
  const measure = rest.slice(0, -1).trim();
  if (!measure) return null;
  return { aggFunc, setExpression, measure };
}

export interface SimpleSetAnalysisResult {
  dax: string;
  steps: SetAnalysisStep[];
  warnings: string[];
  patternsUsed: string[];
  /**
   * true  → `trimmed` parsed as an `Agg({<set>} measure)` aggregation and `dax`
   *          is a real (runnable) translation.
   * false → `trimmed` is not a recognized aggregation shape; `dax` is a
   *          `-- comment` placeholder (presentation only).
   */
  matched: boolean;
}

/**
 * Translate a simple field-modifier Set-Analysis aggregation to DAX, returning
 * the DAX plus friendly step-by-step narration. Advanced shapes (P()/E(),
 * alternate-state, set algebra, wildcard, additive `+=`) are intentionally NOT
 * handled here — both engines route those through the shared `forceManualRewrite`
 * honesty chokepoint before ever reaching this parser.
 */
export function translateSimpleSetAnalysis(
  trimmed: string,
  options?: { tableName?: string },
): SimpleSetAnalysisResult {
  const steps: SetAnalysisStep[] = [];
  const warnings: string[] = [];
  const patternsUsed: string[] = [];
  let dax = "";
  let stepNum = 1;

  const aggregationMatch = parseSetAggregation(trimmed);

  if (!aggregationMatch) {
    if (trimmed.includes("{") && trimmed.includes("}")) {
      warnings.push("Expression format not fully recognized. Showing partial conversion.");
      dax = `-- Partial conversion of: ${trimmed}\n-- Please verify the DAX syntax`;
    } else {
      dax = `-- No set analysis detected in: ${trimmed}`;
    }
    return { dax, steps, warnings, patternsUsed, matched: false };
  }

  const { aggFunc, setExpression, measure } = aggregationMatch;
  let cleanMeasure = measure.trim().replace(/\)$/, "");
  // Task #551: aggregation names go through the shared Qlik→DAX map —
  // `toUpperCase()` fabricated invalid DAX for Avg (DAX spells it AVERAGE,
  // `AVG()` is not a function). `Count({...} distinct X)` maps to
  // DISTINCTCOUNT(X) for parity with the pattern engine's set_count_distinct.
  let aggDax = daxAggName(aggFunc);
  const distinctMeasure = cleanMeasure.match(/^distinct\s+(.+)$/i);
  if (distinctMeasure && aggFunc.toLowerCase() === "count") {
    aggDax = "DISTINCTCOUNT";
    cleanMeasure = distinctMeasure[1].trim();
  }

  steps.push({
    step: stepNum++,
    description: `Identified aggregation function: ${aggFunc}()`,
    before: trimmed,
    after: `${aggDax}(${cleanMeasure})`,
  });

  const filters: string[] = [];
  let useAllTable = false;

  if (setExpression.trim() === "$") {
    patternsUsed.push("Current selection context {$}");
    dax = `${aggDax}(${cleanMeasure})`;
    steps.push({
      step: stepNum++,
      description: "Set identifier {$} means current selection context - no CALCULATE needed",
      before: "{$}",
      after: "Uses current filter context",
    });
    return { dax, steps, warnings, patternsUsed, matched: true };
  }

  if (setExpression.trim() === "1" || setExpression.startsWith("1<")) {
    useAllTable = true;
    patternsUsed.push("Full set identifier {1}");
    steps.push({
      step: stepNum++,
      description: "Set identifier {1} means ignore all selections - using ALL()",
      before: setExpression.includes("<") ? setExpression : "{1}",
      after: "CALCULATE with ALL(Table)",
    });
  }

  const modifierMatch = setExpression.match(/<(.+)>/);
  if (modifierMatch) {
    const modifiers = modifierMatch[1];
    const fieldPatterns = modifiers.split(/,(?![^{]*})/);

    for (const fieldPattern of fieldPatterns) {
      const trimmedPattern = fieldPattern.trim();
      if (!trimmedPattern) continue;

      // Dot-tolerant field captures: dots are ordinary characters in Qlik
      // field names (`Country.Region`), so `\w+` used to fail the match and
      // drop the filter entirely (or narrate the wrong field).
      const clearMatch = trimmedPattern.match(/^([\w.]+)\s*=\s*$/);
      if (clearMatch) {
        const field = clearMatch[1];
        filters.push(`ALL(${field})`);
        patternsUsed.push(`Clear selection: {$<${field}=>}`);
        steps.push({
          step: stepNum++,
          description: `Field "${field}" with empty assignment = clear selection`,
          before: `${field}=`,
          after: `ALL(${field})`,
        });
        continue;
      }

      const singleValueMatch = trimmedPattern.match(/^([\w.]+)\s*=\s*\{([^}]+)\}$/);
      if (singleValueMatch) {
        const field = singleValueMatch[1];
        const values = singleValueMatch[2].trim();

        if (values.startsWith("$(") && values.endsWith(")")) {
          const varName = values.slice(2, -1);
          filters.push(`${field} = @${varName}`);
          patternsUsed.push("Variable reference pattern");
          warnings.push(`Variable $(${varName}) referenced - ensure DAX variable @${varName} is defined`);
          steps.push({
            step: stepNum++,
            description: `Variable reference $(${varName}) converted to DAX variable`,
            before: `${field}={$(${varName})}`,
            after: `${field} = @${varName}`,
          });
          continue;
        }

        // Split on TOP-LEVEL commas only (a comma inside a quoted value is
        // part of that value) and type each literal via `formatSetLiteral`
        // (numeric → unquoted, string → quoted). The prior naive
        // `values.split(",")` + force-quote emitted `Field IN {"1","2"}`
        // against numeric columns (silent type-mismatch → blank/zero) and
        // mis-split quoted values containing commas. Honesty-critical path.
        const setValues = splitSetValues(values);
        if (setValues.length > 1) {
          const inClause = `${field} IN {${setValues.map(formatSetLiteral).join(", ")}}`;
          filters.push(inClause);
          patternsUsed.push("Multiple values pattern");
          steps.push({
            step: stepNum++,
            description: `Multiple values for "${field}" converted to IN clause`,
            before: `${field}={${values}}`,
            after: inClause,
          });
          continue;
        }

        if (values.startsWith('"') && values.endsWith('"')) {
          const innerVal = values.slice(1, -1);

          const cmpMap: Array<[string, string, string]> = [
            [">=", ">=", "Greater than or equal comparison"],
            ["<=", "<=", "Less than or equal comparison"],
            ["<>", "<>", "Not equal comparison"],
          ];
          let matched = false;
          for (const [prefix, op, label] of cmpMap) {
            if (innerVal.startsWith(prefix)) {
              const num = innerVal.slice(prefix.length);
              filters.push(`${field} ${op} ${num}`);
              patternsUsed.push(label);
              steps.push({
                step: stepNum++,
                description: `Comparison "${prefix}" converted for "${field}"`,
                before: `${field}={"${innerVal}"}`,
                after: `${field} ${op} ${num}`,
              });
              matched = true;
              break;
            }
          }
          if (matched) continue;

          if (innerVal.startsWith(">")) {
            const num = innerVal.slice(1);
            filters.push(`${field} > ${num}`);
            patternsUsed.push("Greater than comparison");
            steps.push({
              step: stepNum++,
              description: `Comparison ">" converted for "${field}"`,
              before: `${field}={"${innerVal}"}`,
              after: `${field} > ${num}`,
            });
            continue;
          }
          if (innerVal.startsWith("<")) {
            const num = innerVal.slice(1);
            filters.push(`${field} < ${num}`);
            patternsUsed.push("Less than comparison");
            steps.push({
              step: stepNum++,
              description: `Comparison "<" converted for "${field}"`,
              before: `${field}={"${innerVal}"}`,
              after: `${field} < ${num}`,
            });
            continue;
          }

          if (innerVal.includes("*")) {
            if (innerVal.startsWith("*") && innerVal.endsWith("*")) {
              const search = innerVal.slice(1, -1);
              filters.push(`CONTAINSSTRING(${field}, "${search}")`);
              patternsUsed.push("Contains wildcard pattern");
              steps.push({
                step: stepNum++,
                description: `Wildcard "*text*" converted to CONTAINSSTRING`,
                before: `${field}={"${innerVal}"}`,
                after: `CONTAINSSTRING(${field}, "${search}")`,
              });
            } else if (innerVal.endsWith("*")) {
              const search = innerVal.slice(0, -1);
              filters.push(`LEFT(${field}, ${search.length}) = "${search}"`);
              patternsUsed.push("Starts with wildcard pattern");
              steps.push({
                step: stepNum++,
                description: `Wildcard "text*" converted to LEFT() comparison`,
                before: `${field}={"${innerVal}"}`,
                after: `LEFT(${field}, ${search.length}) = "${search}"`,
              });
            } else if (innerVal.startsWith("*")) {
              const search = innerVal.slice(1);
              filters.push(`RIGHT(${field}, ${search.length}) = "${search}"`);
              patternsUsed.push("Ends with wildcard pattern");
              steps.push({
                step: stepNum++,
                description: `Wildcard "*text" converted to RIGHT() comparison`,
                before: `${field}={"${innerVal}"}`,
                after: `RIGHT(${field}, ${search.length}) = "${search}"`,
              });
            }
            continue;
          }

          filters.push(`${field} = "${innerVal}"`);
          patternsUsed.push("String value filter");
          steps.push({
            step: stepNum++,
            description: `String value filter for "${field}"`,
            before: `${field}={"${innerVal}"}`,
            after: `${field} = "${innerVal}"`,
          });
          continue;
        }

        // Type the single literal (numeric → unquoted, bare string → quoted)
        // so a bare word doesn't emit invalid DAX (`Field = East`) and a
        // numeric doesn't get string-quoted against a numeric column.
        const singleClause = `${field} = ${formatSetLiteral(values)}`;
        filters.push(singleClause);
        patternsUsed.push("Single value filter");
        steps.push({
          step: stepNum++,
          description: `Single value filter for "${field}"`,
          before: `${field}={${values}}`,
          after: singleClause,
        });
        continue;
      }

      // NOTE: P()/E() element functions (and other advanced shapes) never reach
      // this parser — they are caught by the shared honesty chokepoint in BOTH
      // engines (`translateQlikToDAX(...).mustRewrite`) and returned as a
      // non-runnable ERROR() placeholder. Anything that slips through gets the
      // honest catch-all manual-review warning below — never a fabricated filter.
      warnings.push(`Pattern not fully recognized: "${trimmedPattern}" - manual review required`);
    }
  }

  if (useAllTable) {
    // Task #551 (#210): the old `ALL('Table')` placeholder LOOKED like real
    // DAX (a table literally named 'Table') and shipped silently wrong. The
    // no-context port of the {1<...>} full set is REMOVEFILTERS() — runnable,
    // correct DAX; with a known owning table, ALL(table) matches the engine's
    // full-set canon (shared emitFullSetCalculate).
    const knownTable = options?.tableName?.trim();
    filters.unshift(knownTable ? `ALL(${knownTable})` : "REMOVEFILTERS()");
  }

  const uniqueFilters = Array.from(new Set(filters));

  if (uniqueFilters.length > 0) {
    // Task #551 (#241): emit through the shared layout helper so this parser,
    // the pattern engine's templates, and the translator intercepts can never
    // drift into different CALCULATE text for the same expression.
    dax = formatCalculateBlock(`${aggDax}(${cleanMeasure})`, uniqueFilters);
    steps.push({
      step: stepNum++,
      description: "Combined all filters into CALCULATE function",
      before: trimmed,
      after: dax,
    });
  } else {
    dax = `${aggDax}(${cleanMeasure})`;
  }

  if (trimmed.includes("$0") || trimmed.includes("$1")) {
    warnings.push("Alternate states ($0, $1) detected - may require USERELATIONSHIP or separate tables in DAX");
  }
  if (trimmed.includes("Bookmark")) {
    warnings.push("Bookmark reference detected - implement using DAX variables or Power BI bookmarks");
  }

  return { dax, steps, warnings, patternsUsed, matched: true };
}
