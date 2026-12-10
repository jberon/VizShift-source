import { translateQlikToDAX } from "../expressionTranslator";
import { 
  ALL_PATTERNS, 
  SET_ANALYSIS_PATTERNS, 
  AGGR_PATTERNS, 
  INTER_RECORD_PATTERNS,
  SCRIPT_PATTERNS,
  ADVANCED_PATTERNS,
  ConversionPattern,
  PatternContext,
  getPatternCount,
  findMatchingPatterns,
  isBackingObjectAvailable,
  isLiteralAggPatternMatch,
  forceManualRewrite,
} from "./patternLibrary";

export interface ConversionRequest {
  expression: string;
  expressionType: "set_analysis" | "aggr" | "inter_record" | "script" | "general" | "auto";
  context?: PatternContext;
  /**
   * Convert-API aliases for context.tableName (Morgan must-fix #2 probes).
   * Resolved in order: tableName → owningTable → context.tableName.
   */
  tableName?: string;
  owningTable?: string;
}

/** Prefer explicit body aliases, then nested context.tableName. */
export function resolveConvertTableName(request: Pick<ConversionRequest, "tableName" | "owningTable" | "context">): string | undefined {
  for (const candidate of [request.tableName, request.owningTable, request.context?.tableName]) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim();
    }
  }
  return undefined;
}

export interface ConversionResponse {
  originalExpression: string;
  convertedExpression: string;
  confidenceLevel: "high" | "medium" | "low" | "manual";
  confidenceScore: number;
  confidenceFactors: {
    patternMatch: number;
    complexity: number;
    validation: number;
  };
  warnings: string[];
  conversionSteps: {
    step: number;
    description: string;
    before: string;
    after: string;
  }[];
  patternsUsed: string[];
  matchedPatterns: {
    id: string;
    category: string;
    description: string;
    confidence: number;
  }[];
  manualReviewRequired: boolean;
  manualReviewNotes?: string;
  alternativeConversions?: {
    expression: string;
    confidence: number;
    description: string;
  }[];
  /**
   * Task #125: when true, at least one matched pattern is on the
   * "must rewrite" list (P()/E(), alternate-state references, set
   * algebra, wildcard search). The convertedExpression is a
   * non-runnable `ERROR(...)` placeholder; the analyst MUST rewrite by
   * hand. Surfaced separately from `manualReviewRequired` so reports
   * can distinguish "best-effort but please double-check" from "we
   * deliberately did not translate this".
   */
  mustRewrite: boolean;
  mustRewriteReasons: string[];
  /**
   * Task #125: terminal translation status stamped on the report.
   * - `auto`              — fully translated, no review flagged
   * - `auto_with_review`  — translated but `manualReviewRequired=true`
   * - `manual_required`   — at least one `mustRewrite` pattern matched;
   *                         output is a non-runnable placeholder
   */
  translationStatus: "auto" | "auto_with_review" | "manual_required";
}

export interface BatchConversionRequest {
  expressions: {
    id: string;
    expression: string;
    type?: ConversionRequest["expressionType"];
    context?: PatternContext;
    tableName?: string;
    owningTable?: string;
  }[];
}

export interface BatchConversionResponse {
  results: (ConversionResponse & { id: string })[];
  summary: {
    total: number;
    highConfidence: number;
    mediumConfidence: number;
    lowConfidence: number;
    manualReview: number;
    averageConfidence: number;
  };
}

export class ConversionEngine {
  private patternsByCategory: Map<string, ConversionPattern[]>;

  constructor() {
    this.patternsByCategory = new Map();
    this.initializePatterns();
  }

  private initializePatterns() {
    this.patternsByCategory.set("set_analysis", SET_ANALYSIS_PATTERNS);
    this.patternsByCategory.set("aggr", AGGR_PATTERNS);
    this.patternsByCategory.set("inter_record", INTER_RECORD_PATTERNS);
    this.patternsByCategory.set("script", SCRIPT_PATTERNS);
    this.patternsByCategory.set("advanced", ADVANCED_PATTERNS);
  }

  getPatternStatistics(): { total: number; byCategory: Record<string, number> } {
    return getPatternCount();
  }

