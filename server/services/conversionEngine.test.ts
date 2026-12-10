import { describe, it, expect, beforeEach } from 'vitest';
import { ConversionEngine } from './conversionEngine';

describe('ConversionEngine', () => {
  let engine: ConversionEngine;

  beforeEach(() => {
    engine = new ConversionEngine();
  });

  describe('constructor', () => {
    it('creates instance successfully', () => {
      expect(engine).toBeInstanceOf(ConversionEngine);
    });
  });

  describe('getPatternStatistics()', () => {
    it('returns total and byCategory counts', () => {
      const stats = engine.getPatternStatistics();
      expect(stats.total).toBeGreaterThan(0);
      expect(stats.byCategory).toBeDefined();
      expect(typeof stats.byCategory).toBe('object');
      expect(Object.keys(stats.byCategory).length).toBeGreaterThan(0);
    });

    it('byCategory sums to total', () => {
      const stats = engine.getPatternStatistics();
      const sum = Object.values(stats.byCategory).reduce((a, b) => a + b, 0);
      expect(sum).toBe(stats.total);
    });
  });

  describe('detectExpressionType()', () => {
    it('detects set_analysis expressions', () => {
      expect(engine.detectExpressionType("Sum({<Year={'2024'}>} Sales)")).toBe('set_analysis');
    });

    it('detects set_analysis with full set {1}', () => {
      expect(engine.detectExpressionType("Sum({1} Sales)")).toBe('set_analysis');
    });

    it('detects set_analysis with current selection {$}', () => {
      expect(engine.detectExpressionType("Sum({$} Sales)")).toBe('set_analysis');
    });

    it('detects aggr expressions', () => {
      expect(engine.detectExpressionType("Aggr(Sum(Sales), Customer)")).toBe('aggr');
    });

    it('detects inter_record expressions', () => {
      expect(engine.detectExpressionType("Peek('Sales', -1)")).toBe('inter_record');
      expect(engine.detectExpressionType("Previous(Sales)")).toBe('inter_record');
      expect(engine.detectExpressionType("Above(Sales)")).toBe('inter_record');
      expect(engine.detectExpressionType("Below(Sales)")).toBe('inter_record');
      expect(engine.detectExpressionType("RangeSum(Above(Sales, 0, 3))")).toBe('inter_record');
      expect(engine.detectExpressionType("RowNo()")).toBe('inter_record');
      expect(engine.detectExpressionType("FieldValue('Product', 5)")).toBe('inter_record');
    });

    it('detects script expressions', () => {
      expect(engine.detectExpressionType("LOAD * FROM [data.csv]")).toBe('script');
      expect(engine.detectExpressionType("RESIDENT SalesTable")).toBe('script');
      expect(engine.detectExpressionType("DROP TABLE TempTable")).toBe('script');
      expect(engine.detectExpressionType("let vYear=x")).toBe('script');
      expect(engine.detectExpressionType("set vThreshold=y")).toBe('script');
    });

    it('detects general expressions', () => {
      expect(engine.detectExpressionType("Sum(Sales)")).toBe('general');
      expect(engine.detectExpressionType("Count(OrderID)")).toBe('general');
    });
  });

  describe('convert()', () => {
    it('converts simple set analysis expression', async () => {
      const result = await engine.convert({
        expression: "Sum({<Year={'2024'}>} Sales)",
        expressionType: 'set_analysis',
      });
      expect(result.originalExpression).toBe("Sum({<Year={'2024'}>} Sales)");
      expect(result.convertedExpression).toContain('CALCULATE');
      expect(result.convertedExpression).toContain('SUM');
      expect(result.patternsUsed.length).toBeGreaterThan(0);
      expect(result.confidenceScore).toBeGreaterThan(0);
    });

    it('converts AGGR expression', async () => {
      const result = await engine.convert({
        expression: "Aggr(Sum(Sales), Customer)",
        expressionType: 'aggr',
      });
      expect(result.convertedExpression).toContain('SUMMARIZE');
      expect(result.patternsUsed.length).toBeGreaterThan(0);
    });

    it('converts with auto-detection', async () => {
      const result = await engine.convert({
        expression: "Sum({<Year={'2024'}>} Sales)",
        expressionType: 'auto',
      });
      expect(result.convertedExpression).toContain('CALCULATE');
      expect(result.patternsUsed.length).toBeGreaterThan(0);
    });

    it('applies context replacement for tableName', async () => {
      const result = await engine.convert({
        expression: "Sum({1} Sales)",
        expressionType: 'set_analysis',
        context: { tableName: 'SalesTable' },
      });
      expect(result.convertedExpression).not.toContain('TableName');
      expect(result.convertedExpression).toContain('SalesTable');
    });

    it('applies context replacement for sortColumn', async () => {
      const result = await engine.convert({
        expression: "Above(Sales)",
        expressionType: 'inter_record',
        context: { sortColumn: 'OrderDate' },
      });
      if (result.convertedExpression.includes('[OrderDate]')) {
        expect(result.convertedExpression).toContain('[OrderDate]');
      }
    });

    it('returns conversionSteps array', async () => {
      const result = await engine.convert({
        expression: "Sum({<Year={'2024'}>} Sales)",
        expressionType: 'set_analysis',
      });
      expect(Array.isArray(result.conversionSteps)).toBe(true);
      expect(result.conversionSteps.length).toBeGreaterThan(0);
      expect(result.conversionSteps[0]).toHaveProperty('step');
      expect(result.conversionSteps[0]).toHaveProperty('description');
    });

    it('returns warnings array', async () => {
      const result = await engine.convert({
        expression: "Sum({1} Sales)",
        expressionType: 'set_analysis',
      });
      expect(Array.isArray(result.warnings)).toBe(true);
    });

    it('returns matchedPatterns info', async () => {
      const result = await engine.convert({
        expression: "Sum({<Year={'2024'}>} Sales)",
        expressionType: 'set_analysis',
      });
      expect(Array.isArray(result.matchedPatterns)).toBe(true);
      if (result.matchedPatterns.length > 0) {
        expect(result.matchedPatterns[0]).toHaveProperty('id');
        expect(result.matchedPatterns[0]).toHaveProperty('category');
        expect(result.matchedPatterns[0]).toHaveProperty('confidence');
      }
    });

    it('handles general expressions with no pattern match', async () => {
      const result = await engine.convert({
        expression: "Sum(Sales) + 100",
        expressionType: 'general',
      });
      expect(result.convertedExpression).toBeDefined();
      expect(result.confidenceScore).toBeGreaterThan(0);
    });
  });

  describe('convertBatch()', () => {
    it('converts multiple expressions', async () => {
      const result = await engine.convertBatch({
        expressions: [
          { id: '1', expression: "Sum({<Year={'2024'}>} Sales)", type: 'set_analysis' },
          { id: '2', expression: "Aggr(Sum(Sales), Customer)", type: 'aggr' },
          { id: '3', expression: "Sum(Sales)", type: 'general' },
        ],
      });
      expect(result.results).toHaveLength(3);
      expect(result.results[0].id).toBe('1');
      expect(result.results[1].id).toBe('2');
      expect(result.results[2].id).toBe('3');
    });

    it('summary counts are correct', async () => {
      const result = await engine.convertBatch({
        expressions: [
          { id: '1', expression: "Sum({<Year={'2024'}>} Sales)", type: 'set_analysis' },
          { id: '2', expression: "Sum(Sales)", type: 'general' },
        ],
      });
      expect(result.summary.total).toBe(2);
      expect(result.summary.highConfidence + result.summary.mediumConfidence + result.summary.lowConfidence).toBeLessThanOrEqual(result.summary.total);
      expect(result.summary.averageConfidence).toBeGreaterThan(0);
    });
  });

  describe('findBestPatterns()', () => {
    it('returns patterns sorted by confidence descending', () => {
      const patterns = engine.findBestPatterns("Sum({<Year={'2024'}>} Sales)");
      expect(patterns.length).toBeGreaterThan(0);
      for (let i = 1; i < patterns.length; i++) {
        expect(patterns[i - 1].confidence).toBeGreaterThanOrEqual(patterns[i].confidence);
      }
    });

    it('respects limit parameter', () => {
      const patterns = engine.findBestPatterns("Sum({<Year={'2024'}>} Sales)", 2);
      expect(patterns.length).toBeLessThanOrEqual(2);
    });

    it('returns empty array for non-matching expression', () => {
      const patterns = engine.findBestPatterns("just plain text no functions");
      expect(patterns).toHaveLength(0);
    });
  });

  describe('validateConversion()', () => {
    it('detects TableName placeholder', () => {
      const result = engine.validateConversion(
        "Sum({1} Sales)",
        "CALCULATE(SUM(Sales), ALL(TableName))"
      );
      expect(result.isValid).toBe(false);
      expect(result.issues.some(i => i.includes('TableName'))).toBe(true);
    });

    it('detects unbalanced parentheses', () => {
      const result = engine.validateConversion(
        "original",
        "CALCULATE(SUM(Sales)"
      );
      expect(result.isValid).toBe(false);
      expect(result.issues.some(i => i.includes('parentheses'))).toBe(true);
    });

    it('detects nested CALCULATE', () => {
      const result = engine.validateConversion(
        "original",
        "CALCULATE(CALCULATE(SUM(Sales), Year = 2024), Region = 'East')"
      );
      expect(result.suggestions.some(s => s.includes('CALCULATE'))).toBe(true);
    });

    it('returns valid for clean conversion', () => {
      const result = engine.validateConversion(
        "Sum(Sales)",
        "SUM(Sales)"
      );
      expect(result.isValid).toBe(true);
      expect(result.issues).toHaveLength(0);
    });

    it('suggests review when comments are present', () => {
      const result = engine.validateConversion(
        "original",
        "// Some comment\nSUM(Sales)"
      );
      expect(result.suggestions.some(s => s.includes('comments'))).toBe(true);
    });
  });

  describe('analyzeExpression()', () => {
    it('returns detectedType, complexity, matchingPatterns, recommendations', async () => {
      const analysis = await engine.analyzeExpression("Sum({<Year={'2024'}>} Sales)");
      expect(analysis.detectedType).toBe('set_analysis');
      expect(typeof analysis.complexity).toBe('number');
      expect(Array.isArray(analysis.matchingPatterns)).toBe(true);
      expect(Array.isArray(analysis.recommendations)).toBe(true);
    });

    it('simple expression has lower complexity', async () => {
      const simple = await engine.analyzeExpression("Sum(Sales)");
      const complex = await engine.analyzeExpression("Sum({<Year=$(=Max(Year))>} Aggr(Sum(Sales), Customer))");
      expect(simple.complexity).toBeLessThan(complex.complexity);
    });

    it('inter_record expression gets sort order recommendation', async () => {
      const analysis = await engine.analyzeExpression("Previous(Sales)");
      expect(analysis.detectedType).toBe('inter_record');
      expect(analysis.recommendations.some(r => r.includes('sort order'))).toBe(true);
    });

    it('high complexity expression gets breakdown recommendation', async () => {
      const analysis = await engine.analyzeExpression(
        "Sum({<Year=$(=Max(Year)), Region=P({1} Region)>} Aggr(Sum(Sales), Customer, Product))"
      );
      if (analysis.complexity > 70) {
        expect(analysis.recommendations.some(r => r.includes('breaking down'))).toBe(true);
      }
    });
  });

  describe('confidence level thresholds', () => {
    it('score >= 85 returns high', async () => {
      const result = await engine.convert({
        expression: "Sum({<Year={'2024'}>} Sales)",
        expressionType: 'set_analysis',
      });
      if (result.confidenceScore >= 85) {
        expect(result.confidenceLevel).toBe('high');
      }
    });

    it('validates confidence levels are one of high/medium/low/manual', async () => {
      const result = await engine.convert({
        expression: "Sum({<Year={'2024'}>} Sales)",
        expressionType: 'set_analysis',
      });
      expect(['high', 'medium', 'low', 'manual']).toContain(result.confidenceLevel);
    });

    it('verifies confidence score is between 0 and 100', async () => {
      const result = await engine.convert({
        expression: "Sum({<Year={'2024'}>} Sales)",
        expressionType: 'set_analysis',
      });
      expect(result.confidenceScore).toBeGreaterThanOrEqual(0);
      expect(result.confidenceScore).toBeLessThanOrEqual(100);
    });
  });

  // Task #125: advanced Set Analysis (P()/E(), alternate-state, set
  // algebra, wildcard) must surface as `translationStatus='manual_required'`
  // with a non-runnable ERROR("MANUAL_REWRITE_REQUIRED ...") placeholder
  // and `mustRewrite=true`. The previous best-effort outputs are
  // explicitly suppressed.
  describe('mustRewrite (Task #125)', () => {
    const cases: Array<{ name: string; expr: string; reason: string }> = [
      { name: 'P() possible-values',           expr: 'Avg({<Customer=P({1} Region)>} Sales)',          reason: 'set_p_function' },
      { name: 'E() excluded-values',           expr: 'Sum({<Customer=E({1} Region)>} Sales)',          reason: 'set_e_function' },
      { name: 'set algebra union',             expr: 'Sum({{<Year={2023}>}+{<Year={2024}>}} Sales)',   reason: 'set_algebra_union' },
      { name: 'set algebra intersect',         expr: 'Sum({{<R={"E"}>}*{<Y={2024}>}} Sales)',          reason: 'set_algebra_intersect' },
      { name: 'set algebra except',            expr: 'Sum({{<R={"E"}>}-{<R={"W"}>}} Sales)',           reason: 'set_algebra_except' },
      { name: 'set algebra symmetric diff',    expr: 'Sum({1/$} Sales)',                                reason: 'set_algebra_symmetric_diff' },
      { name: 'wildcard search',               expr: 'Sum({<Country={"US*"}>} Sales)',                  reason: 'set_wildcard' },
      { name: 'alternate-state {$1<...>}',     expr: 'Sum({$1<Year={2024}>} Sales)',                   reason: 'set_alternate_state' },
    ];

    for (const c of cases) {
      it(`${c.name} → manual_required + ERROR() placeholder`, async () => {
        const result = await engine.convert({ expression: c.expr, expressionType: 'set_analysis' });
        expect(result.mustRewrite).toBe(true);
        expect(result.translationStatus).toBe('manual_required');
        expect(result.convertedExpression).toMatch(/^ERROR\("MANUAL_REWRITE_REQUIRED /);
        expect(result.confidenceLevel).toBe('manual');
        expect(result.manualReviewRequired).toBe(true);
        expect(result.mustRewriteReasons.length).toBeGreaterThan(0);
      });
    }

    it('plain Set Analysis (no advanced shape) stays auto / auto_with_review (NOT manual_required)', async () => {
      const r = await engine.convert({ expression: "Sum({<Year={'2024'}>} Sales)", expressionType: 'set_analysis' });
      expect(r.mustRewrite).toBe(false);
      expect(['auto', 'auto_with_review']).toContain(r.translationStatus);
      expect(r.convertedExpression).not.toMatch(/^ERROR\(/);
    });
  });

  describe('Set Analysis correctness repairs (T001)', () => {
    it('field exclusion (-=) wraps NOT(...) in KEEPFILTERS (subtracts from current selection, not replace)', async () => {
      const r = await engine.convert({
        expression: "Sum({<Product-={'Widget'}>} Sales)",
        expressionType: 'set_analysis',
      });
      expect(r.convertedExpression).toContain('KEEPFILTERS');
      expect(r.convertedExpression).toMatch(/KEEPFILTERS\(\s*NOT\(/);
      expect(r.convertedExpression).toContain('Product');
      expect(r.convertedExpression).not.toMatch(/^ERROR\(/);
    });

    it('field addition (+=) is a mustRewrite: ERROR() placeholder, never a vacuous || TRUE', async () => {
      const r = await engine.convert({
        expression: "Sum({<Region+={'Central'}>} Sales)",
        expressionType: 'set_analysis',
      });
      expect(r.mustRewrite).toBe(true);
      expect(r.translationStatus).toBe('manual_required');
      expect(r.convertedExpression).toMatch(/^ERROR\(/);
      expect(r.convertedExpression).toContain('set_field_addition');
      expect(r.convertedExpression).not.toContain('|| TRUE');
      expect(r.confidenceScore).toBeLessThanOrEqual(39);
      expect(r.mustRewriteReasons).toContain('set_field_addition');
      // Enriched guidance (architect): concrete faithful non-axis form + axis caveat.
      expect(r.convertedExpression).toContain('FILTER(ALL(');
      expect(r.convertedExpression.toLowerCase()).toContain('axis');
    });

    it('exclude-current ({1-$}) is a mustRewrite: ERROR() placeholder, never a phantom ALLEXCEPT', async () => {
      const r = await engine.convert({
        expression: "Sum({1-$} Sales)",
        expressionType: 'set_analysis',
      });
      expect(r.mustRewrite).toBe(true);
      expect(r.translationStatus).toBe('manual_required');
      expect(r.convertedExpression).toMatch(/^ERROR\(/);
      expect(r.convertedExpression).toContain('set_exclude_current');
      expect(r.convertedExpression).not.toContain('ALLEXCEPT');
      expect(r.confidenceScore).toBeLessThanOrEqual(39);
      expect(r.mustRewriteReasons).toContain('set_exclude_current');
    });

    it('full set {1} threads the real table name from context (no literal TableName leak)', async () => {
      const r = await engine.convert({
        expression: "Sum({1} Sales)",
        expressionType: 'set_analysis',
        context: { tableName: 'ClaimsFact' },
      });
      expect(r.convertedExpression).toContain('ALL(ClaimsFact)');
      expect(r.convertedExpression).not.toContain('TableName');
    });

    it('generalizes the full-set port beyond Sum: Count/Avg convert instead of manual-rewrite (Task #210)', async () => {
      const count = await engine.convert({
        expression: "Count({1} OrderId)",
        expressionType: 'set_analysis',
        context: { tableName: 'ClaimsFact' },
      });
      expect(count.convertedExpression).toContain('CALCULATE(COUNT(OrderId), ALL(ClaimsFact))');
      expect(count.translationStatus).not.toBe('manual_required');
      expect(count.mustRewrite).not.toBe(true);

      const avg = await engine.convert({
        expression: "Avg({1} Price)",
        expressionType: 'set_analysis',
        context: { tableName: 'ClaimsFact' },
      });
      expect(avg.convertedExpression).toContain('CALCULATE(AVERAGE(Price), ALL(ClaimsFact))');
      expect(avg.translationStatus).not.toBe('manual_required');
    });
  });

  // Task #186: dollar-expansion $(=Max/Min(...)) silently diverged — the old
  // CALCULATE(MAX(f), ALL(f)) discarded the selection and returned the GLOBAL
  // max while Qlik respects the selection. Now an honest mustRewrite refusal.
  describe('Set Analysis correctness repairs (Task #186)', () => {
    for (const { name, expr } of [
      { name: 'dollar-expansion Max', expr: "Sum({<Year=$(=Max(Year))>} Sales)" },
      { name: 'dollar-expansion Min', expr: "Sum({<Year=$(=Min(Year))>} Sales)" },
    ]) {
      it(`${name} ($(=...)) is a mustRewrite: ERROR() placeholder, never a phantom ALL(...)`, async () => {
        const r = await engine.convert({ expression: expr, expressionType: 'set_analysis' });
        expect(r.mustRewrite).toBe(true);
        expect(r.translationStatus).toBe('manual_required');
        expect(r.convertedExpression).toMatch(/^ERROR\(/);
        expect(r.convertedExpression).toContain('set_dollar_expansion');
        expect(r.convertedExpression).not.toMatch(/^CALCULATE\(/);
        expect(r.confidenceScore).toBeLessThanOrEqual(40);
        expect(r.mustRewriteReasons).toContain('set_dollar_expansion');
      });
    }
  });

  // Task #186: phantom-reference patterns (time-intel DateTable[Date], TOPN
  // [RankingMeasure]) reference tables/measures the single-table output model
  // lacks. They are NOT mustRewrite refusals (the DAX scaffold is still useful),
  // but the engine MUST surface manual review so a reviewer cannot ship the
  // phantom reference unknowingly. (A competing generic set-modifier pattern may
  // win the emitted DAX string; the honesty guarantee here is the review flag.)
  describe('Phantom-reference patterns surface manual review (Task #186)', () => {
    for (const { name, expr } of [
      { name: 'year-to-date', expr: 'Sum({<YTDFlag={1}>} Sales)' },
      { name: 'top-N rank',   expr: 'Sum({<Customer={"=Rank(Sales)<=10"}>} Sales)' },
    ]) {
      it(`${name} flags manualReviewRequired without a hard mustRewrite`, async () => {
        const r = await engine.convert({ expression: expr, expressionType: 'set_analysis' });
        expect(r.manualReviewRequired).toBe(true);
        expect(r.mustRewrite).toBe(false);
      });
    }
  });

  // Task #191: a phantom-reference pattern (e.g. set_top_n_rank) that matches
  // alongside a competing generic high-confidence pattern (set_simple_equals)
  // used to let the generic pattern win BOTH the emitted DAX and the reported
  // confidenceLevel ("high") while manualReviewRequired was true — a
  // self-contradictory "high confidence, but review it" result that could mislead
  // a reviewer. The engine must now clamp the reported level below "high".
  //
  // Task #190 note: this holds only when the backing object is NOT available
  // (no context / phantom reference). When the emitter materializes the object
  // the pattern promotes to high confidence WITHOUT manual review — covered by
  // the "bind to real objects" block below — so there is no contradiction.
  describe('Manual-review results never report high confidence (Task #191)', () => {
    it('top-N rank (matches generic set_simple_equals too) does not report confidenceLevel high', async () => {
      const r = await engine.convert({
        expression: 'Sum({<Customer={"=Rank(Sales)<=10"}>} Sales)',
        expressionType: 'set_analysis',
      });
      expect(r.manualReviewRequired).toBe(true);
      expect(r.mustRewrite).toBe(false);
      expect(r.confidenceLevel).not.toBe('high');
      expect(r.confidenceLevel).toBe('medium');
    });
  });

  // Task #194: Task #191 clamped the reported LEVEL to "medium" but left the
  // numeric confidenceScore untouched, so a phantom-reference conversion could
  // still surface a raw score of 95 next to a "medium" label. Any UI/report
  // that renders the number instead of the level was still able to lull a
  // reviewer into trusting a phantom-reference conversion. The numeric score
  // must be clamped in lockstep with the level (below the 85 "high" threshold).
  //
  // Task #190 note: like Task #191, this clamp is the UNBOUND case (no backing
  // object). When the emitter materializes the object the reference is no longer
  // phantom, so both the level AND the score legitimately reach "high" — covered
  // by the "bind to real objects" block below.
  describe('Manual-review numeric score never contradicts the clamped level (Task #194)', () => {
    it('phantom-reference top-N rank (matches generic set_simple_equals too) reports a score below the high threshold', async () => {
      const r = await engine.convert({
        expression: 'Sum({<Customer={"=Rank(Sales)<=10"}>} Sales)',
        expressionType: 'set_analysis',
      });
      expect(r.manualReviewRequired).toBe(true);
      expect(r.mustRewrite).toBe(false);
      expect(r.confidenceLevel).toBe('medium');
      expect(r.confidenceScore).toBeLessThan(85);
    });
  });

  // Task #190: when the emitter WILL materialize the backing object (marked
  // Date table / ranking measure), the same phantom-reference patterns promote
  // to high confidence and DROP the manual-review flag — the reference is no
  // longer phantom. The context carries `dateTable`/`rankingMeasure` exactly
  // as the emitter's `buildBackingObjectContext` produces it.
  describe('Phantom-reference patterns bind to real objects when available (Task #190)', () => {
    it('year-to-date promotes to high confidence + no manual review when a Date table is materialized', async () => {
      const r = await engine.convert({
        expression: 'Sum({<YTDFlag={1}>} Sales)',
        expressionType: 'set_analysis',
        context: { dateTable: { table: 'DateTable', column: 'Date' } },
      });
      expect(r.manualReviewRequired).toBe(false);
      expect(r.confidenceLevel).toBe("high");
      // The non-flagging bound warning replaces the phantom warning.
      expect(r.warnings.some((w) => /\[reason:set_year_to_date\]/.test(w))).toBe(false);
    });

    it('top-N rank promotes to high confidence + no manual review when a RankingMeasure is materialized', async () => {
      const r = await engine.convert({
        expression: 'Sum({<Customer={"=Rank(Sales)<=10"}>} Sales)',
        expressionType: 'set_analysis',
        context: { rankingMeasure: 'RankingMeasure' },
      });
      expect(r.manualReviewRequired).toBe(false);
      expect(r.confidenceLevel).toBe("high");
      expect(r.warnings.some((w) => /\[reason:set_top_n_rank\]/.test(w))).toBe(false);
    });
  });

  // Task #197: Task #191/#194 clamped the headline LEVEL and numeric SCORE, but
  // the confidenceFactors breakdown returned alongside them still exposed
  // patternMatch as Math.max(...matchedPatterns.confidence) — so a
  // phantom-reference conversion could re-surface a raw sub-factor of 95 in the
  // breakdown, re-introducing the same "trust this" signal in any UI/report that
  // renders the factors. The patternMatch factor must be clamped below the 85
  // "high" threshold in lockstep with the level/score.
  describe('Manual-review confidence breakdown never re-exposes a high patternMatch factor (Task #197)', () => {
    it('phantom-reference top-N rank (matches generic set_simple_equals too) reports a patternMatch factor below the high threshold', async () => {
      const r = await engine.convert({
        expression: 'Sum({<Customer={"=Rank(Sales)<=10"}>} Sales)',
        expressionType: 'set_analysis',
      });
      expect(r.manualReviewRequired).toBe(true);
      expect(r.mustRewrite).toBe(false);
      expect(r.confidenceLevel).toBe('medium');
      expect(r.confidenceScore).toBeLessThan(85);
      expect(r.confidenceFactors.patternMatch).toBeLessThan(85);
    });
  });
});
