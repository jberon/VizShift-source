import { describe, it, expect } from 'vitest';
import {
  SET_ANALYSIS_PATTERNS,
  AGGR_PATTERNS,
  INTER_RECORD_PATTERNS,
  SCRIPT_PATTERNS,
  ADVANCED_PATTERNS,
  ALL_PATTERNS,
  getPatternCount,
  findMatchingPatterns,
  formatSetLiteral,
  splitSetValues,
  formatSetFilterClause,
  ConversionPattern,
  PatternContext,
} from './patternLibrary';

describe('patternLibrary', () => {
  describe('Pattern Arrays Existence and Size', () => {
    it('SET_ANALYSIS_PATTERNS exists and has 20+ patterns', () => {
      expect(Array.isArray(SET_ANALYSIS_PATTERNS)).toBe(true);
      expect(SET_ANALYSIS_PATTERNS.length).toBeGreaterThanOrEqual(20);
    });

    it('AGGR_PATTERNS exists and has 10+ patterns', () => {
      expect(Array.isArray(AGGR_PATTERNS)).toBe(true);
      expect(AGGR_PATTERNS.length).toBeGreaterThanOrEqual(10);
    });

    it('INTER_RECORD_PATTERNS exists and is an array', () => {
      expect(Array.isArray(INTER_RECORD_PATTERNS)).toBe(true);
      expect(INTER_RECORD_PATTERNS.length).toBeGreaterThan(0);
    });

    it('SCRIPT_PATTERNS exists and is an array', () => {
      expect(Array.isArray(SCRIPT_PATTERNS)).toBe(true);
      expect(SCRIPT_PATTERNS.length).toBeGreaterThan(0);
    });

    it('ADVANCED_PATTERNS exists and is an array', () => {
      expect(Array.isArray(ADVANCED_PATTERNS)).toBe(true);
      expect(ADVANCED_PATTERNS.length).toBeGreaterThan(0);
    });

    it('ALL_PATTERNS combines all pattern arrays', () => {
      const expectedTotal =
        SET_ANALYSIS_PATTERNS.length +
        AGGR_PATTERNS.length +
        INTER_RECORD_PATTERNS.length +
        SCRIPT_PATTERNS.length +
        ADVANCED_PATTERNS.length;
      expect(ALL_PATTERNS.length).toBe(expectedTotal);
    });
  });

  describe('getPatternCount()', () => {
    it('returns correct total', () => {
      const result = getPatternCount();
      expect(result.total).toBe(ALL_PATTERNS.length);
    });

    it('returns byCategory with correct counts', () => {
      const result = getPatternCount();
      expect(result.byCategory).toBeDefined();
      expect(typeof result.byCategory).toBe('object');

      const expectedSetAnalysis = ALL_PATTERNS.filter(p => p.category === 'set_analysis').length;
      expect(result.byCategory['set_analysis']).toBe(expectedSetAnalysis);

      const expectedAggr = ALL_PATTERNS.filter(p => p.category === 'aggr').length;
      expect(result.byCategory['aggr']).toBe(expectedAggr);
    });

    it('sum of byCategory equals total', () => {
      const result = getPatternCount();
      const sum = Object.values(result.byCategory).reduce((a, b) => a + b, 0);
      expect(sum).toBe(result.total);
    });
  });

  describe('findMatchingPatterns()', () => {
    it('finds patterns for a simple set analysis expression', () => {
      const matches = findMatchingPatterns("Sum({<Year={'2024'}>} Sales)");
      expect(matches.length).toBeGreaterThan(0);
      expect(matches.some(p => p.category === 'set_analysis')).toBe(true);
    });

    it('finds patterns for an AGGR expression', () => {
      const matches = findMatchingPatterns("Aggr(Sum(Sales), Customer)");
      expect(matches.length).toBeGreaterThan(0);
      expect(matches.some(p => p.category === 'aggr')).toBe(true);
    });

    it('finds patterns for inter-record expression', () => {
      const matches = findMatchingPatterns("RowNo()");
      expect(matches.length).toBeGreaterThan(0);
    });

    it('returns empty array for non-matching expression', () => {
      const matches = findMatchingPatterns("some random text without patterns");
      expect(matches.length).toBe(0);
    });
  });

  describe('Every pattern has required fields', () => {
    it.each(ALL_PATTERNS.map((p, i) => [p.id, p, i] as const))(
      'pattern "%s" has all required fields',
      (_id, pattern) => {
        expect(pattern.id).toBeDefined();
        expect(typeof pattern.id).toBe('string');
        expect(pattern.category).toBeDefined();
        expect(pattern.qlikPattern).toBeInstanceOf(RegExp);
        expect(pattern.daxTemplate).toBeDefined();
        expect(typeof pattern.confidence).toBe('number');
        expect(pattern.confidence).toBeGreaterThanOrEqual(0);
        expect(pattern.confidence).toBeLessThanOrEqual(100);
        expect(typeof pattern.description).toBe('string');
        expect(pattern.example).toBeDefined();
        expect(typeof pattern.example.qlik).toBe('string');
        expect(typeof pattern.example.dax).toBe('string');
      }
    );
  });

  describe('Pattern regex matching against example.qlik values', () => {
    it('set_simple_equals matches its example', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_simple_equals')!;
      pattern.qlikPattern.lastIndex = 0;
      expect(pattern.qlikPattern.test(pattern.example.qlik)).toBe(true);
    });

    it('set_multiple_values matches its example', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_multiple_values')!;
      pattern.qlikPattern.lastIndex = 0;
      expect(pattern.qlikPattern.test(pattern.example.qlik)).toBe(true);
    });

    it('set_full_set matches its example', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_full_set')!;
      pattern.qlikPattern.lastIndex = 0;
      expect(pattern.qlikPattern.test(pattern.example.qlik)).toBe(true);
    });

    it('set_current_selection matches its example', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_current_selection')!;
      pattern.qlikPattern.lastIndex = 0;
      expect(pattern.qlikPattern.test(pattern.example.qlik)).toBe(true);
    });

    it('aggr_simple_sum matches its example', () => {
      const pattern = AGGR_PATTERNS.find(p => p.id === 'aggr_simple_sum')!;
      pattern.qlikPattern.lastIndex = 0;
      expect(pattern.qlikPattern.test(pattern.example.qlik)).toBe(true);
    });

    it('rowno_simple matches its example', () => {
      const pattern = INTER_RECORD_PATTERNS.find(p => p.id === 'rowno_simple')!;
      pattern.qlikPattern.lastIndex = 0;
      expect(pattern.qlikPattern.test(pattern.example.qlik)).toBe(true);
    });

    it('drop_table matches its example', () => {
      const pattern = SCRIPT_PATTERNS.find(p => p.id === 'drop_table')!;
      pattern.qlikPattern.lastIndex = 0;
      expect(pattern.qlikPattern.test(pattern.example.qlik)).toBe(true);
    });

    it('null_coalesce matches its example', () => {
      const pattern = ADVANCED_PATTERNS.find(p => p.id === 'null_coalesce')!;
      pattern.qlikPattern.lastIndex = 0;
      expect(pattern.qlikPattern.test(pattern.example.qlik)).toBe(true);
    });
  });

  describe('daxTemplate functions produce expected output', () => {
    it('set_simple_equals produces correct DAX', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_simple_equals')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec("Sum({<Year={'2024'}>} Sales)");
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toContain('CALCULATE');
        expect(result).toContain('SUM');
        expect(result).toContain('Sales');
        expect(result).toContain('Year');
        expect(result).toContain('2024');
      }
    });

    it('set_full_set without context emits runnable REMOVEFILTERS(), never a TableName placeholder', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_full_set')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec("Sum({1} Sales)");
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toContain('REMOVEFILTERS()');
        expect(result).not.toContain('TableName');
      }
    });

    it('aggr_simple_sum produces SUMMARIZE', () => {
      const pattern = AGGR_PATTERNS.find(p => p.id === 'aggr_simple_sum')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec("Aggr(Sum(Sales), Customer)");
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toContain('SUMMARIZE');
        expect(result).toContain('Customer');
        expect(result).toContain('Sales');
      }
    });

    it('null_coalesce produces COALESCE', () => {
      const pattern = ADVANCED_PATTERNS.find(p => p.id === 'null_coalesce')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec("Alt(Value, 0)");
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toContain('COALESCE');
        expect(result).toContain('Value');
        expect(result).toContain('0');
      }
    });

    it('rowno_simple produces ROWNUMBER()', () => {
      const pattern = INTER_RECORD_PATTERNS.find(p => p.id === 'rowno_simple')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec("RowNo()");
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toBe('ROWNUMBER()');
      }
    });
  });

  describe('formatSetLiteral() — honest literal typing (numeric vs string)', () => {
    it('returns bare integer literals UNQUOTED', () => {
      expect(formatSetLiteral('2024')).toBe('2024');
    });
    it('returns bare negative/decimal literals UNQUOTED', () => {
      expect(formatSetLiteral('-3.5')).toBe('-3.5');
      expect(formatSetLiteral('0')).toBe('0');
    });
    it('wraps quoted-numeric literals as DAX strings (source intent = string)', () => {
      expect(formatSetLiteral("'2024'")).toBe('"2024"');
    });
    it('wraps bare text as a DAX string', () => {
      expect(formatSetLiteral('East')).toBe('"East"');
    });
    it('strips source single/double quotes then re-wraps text', () => {
      expect(formatSetLiteral("'East'")).toBe('"East"');
      expect(formatSetLiteral('"East"')).toBe('"East"');
    });
    it('trims surrounding whitespace before deciding type', () => {
      expect(formatSetLiteral('  2024  ')).toBe('2024');
      expect(formatSetLiteral("  'East' ")).toBe('"East"');
    });
  });

  describe('Set Analysis numeric-literal fidelity (regression: no quoted number against a numeric column)', () => {
    it('set_simple_equals emits an UNQUOTED number for a bare numeric literal {2024}', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_simple_equals')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec('Sum({<Year={2024}>} Sales)');
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toContain('Year = 2024');
        expect(result).not.toContain('Year = "2024"');
      }
    });
    it("set_simple_equals emits a QUOTED string for a quoted literal {'2024'}", () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_simple_equals')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec("Sum({<Year={'2024'}>} Sales)");
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toContain('Year = "2024"');
      }
    });
    it('literal-emitting Set Analysis patterns carry the literal-typing honesty note', () => {
      const ids = ['set_simple_equals', 'set_multiple_values', 'set_multiple_fields'];
      for (const id of ids) {
        const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === id)!;
        expect(
          pattern.warnings?.some(w => /verify against the Power BI column data type/i.test(w)),
        ).toBe(true);
      }
    });
  });

  describe('splitSetValues() + formatSetFilterClause() — comma-list safety', () => {
    it('splitSetValues splits on TOP-LEVEL commas only, preserving quoted commas', () => {
      expect(splitSetValues("'East','West'")).toEqual(["'East'", "'West'"]);
      expect(splitSetValues("'A, B','C'")).toEqual(["'A, B'", "'C'"]);
      expect(splitSetValues('1, 2 , 3')).toEqual(['1', '2', '3']);
    });
    it('single value emits an equals clause', () => {
      expect(formatSetFilterClause('Year', '2024')).toBe('Year = 2024');
      expect(formatSetFilterClause('Region', "'East'")).toBe('Region = "East"');
    });
    it('multiple string values emit an IN clause', () => {
      expect(formatSetFilterClause('Region', "'East','West'")).toBe('Region IN {"East", "West"}');
    });
    it('multiple numeric values emit an IN clause UNQUOTED', () => {
      expect(formatSetFilterClause('Id', '1,2,3')).toBe('Id IN {1, 2, 3}');
    });
    it('formatSetLiteral escapes an embedded double-quote (valid DAX, fails loud not silent)', () => {
      expect(formatSetLiteral('O"Brien')).toBe('"O""Brien"');
    });
  });

  describe('Set Analysis multi-value fidelity (regression: no comma-list mangled into one equals)', () => {
    it('set_simple_equals emits IN for a two-value list, never a mangled equals', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_simple_equals')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec("Sum({<Region={'East','West'}>} Sales)");
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toContain('Region IN {"East", "West"}');
        expect(result).not.toContain("','");
      }
    });
    it('set_simple_equals emits IN for a three-value list (set_multiple_values only handles two)', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_simple_equals')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec("Sum({<Region={'East','West','North'}>} Sales)");
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toContain('Region IN {"East", "West", "North"}');
      }
    });
    it('set_simple_equals emits UNQUOTED numbers in a multi-value IN', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_simple_equals')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec('Sum({<Id={1,2,3}>} Sales)');
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toContain('Id IN {1, 2, 3}');
      }
    });
    it('set_multiple_fields emits IN for a multi-value field alongside a single-value field', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_multiple_fields')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec("Sum({<Year={'2024'},Region={'East','West'}>} Sales)");
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toContain('Year = "2024"');
        expect(result).toContain('Region IN {"East", "West"}');
      }
    });
    it('set_count_distinct (parseSetFilters path) emits IN for a multi-value filter', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_count_distinct')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec("Count({<Region={'East','West'}>} distinct CustomerID)");
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toContain('Region IN {"East", "West"}');
      }
    });
    it('set_field_exclusion quotes string exclusion values (multi-value)', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_field_exclusion')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec("Sum({<Product-={'Widget','Gadget'}>} Sales)");
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toContain('NOT(Product IN {"Widget", "Gadget"})');
      }
    });
    it('set_field_exclusion keeps numeric exclusion values UNQUOTED', () => {
      const pattern = SET_ANALYSIS_PATTERNS.find(p => p.id === 'set_field_exclusion')!;
      pattern.qlikPattern.lastIndex = 0;
      const match = pattern.qlikPattern.exec('Sum({<Id-={1,2}>} Sales)');
      expect(match).not.toBeNull();
      if (typeof pattern.daxTemplate === 'function' && match) {
        const result = pattern.daxTemplate(match);
        expect(result).toContain('NOT(Id IN {1, 2})');
      }
    });
  });

  describe('ConversionPattern and PatternContext interfaces compile correctly', () => {
    it('can create a valid ConversionPattern object', () => {
      const pattern: ConversionPattern = {
        id: 'test_pattern',
        category: 'set_analysis',
        qlikPattern: /test/gi,
        daxTemplate: 'TEST()',
        confidence: 85,
        description: 'Test pattern',
        example: { qlik: 'test()', dax: 'TEST()' },
      };
      expect(pattern.id).toBe('test_pattern');
    });

    it('can create a ConversionPattern with function daxTemplate', () => {
      const pattern: ConversionPattern = {
        id: 'test_fn',
        category: 'aggr',
        qlikPattern: /test/gi,
        daxTemplate: (match) => `RESULT(${match[0]})`,
        confidence: 90,
        description: 'Test function pattern',
        example: { qlik: 'test()', dax: 'RESULT(test())' },
      };
      expect(typeof pattern.daxTemplate).toBe('function');
    });

    it('can create a valid PatternContext object', () => {
      const context: PatternContext = {
        tableName: 'Sales',
        fieldName: 'Amount',
        dimensions: ['Year', 'Region'],
        sortColumn: 'Date',
        groupColumn: 'Customer',
      };
      expect(context.tableName).toBe('Sales');
      expect(context.dimensions).toHaveLength(2);
    });
  });

  // Task #54: new patterns expand DAX coverage for Set Analysis idioms that
  // previously fell into the generic "advanced — manual review" bucket.
  describe('Task #54 — Set Analysis pattern expansion', () => {
    function findById(id: string) {
      const p = SET_ANALYSIS_PATTERNS.find((x) => x.id === id);
      if (!p) throw new Error(`pattern not found: ${id}`);
      return p;
    }
    function applyTemplate(id: string, expr: string): string {
      const p = findById(id);
      p.qlikPattern.lastIndex = 0;
      const m = p.qlikPattern.exec(expr);
      if (!m) throw new Error(`pattern ${id} did not match: ${expr}`);
      return typeof p.daxTemplate === 'function' ? p.daxTemplate(m) : p.daxTemplate;
    }

    it('set_alternate_state_bracket_ref emits a non-runnable ERROR() placeholder + carries mustRewrite metadata (Task #125)', () => {
      const dax = applyTemplate('set_alternate_state_bracket_ref', 'If([Comparison::Year] = 2024, 1, 0)');
      expect(dax).toMatch(/^ERROR\("MANUAL_REWRITE_REQUIRED \[set_alternate_state_bracket\]/);
      expect(dax).toContain('Comparison');
      expect(dax).not.toContain("SELECTEDVALUE('Comparison State'[Year])");
      const p = findById('set_alternate_state_bracket_ref');
      expect(p.mustRewrite).toBe(true);
      expect(p.requiresManualReview).toBe(true);
    });

    // Task #125: P()/E()/set-algebra/wildcard/alternate-state now emit
    // non-runnable ERROR("MANUAL_REWRITE_REQUIRED ...") placeholders.
    // The previous best-effort assertions (CALCULATE(..., IN VALUES(...)),
    // INTERSECT(...), EXCEPT(...), etc.) intentionally do not hold any
    // more — see task-125.md.
    it('set_p_function_generic emits a non-runnable ERROR() placeholder + carries mustRewrite metadata', () => {
      const dax = applyTemplate('set_p_function_generic', 'Avg({<Customer=P({1} Region)>} Sales)');
      expect(dax).toMatch(/^ERROR\("MANUAL_REWRITE_REQUIRED \[set_p_function\]/);
      expect(dax).toContain('Original Qlik:');
      const p = findById('set_p_function_generic');
      expect(p.mustRewrite).toBe(true);
      expect(p.mustRewriteReason).toBe('set_p_function');
      expect(p.requiresManualReview).toBe(true);
      expect(p.confidence).toBeLessThan(60);
    });

    it('set_p_function_generic refuses to translate Count/Min/Max (no IN VALUES leak)', () => {
      const countDax = applyTemplate('set_p_function_generic', 'Count({<Customer=P({1} Region)>} OrderID)');
      expect(countDax).toMatch(/^ERROR\(/);
      expect(countDax).not.toMatch(/\bCOUNT\(OrderID\)/);
      const maxDax = applyTemplate('set_p_function_generic', 'Max({<Customer=P({1} Region)>} Sales)');
      expect(maxDax).toMatch(/^ERROR\(/);
    });

    it('set_e_function_generic emits a non-runnable ERROR() placeholder + carries mustRewrite metadata', () => {
      const dax = applyTemplate('set_e_function_generic', 'Sum({<Customer=E({1} Region)>} Sales)');
      expect(dax).toMatch(/^ERROR\("MANUAL_REWRITE_REQUIRED \[set_e_function\]/);
      expect(findById('set_e_function_generic').mustRewrite).toBe(true);
    });

    it('set_algebra_union emits a non-runnable ERROR() placeholder (no phantom Dim[Key] table leak)', () => {
      const dax = applyTemplate('set_algebra_union', 'Sum({{<Year={2023}>}+{<Year={2024}>}} Sales)');
      expect(dax).toMatch(/^ERROR\("MANUAL_REWRITE_REQUIRED \[set_algebra_union\]/);
      expect(dax).not.toContain("'Dim'[Key]");
      expect(findById('set_algebra_union').mustRewrite).toBe(true);
    });

    it('set_algebra_intersect emits a non-runnable ERROR() placeholder', () => {
      const dax = applyTemplate('set_algebra_intersect', 'Sum({{<R={"E"}>}*{<Y={2024}>}} Sales)');
      expect(dax).toMatch(/^ERROR\("MANUAL_REWRITE_REQUIRED \[set_algebra_intersect\]/);
      // INTERSECT( does appear inside the suggestion text ("rewrite as
      // CALCULATE(..., INTERSECT(...))"), but not as runnable DAX —
      // it's safely inside the ERROR("...") string literal.
      expect(findById('set_algebra_intersect').mustRewrite).toBe(true);
    });

    it('set_algebra_except emits a non-runnable ERROR() placeholder', () => {
      const dax = applyTemplate('set_algebra_except', 'Sum({{<R={"E"}>}-{<R={"W"}>}} Sales)');
      expect(dax).toMatch(/^ERROR\("MANUAL_REWRITE_REQUIRED \[set_algebra_except\]/);
      expect(findById('set_algebra_except').mustRewrite).toBe(true);
    });

    it('set_algebra_symmetric_diff emits a non-runnable ERROR() placeholder', () => {
      const dax = applyTemplate('set_algebra_symmetric_diff', 'Sum({1/$} Sales)');
      expect(dax).toMatch(/^ERROR\("MANUAL_REWRITE_REQUIRED \[set_algebra_symmetric_diff\]/);
      expect(findById('set_algebra_symmetric_diff').mustRewrite).toBe(true);
    });

    it('set_top_n_rank emits TOPN with the parsed N', () => {
      const dax = applyTemplate('set_top_n_rank', 'Sum({<Customer={"=Rank(Sales)<=10"}>} Sales)');
      expect(dax).toContain('TOPN(10, VALUES(Customer)');
      expect(dax).toContain('[RankingMeasure]');
    });

    // Task #195: the regex must match an aggregation wrapper inside Rank(...),
    // not just a bare field, so `Rank(Avg(f))` etc. are recognized as top-N.
    it('set_top_n_rank matches an aggregation wrapper inside Rank(...)', () => {
      const dax = applyTemplate('set_top_n_rank', 'Sum({<Customer={"=Rank(Avg(Margin))<=5"}>} Sales)');
      expect(dax).toContain('TOPN(5, VALUES(Customer)');
      expect(dax).toContain('[RankingMeasure]');
    });

    // Task #186: phantom-reference honesty. The DAX shape is right but it
    // references a table/measure the single-table output model lacks, so it
    // throws at model load. These MUST be medium-confidence + requiresManualReview
    // + carry a [reason:KEY] tag so the worker fidelity tally FLAGS them rather
    // than crediting them as faithful.
    describe('Task #186 — phantom-reference patterns are flagged, not credited', () => {
      const timeIntel: Array<{ id: string; reason: string; func: string }> = [
        { id: 'set_year_to_date',       reason: 'set_year_to_date',       func: 'DATESYTD' },
        { id: 'set_month_to_date',      reason: 'set_month_to_date',      func: 'DATESMTD' },
        { id: 'set_quarter_to_date',    reason: 'set_quarter_to_date',    func: 'DATESQTD' },
        { id: 'set_prior_year',         reason: 'set_prior_year',         func: 'SAMEPERIODLASTYEAR' },
        { id: 'set_prior_period_months',reason: 'set_prior_period_months',func: 'DATEADD' },
        { id: 'set_rolling_12_months',  reason: 'set_rolling_12_months',  func: 'DATESINPERIOD' },
      ];
      for (const { id, reason, func } of timeIntel) {
        it(`${id}: requiresManualReview, medium confidence, [reason:${reason}] warning`, () => {
          const p = findById(id);
          expect(p.requiresManualReview).toBe(true);
          expect(p.mustRewrite).not.toBe(true); // keeps the useful DAX scaffold
          // Medium band (65..84) so the worker flags it (high would credit faithful).
          expect(p.confidence).toBeGreaterThanOrEqual(65);
          expect(p.confidence).toBeLessThan(85);
          expect(p.warnings?.some((w) => w.includes(`[reason:${reason}]`))).toBe(true);
          expect(p.warnings?.some((w) => /phantom/i.test(w))).toBe(true);
          expect(p.warnings?.some((w) => w.includes(func))).toBe(true);
        });
      }

      it('set_top_n_rank: requiresManualReview, medium confidence, phantom [RankingMeasure] called out', () => {
        const p = findById('set_top_n_rank');
        expect(p.requiresManualReview).toBe(true);
        expect(p.mustRewrite).not.toBe(true);
        expect(p.confidence).toBeGreaterThanOrEqual(65);
        expect(p.confidence).toBeLessThan(85);
        expect(p.warnings?.some((w) => w.includes('[reason:set_top_n_rank]'))).toBe(true);
        expect(p.warnings?.some((w) => /phantom/i.test(w) && w.includes('[RankingMeasure]'))).toBe(true);
      });
    });

    // Task #186: dollar-expansion Max/Min silently DIVERGED — the old
    // CALCULATE(MAX(f), ALL(f)) ignored the current selection and returned the
    // GLOBAL max, while Qlik $(=Max(f)) respects the selection. No clean
    // context-free DAX form exists, so these are honest mustRewrite refusals.
    describe('Task #186 — dollar-expansion Max/Min are honest refusals', () => {
      const cases: Array<{ id: string; expr: string }> = [
        { id: 'set_dollar_expansion_max', expr: 'Sum({<Year=$(=Max(Year))>} Sales)' },
        { id: 'set_dollar_expansion_min', expr: 'Sum({<Year=$(=Min(Year))>} Sales)' },
      ];
      for (const { id, expr } of cases) {
        it(`${id}: ERROR() placeholder + mustRewrite + confidence <= 40`, () => {
          const p = findById(id);
          const dax = applyTemplate(id, expr);
          expect(dax).toMatch(/^ERROR\("MANUAL_REWRITE_REQUIRED \[set_dollar_expansion\]/);
          // The silently-wrong CALCULATE(..., ALL(...)) form is gone as
          // RUNNABLE DAX — anything after the ERROR( is a string literal.
          expect(dax).not.toMatch(/^CALCULATE\(/);
          expect(p.mustRewrite).toBe(true);
          expect(p.requiresManualReview).toBe(true);
          expect(p.mustRewriteReason).toBe('set_dollar_expansion');
          expect(p.confidence).toBeLessThanOrEqual(40);
          expect(p.warnings?.some((w) => w.includes('[reason:set_dollar_expansion]'))).toBe(true);
        });
      }
    });

    it('set_month_to_date emits DATESMTD', () => {
      const dax = applyTemplate('set_month_to_date', 'Sum({<MTDFlag={1}>} Sales)');
      expect(dax).toBe('CALCULATE(SUM(Sales), DATESMTD(DateTable[Date]))');
    });

    it('set_quarter_to_date emits DATESQTD', () => {
      const dax = applyTemplate('set_quarter_to_date', 'Sum({<QTDFlag={1}>} Sales)');
      expect(dax).toContain('DATESQTD');
    });

    it('set_prior_period_months emits DATEADD with the parsed lag', () => {
      const dax = applyTemplate(
        'set_prior_period_months',
        'Sum({<MonthYear={"=$(=AddMonths(Max(MonthYear),-3))"}>} Sales)'
      );
      expect(dax).toBe('CALCULATE(SUM(Sales), DATEADD(DateTable[Date], -3, MONTH))');
    });

    it('every new Task-#54 pattern carries a [reason:KEY] tag in warnings (when it has warnings)', () => {
      const ids = [
        'set_alternate_state_bracket_ref',
        'set_p_function_generic',
        'set_e_function_generic',
        'set_algebra_union',
        'set_algebra_intersect',
        'set_algebra_except',
        'set_top_n_rank',
      ];
      for (const id of ids) {
        const p = findById(id);
        if (p.warnings && p.warnings.length > 0) {
          expect(p.warnings.some((w) => /\[reason:[a-z0-9_]+\]/i.test(w))).toBe(true);
        }
      }
    });
  });

  describe('Set Analysis correctness (T001) — daxTemplate behavior', () => {
    const getPattern = (id: string) => {
      const p = SET_ANALYSIS_PATTERNS.find((x) => x.id === id);
      if (!p) throw new Error(`pattern ${id} not found`);
      return p;
    };
    const runTemplate = (id: string, input: string, context?: PatternContext) => {
      const p = getPattern(id);
      p.qlikPattern.lastIndex = 0;
      const m = p.qlikPattern.exec(input);
      if (!m) throw new Error(`pattern ${id} did not match ${input}`);
      return typeof p.daxTemplate === 'function'
        ? p.daxTemplate(m as unknown as RegExpMatchArray, context)
        : p.daxTemplate;
    };

    it('set_full_set threads context.tableName into ALL()', () => {
      const dax = runTemplate('set_full_set', 'Sum({1} Sales)', { tableName: 'ClaimsFact' });
      expect(dax).toContain('ALL(ClaimsFact)');
      expect(dax).not.toContain('TableName');
    });

    it('set_full_set without context emits runnable REMOVEFILTERS(), not a TableName placeholder', () => {
      const dax = runTemplate('set_full_set', 'Sum({1} Sales)');
      expect(dax).toContain('REMOVEFILTERS()');
      expect(dax).not.toContain('TableName');
    });

    it('set_field_exclusion emits KEEPFILTERS(NOT(... IN ...)) — subtract from current selection', () => {
      const dax = runTemplate('set_field_exclusion', "Sum({<Product-={'Widget'}>} Sales)");
      expect(dax).toContain('KEEPFILTERS');
      expect(dax).toMatch(/KEEPFILTERS\(\s*NOT\(/);
      expect(dax).toContain('"Widget"');
      expect(dax).not.toContain('|| TRUE');
    });

    it('set_field_addition is mustRewrite and emits a non-runnable ERROR() placeholder (no || TRUE) with faithful-form + axis guidance', () => {
      const p = getPattern('set_field_addition');
      expect(p.mustRewrite).toBe(true);
      expect(p.mustRewriteReason).toBe('set_field_addition');
      const dax = runTemplate('set_field_addition', "Sum({<Region+={'Central'}>} Sales)");
      expect(dax).toMatch(/^ERROR\(/);
      expect(dax).toContain('set_field_addition');
      expect(dax).not.toContain('|| TRUE');
      // Enriched guidance (architect): concrete faithful non-axis form + axis caveat.
      expect(dax).toContain('FILTER(ALL(');
      expect(dax.toLowerCase()).toContain('axis');
    });

    it('set_exclude_current ({1-$}) is mustRewrite and emits a non-runnable ERROR() placeholder (no phantom ALLEXCEPT/DimTable)', () => {
      const p = getPattern('set_exclude_current');
      expect(p.mustRewrite).toBe(true);
      expect(p.mustRewriteReason).toBe('set_exclude_current');
      const dax = runTemplate('set_exclude_current', 'Sum({1-$} Sales)');
      expect(dax).toMatch(/^ERROR\(/);
      expect(dax).toContain('set_exclude_current');
      // The old silently-wrong form emitted ALLEXCEPT + a phantom DimTable — never again.
      expect(dax).not.toContain('ALLEXCEPT');
      expect(dax).not.toContain('DimTable');
    });
  });
});