  detectExpressionType(expression: string): ConversionRequest["expressionType"] {
    const expr = expression.toLowerCase();
    
    if (/\{[^}]*<[^>]+>[^}]*\}/.test(expression) || /\{[\$1]/.test(expression)) {
      return "set_analysis";
    }
    if (/\baggr\s*\(/i.test(expression)) {
      return "aggr";
    }
    if (/\b(peek|previous|above|below|rangesum|rangeavg|rangecount|rangemax|rangemin|rowno|fieldvalue|fieldindex)\s*\(/i.test(expression)) {
      return "inter_record";
    }
    if (/\b(load|resident|concatenate|mapping|binary|include|qualify|unqualify|drop\s+table|let\s+\w+\s*=|set\s+\w+\s*=)\b/i.test(expression)) {
      return "script";
    }
    
    return "general";
  }

  async convert(request: ConversionRequest): Promise<ConversionResponse> {
    const { expression } = request;
    let { expressionType } = request;
    const resolvedTable = resolveConvertTableName(request);
    const context: PatternContext | undefined =
      resolvedTable || request.context
        ? { ...(request.context ?? {}), ...(resolvedTable ? { tableName: resolvedTable } : {}) }
        : undefined;

    // Must-fix #4: Peek()/Previous() must NEVER fall through to legacy
    // inter_record auto templates (RowIndex DAX, mustRewrite=false). Short-
    // circuit before the pattern loop so a lagging patternLibrary cannot
    // silent-auto these forms on the convert API path.
    // NOTE: Peek and Previous are checked separately on purpose — a Peek-only
    // merge on Autoscale previously left Previous(LineAmount) as silent auto
    // (manualReviewRequired only, mustRewrite=false). Both must return the
    // same mustRewrite + ERROR [peek_previous] shape.
    const hasPeekCall = /\bPeek\s*\(/i.test(expression);
    const hasPreviousCall = /\bPrevious\s*\(/i.test(expression);
    if (hasPeekCall || hasPreviousCall) {
      const reason = "peek_previous";
      const which = hasPreviousCall && !hasPeekCall ? "Previous()" : hasPeekCall && !hasPreviousCall ? "Peek()" : "Peek()/Previous()";
      const suggestion =
        `${which} has no portable DAX equivalent — rebuild with EARLIER, OFFSET, or a script-side lag column`;
      const placeholder = forceManualRewrite(reason, suggestion, expression);
      return {
        originalExpression: expression,
        convertedExpression: placeholder,
        confidenceLevel: "manual",
        confidenceScore: 0,
        confidenceFactors: { patternMatch: 0, complexity: 40, validation: 70 },
        warnings: [`[reason:${reason}] ${suggestion}`],
        conversionSteps: [
          {
            step: 1,
            description: `${which} requires manual rewrite (no portable DAX)`,
            before: expression,
            after: placeholder,
          },
        ],
        patternsUsed: [],
        matchedPatterns: [],
        manualReviewRequired: true,
        manualReviewNotes: "Manual rewrite required: peek_previous",
        mustRewrite: true,
        mustRewriteReasons: [reason],
        translationStatus: "manual_required",
      };
    }
    
    if (expressionType === "auto") {
      expressionType = this.detectExpressionType(expression);
    }

    const steps: ConversionResponse["conversionSteps"] = [];
    const warnings: string[] = [];
    const patternsUsed: string[] = [];
    const matchedPatterns: ConversionResponse["matchedPatterns"] = [];
    const alternativeConversions: ConversionResponse["alternativeConversions"] = [];
    
    let result = expression;
    let stepNum = 1;
    let bestConfidence = 0;
    let requiresManualReview = false;
    // Task #54: collect per-pattern descriptions so the manual-review
    // note is specific ("Set algebra '+' between two sets — emitted as
    // additive filter; confirm 'Dim'[Key]") instead of the old generic
    // "Complex patterns detected".
    const reviewReasons: string[] = [];
    // Task #125: as soon as any matched pattern is on the mustRewrite
    // list, lock the convertedExpression to its placeholder and stamp
    // translation_status='manual_required'. Higher-confidence
    // best-effort patterns must NOT clobber the placeholder.
    let mustRewrite = false;
    const mustRewriteReasons: string[] = [];
    let placeholderResult: string | null = null;

    const patterns = this.getPatternsForType(expressionType);
    
    for (const pattern of patterns) {
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec(expression);

      // Honesty guard: numeric-literal aggregation arguments (Sum({1} 1),
      // Count({<F={'X'}>} 1)) must NOT be templated into invalid
      // SUM(1)-style DAX at pattern confidence. Skip the pattern so the
      // expression falls through to translateQlikToDAX, whose
      // literal-aggregation port emits honest COUNTROWS forms with a
      // disclosed <TABLE> placeholder at low confidence (or refuses).
      if (match && isLiteralAggPatternMatch(pattern, match)) {
        continue;
      }

      if (match) {
        patternsUsed.push(pattern.id);
        matchedPatterns.push({
          id: pattern.id,
          category: pattern.category,
          description: pattern.description,
          confidence: pattern.confidence
        });

        steps.push({
          step: stepNum++,
          description: `Pattern matched: ${pattern.description}`,
          before: expression,
          after: `Pattern ${pattern.id} recognized`
        });

        let convertedExpr: string;
        if (typeof pattern.daxTemplate === "function") {
          convertedExpr = pattern.daxTemplate(match, context);
        } else {
          convertedExpr = expression.replace(pattern.qlikPattern, pattern.daxTemplate);
        }

        // Task #190: when a phantom-reference pattern's backing object
        // (marked Date table / ranking measure) WILL be materialized by the
        // emitter, promote it — use boundConfidence, emit boundWarning, and
        // suppress the manual-review flag. When the object can't be built the
        // pattern stays exactly as before (medium confidence + phantom
        // warning + manual review).
        const bound = isBackingObjectAvailable(pattern, context);
        const effectiveConfidence = bound
          ? pattern.boundConfidence ?? pattern.confidence
          : pattern.confidence;

        // Task #125: a mustRewrite pattern always wins. Lock the result
        // to the first placeholder we see and refuse to let any later
        // best-effort pattern overwrite it, regardless of confidence.
        if (pattern.mustRewrite) {
          mustRewrite = true;
          requiresManualReview = true;
          if (pattern.mustRewriteReason) {
            mustRewriteReasons.push(pattern.mustRewriteReason);
          }
          if (placeholderResult === null) {
            placeholderResult = convertedExpr;
          }
          // Pin bestConfidence to a sub-manual ceiling so the final
          // confidence level reports as "manual" / "low".
          bestConfidence = Math.max(bestConfidence, effectiveConfidence);
        } else if (effectiveConfidence > bestConfidence) {
          bestConfidence = effectiveConfidence;
          if (placeholderResult === null) {
            result = convertedExpr;
          }
        } else {
          alternativeConversions.push({
            expression: convertedExpr,
            confidence: effectiveConfidence,
            description: pattern.description
          });
        }

        steps.push({
          step: stepNum++,
          description: `Applied ${pattern.id} conversion`,
          before: expression,
          after: convertedExpr
        });

        // Task #190: emit the non-flagging bound warning (no `[reason:KEY]`)
        // when the backing object is available; otherwise the phantom-reference
        // warnings stand.
        if (bound && pattern.boundWarning) {
          warnings.push(pattern.boundWarning);
        } else if (pattern.warnings) {
          warnings.push(...pattern.warnings);
        }

        if (pattern.requiresManualReview && !bound) {
          requiresManualReview = true;
          reviewReasons.push(pattern.description);
        }
      }
    }

    // Task #125: if any mustRewrite pattern matched, the report's
    // converted expression is the (first) placeholder regardless of
    // what other patterns produced. Confidence is forced to "manual".
    if (placeholderResult !== null) {
      result = placeholderResult;
    }

    if (matchedPatterns.length === 0) {
      // Must-fix #2: thread PatternContext so literal-agg COUNTROWS
      // can bind a real table (same contract as the PBIX emitter).
      const translated = translateQlikToDAX(expression, context);
      result = translated.translated;
      // Task #125: the lightweight translator may itself flag mustRewrite
      // for legacy paths (e.g. translateSetAnalysis hitting P()/E()/
      // alternate-state/set-algebra/wildcard without a whole-expression
      // pattern hit). Propagate.
      if (translated.mustRewrite) {
        mustRewrite = true;
        requiresManualReview = true;
        if (translated.mustRewriteReasons) {
          mustRewriteReasons.push(...translated.mustRewriteReasons);
        }
      }
      
      steps.push({
        step: stepNum++,
        description: "Applied general Qlik to DAX translation",
        before: expression,
        after: result
      });

      if (translated.warnings && translated.warnings.length > 0) {
        warnings.push(...translated.warnings);
      }

      const confidenceMap: Record<string, number> = { high: 85, medium: 65, low: 40 };
      bestConfidence = confidenceMap[translated.confidence] || 60;
    }

    // Must-fix #2 (public Autoscale lag defense): bind disclosed
    // COUNTROWS(<TABLE>) / TableName placeholders when convert resolved a
    // real table (tableName | owningTable | context.tableName). Public 0019
    // still returned <TABLE> after Peek early-exit landed — translator
    // bind alone is not enough if a stale dist skips context.
    if (context?.tableName) {
      const table = context.tableName;
      if (result.includes("TableName")) {
        result = result.replace(/TableName/g, table);
      }
      if (result.includes("<TABLE>")) {
        result = result.replace(/<TABLE>/g, table);
        // Drop "replace <TABLE> manually" noise once we bound it.
        for (let i = warnings.length - 1; i >= 0; i--) {
          if (/literal_agg_countrows/i.test(warnings[i]) && /<TABLE>/.test(warnings[i])) {
            warnings.splice(i, 1);
          }
        }
        warnings.push(
          `[reason:literal_agg_countrows] Bound COUNTROWS(${table}) from convert tableName/owningTable/context.tableName.`,
        );
        steps.push({
          step: stepNum++,
          description: `Bound COUNTROWS(<TABLE>) → COUNTROWS(${table})`,
          before: expression,
          after: result,
        });
      }
    }
    if (context?.sortColumn && result.includes("[SortColumn]")) {
      result = result.replace(/\[SortColumn\]/g, `[${context.sortColumn}]`);
    }
    if (context?.groupColumn && result.includes("[GroupColumn]")) {
      result = result.replace(/\[GroupColumn\]/g, `[${context.groupColumn}]`);
    }

    const complexityScore = this.calculateComplexity(expression);
    const finalConfidence = this.calculateFinalConfidence(bestConfidence, complexityScore, matchedPatterns.length);

    // Task #191: a result that demands manual review must never be reported
    // as "high" confidence — that is self-contradictory and could lull a
    // reviewer into trusting a phantom-reference conversion. When a matched
    // pattern set requiresManualReview (e.g. set_top_n_rank / set_year_to_date
    // matching alongside a generic high-confidence pattern like
    // set_simple_equals), clamp the reported level below "high" to "medium".
    let confidenceLevel: "high" | "medium" | "low" | "manual" = mustRewrite
      ? "manual"
      : this.getConfidenceLevel(finalConfidence);
    if (!mustRewrite && requiresManualReview && confidenceLevel === "high") {
      confidenceLevel = "medium";
    }

    // Task #194: the reported numeric score must not contradict the clamped
    // level. Task #191 only capped the label; a phantom-reference conversion
    // could still surface a raw score of 95 next to a "medium" label, so any
    // UI/report that renders the number instead of the level was still able to
    // mislead a reviewer. When manual review is required (and it is not a
    // mustRewrite placeholder, which already caps the score to <=39), clamp the
    // score below the "high" threshold (85) so it stays consistent with the
    // below-"high" level.
    let reportedConfidence = mustRewrite ? Math.min(finalConfidence, 39) : finalConfidence;
    if (!mustRewrite && requiresManualReview) {
      reportedConfidence = Math.min(reportedConfidence, 84);
    }

    // Task #197: the confidence *breakdown* must not contradict the clamped
    // level/score either. Task #191/#194 capped the headline label and number,
    // but confidenceFactors.patternMatch still surfaced the raw
    // Math.max(...matchedPatterns.confidence) — so a phantom-reference
    // conversion could re-expose a raw sub-factor of 95 in the breakdown,
    // re-introducing the same "trust this" signal. Clamp it below the "high"
    // threshold (85) whenever manual review is required (mustRewrite already
    // lands well below via its own sub-manual placeholder confidence).
    let patternMatchFactor = matchedPatterns.length > 0
      ? Math.max(...matchedPatterns.map(p => p.confidence))
      : 50;
    if (mustRewrite) {
      patternMatchFactor = Math.min(patternMatchFactor, 39);
    } else if (requiresManualReview) {
      patternMatchFactor = Math.min(patternMatchFactor, 84);
    }

    const dedupedReasons = Array.from(new Set(mustRewriteReasons));
    const translationStatus: ConversionResponse["translationStatus"] = mustRewrite
      ? "manual_required"
      : (requiresManualReview || finalConfidence < 60)
        ? "auto_with_review"
        : "auto";

    return {
      originalExpression: expression,
      convertedExpression: result,
      // Task #125: a placeholder is, by definition, sub-manual confidence.
      // Task #191: manual-review results are clamped below "high" above.
      // Task #194: the numeric score is clamped in lockstep with the level.
      confidenceLevel,
      confidenceScore: reportedConfidence,
      confidenceFactors: {
        patternMatch: patternMatchFactor,
        complexity: 100 - complexityScore,
        validation: 70
      },
      warnings: Array.from(new Set(warnings)),
      conversionSteps: steps,
      patternsUsed,
      matchedPatterns,
      manualReviewRequired: requiresManualReview || finalConfidence < 60,
      manualReviewNotes: requiresManualReview
        ? `Manual review needed: ${Array.from(new Set(reviewReasons)).join("; ")}`
        : undefined,
      alternativeConversions: alternativeConversions.length > 0 ? alternativeConversions : undefined,
      mustRewrite,
      mustRewriteReasons: dedupedReasons,
      translationStatus,
    };
  }

  async convertBatch(request: BatchConversionRequest): Promise<BatchConversionResponse> {
    const results: (ConversionResponse & { id: string })[] = [];
    
    for (const item of request.expressions) {
      const response = await this.convert({
        expression: item.expression,
        expressionType: item.type || "auto",
        context: item.context,
        tableName: item.tableName,
        owningTable: item.owningTable,
      });
      results.push({ ...response, id: item.id });
    }

    const summary = {
      total: results.length,
      highConfidence: results.filter(r => r.confidenceLevel === "high").length,
      mediumConfidence: results.filter(r => r.confidenceLevel === "medium").length,
      lowConfidence: results.filter(r => r.confidenceLevel === "low").length,
      manualReview: results.filter(r => r.manualReviewRequired).length,
      averageConfidence: results.reduce((sum, r) => sum + r.confidenceScore, 0) / results.length
    };

    return { results, summary };
  }

  private getPatternsForType(type: ConversionRequest["expressionType"]): ConversionPattern[] {
    switch (type) {
      case "set_analysis":
        return [...SET_ANALYSIS_PATTERNS, ...ADVANCED_PATTERNS.filter(p => 
          p.id.includes("total") || p.id.includes("percent"))];
      case "aggr":
        return [...AGGR_PATTERNS, ...ADVANCED_PATTERNS.filter(p => 
          p.id.includes("aggr") || p.id.includes("concat"))];
      case "inter_record":
        return [...INTER_RECORD_PATTERNS, ...ADVANCED_PATTERNS.filter(p => 
          p.id.includes("running") || p.id.includes("range"))];
      case "script":
        return SCRIPT_PATTERNS;
      default:
        return ALL_PATTERNS;
    }
  }

  private calculateComplexity(expression: string): number {
    let complexity = 20;
    
    const nestedParens = (expression.match(/\(/g) || []).length;
    complexity += nestedParens * 4;
    
    const functions = expression.match(/[A-Za-z]+\s*\(/g) || [];
    complexity += functions.length * 6;
    
    if (expression.includes("{") && expression.includes("}")) complexity += 12;
    if (/Aggr\s*\(/i.test(expression)) complexity += 18;
    if (/Peek|Previous|Above|Below/i.test(expression)) complexity += 22;
    if (/RangeSum|RangeAvg|RangeCount|RangeMax|RangeMin/i.test(expression)) complexity += 18;
    if (/\$\(/.test(expression)) complexity += 15;
    if (/TOTAL/i.test(expression)) complexity += 10;
    if (/Alternate.*State|State\d/i.test(expression)) complexity += 25;
    if (/P\s*\(|E\s*\(/i.test(expression)) complexity += 15;
    
    const nestedBrackets = this.countNestedDepth(expression);
    complexity += nestedBrackets * 8;
    
    return Math.min(100, complexity);
  }

  private countNestedDepth(expression: string): number {
    let maxDepth = 0;
    let currentDepth = 0;
    
    for (const char of expression) {
      if (char === '(' || char === '{' || char === '<') {
        currentDepth++;
        maxDepth = Math.max(maxDepth, currentDepth);
      } else if (char === ')' || char === '}' || char === '>') {
        currentDepth = Math.max(0, currentDepth - 1);
      }
    }
    
    return maxDepth;
  }

  private calculateFinalConfidence(patternConfidence: number, complexity: number, patternCount: number): number {
    let score = patternConfidence;
    
    if (patternCount > 1) score += 5;
    if (patternCount > 3) score += 5;
    
    if (complexity > 80) score -= 15;
    else if (complexity > 60) score -= 8;
    else if (complexity < 40) score += 5;
    
    return Math.min(100, Math.max(0, score));
  }

  private getConfidenceLevel(score: number): "high" | "medium" | "low" | "manual" {
    if (score >= 85) return "high";
    if (score >= 65) return "medium";
    if (score >= 40) return "low";
    return "manual";
  }

  findBestPatterns(expression: string, limit: number = 5): ConversionPattern[] {
    const matches: { pattern: ConversionPattern; score: number }[] = [];
    
    for (const pattern of ALL_PATTERNS) {
      pattern.qlikPattern.lastIndex = 0;
      if (pattern.qlikPattern.test(expression)) {
        matches.push({ pattern, score: pattern.confidence });
      }
    }
    
    matches.sort((a, b) => b.score - a.score);
    return matches.slice(0, limit).map(m => m.pattern);
  }

  validateConversion(original: string, converted: string): {
    isValid: boolean;
    issues: string[];
    suggestions: string[];
  } {
    const issues: string[] = [];
    const suggestions: string[] = [];

    if (converted.includes("TableName")) {
      issues.push("Generic 'TableName' placeholder needs to be replaced with actual table name");
      suggestions.push("Provide table context or manually update table references");
    }

    if (converted.includes("[SortColumn]")) {
      issues.push("Sort column placeholder needs to be specified");
      suggestions.push("Define the column to use for ordering in inter-record calculations");
    }

    if (converted.includes("// ")) {
      suggestions.push("Conversion includes comments with implementation notes - review before use");
    }

    const openParens = (converted.match(/\(/g) || []).length;
    const closeParens = (converted.match(/\)/g) || []).length;
    if (openParens !== closeParens) {
      issues.push(`Unbalanced parentheses: ${openParens} opening, ${closeParens} closing`);
    }

    if (/CALCULATE\s*\([^)]*CALCULATE/i.test(converted)) {
      suggestions.push("Nested CALCULATE detected - verify filter context is correct");
    }

    return {
      isValid: issues.length === 0,
      issues,
      suggestions
    };
  }

  async analyzeExpression(expression: string): Promise<{
    detectedType: ConversionRequest["expressionType"];
    complexity: number;
    matchingPatterns: ConversionPattern[];
    recommendations: string[];
  }> {
    const detectedType = this.detectExpressionType(expression);
    const complexity = this.calculateComplexity(expression);
    const matchingPatterns = this.findBestPatterns(expression);
    
    const recommendations: string[] = [];
    
    if (complexity > 70) {
      recommendations.push("Consider breaking down into simpler sub-expressions");
    }
    
    if (detectedType === "set_analysis" && /\$\(/.test(expression)) {
      recommendations.push("Dollar sign expansion detected - verify dynamic values are correctly evaluated");
    }
    
    if (detectedType === "inter_record") {
      recommendations.push("Inter-record functions require explicit sort order - ensure row ordering is defined");
    }
    
    if (matchingPatterns.length === 0) {
      recommendations.push("No direct pattern match - consider manual conversion or breaking down the expression");
    }
    
    return {
      detectedType,
      complexity,
      matchingPatterns,
      recommendations
    };
  }
}

export const conversionEngine = new ConversionEngine();
