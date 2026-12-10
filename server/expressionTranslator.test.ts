import { describe, it, expect } from 'vitest';
import {
  translateQlikToDAX,
  translateExpressionBatch,
  generateDAXMeasures,
  getCommonTranslations,
  type TranslatedExpression,
} from './expressionTranslator';

describe('translateQlikToDAX — Task #84 ApplyMap rewrite', () => {
  it('rewrites ApplyMap(MapTable, KeyExpr) -> LOOKUPVALUE(MapTable[Value], MapTable[Key], KeyExpr)', () => {
    const r = translateQlikToDAX(`ApplyMap('OrderStatusMap', StatusCode)`);
    expect(r.translated).toBe(
      `LOOKUPVALUE(OrderStatusMap[<VALUE_COL>], OrderStatusMap[<KEY_COL>], [StatusCode])`,
    );
    expect(r.confidence).toBe('low');
    expect(r.warnings.some((w) => /applymap_lookupvalue/.test(w))).toBe(true);
  });

  it('rewrites ApplyMap with default value preserved as 4th arg', () => {
    const r = translateQlikToDAX(`ApplyMap('OrderStatusMap', StatusCode, 'Unknown')`);
    expect(r.translated).toBe(
      `LOOKUPVALUE(OrderStatusMap[<VALUE_COL>], OrderStatusMap[<KEY_COL>], [StatusCode], "Unknown")`,
    );
  });
});

describe('translateQlikToDAX', () => {
  describe('simple aggregation translations', () => {
    it('translates Sum to SUM', () => {
      const result = translateQlikToDAX('Sum(Sales)');
      expect(result.translated).toContain('SUM');
      expect(result.original).toBe('Sum(Sales)');
    });

    it('translates Count to COUNT', () => {
      const result = translateQlikToDAX('Count(OrderID)');
      expect(result.translated).toContain('COUNT');
    });

    it('translates Avg to AVERAGE', () => {
      const result = translateQlikToDAX('Avg(Price)');
      expect(result.translated).toContain('AVERAGE');
    });

    it('translates Min to MIN', () => {
      const result = translateQlikToDAX('Min(Value)');
      expect(result.translated).toContain('MIN');
    });

    it('translates Max to MAX', () => {
      const result = translateQlikToDAX('Max(Value)');
      expect(result.translated).toContain('MAX');
    });

    it('translates Median to MEDIAN', () => {
      const result = translateQlikToDAX('Median(Score)');
      expect(result.translated).toContain('MEDIAN');
    });

    it('translates Stdev to STDEV.S', () => {
      const result = translateQlikToDAX('Stdev(Values)');
      expect(result.translated).toContain('STDEV.S');
    });

    it('translates DistinctCount to DISTINCTCOUNT', () => {
      const result = translateQlikToDAX('Count(DISTINCT CustomerID)');
      expect(result.translated).toContain('DISTINCTCOUNT');
    });

    it('translates NullCount to COUNTBLANK', () => {
      const result = translateQlikToDAX('NullCount(Field)');
      expect(result.translated).toContain('COUNTBLANK');
    });

    it('translates RangeSum to SUMX', () => {
      const result = translateQlikToDAX('RangeSum(Values)');
      expect(result.translated).toContain('SUMX');
      expect(result.warnings.length).toBeGreaterThan(0);
    });
  });

  describe('string function translations', () => {
    it('translates Left to LEFT', () => {
      const result = translateQlikToDAX('Left(Name, 5)');
      expect(result.translated).toContain('LEFT');
    });

    it('translates Right to RIGHT', () => {
      const result = translateQlikToDAX('Right(Name, 3)');
      expect(result.translated).toContain('RIGHT');
    });

    it('translates Mid to MID', () => {
      const result = translateQlikToDAX('Mid(Name, 2, 5)');
      expect(result.translated).toContain('MID');
    });

    it('translates Len to LEN', () => {
      const result = translateQlikToDAX('Len(Description)');
      expect(result.translated).toContain('LEN');
    });

    it('translates Upper to UPPER', () => {
      const result = translateQlikToDAX('Upper(Name)');
      expect(result.translated).toContain('UPPER');
    });

    it('translates Lower to LOWER', () => {
      const result = translateQlikToDAX('Lower(Name)');
      expect(result.translated).toContain('LOWER');
    });

    it('translates Trim to TRIM', () => {
      const result = translateQlikToDAX('Trim(Field)');
      expect(result.translated).toContain('TRIM');
    });

    it('translates Replace to SUBSTITUTE', () => {
      const result = translateQlikToDAX('Replace(Text, Old, New)');
      expect(result.translated).toContain('SUBSTITUTE');
    });

    it('translates Repeat to REPT', () => {
      const result = translateQlikToDAX('Repeat(Char, 5)');
      expect(result.translated).toContain('REPT');
    });
  });

  describe('date function translations', () => {
    it('translates Year to YEAR', () => {
      const result = translateQlikToDAX('Year(OrderDate)');
      expect(result.translated).toContain('YEAR');
    });

    it('translates Month to MONTH', () => {
      const result = translateQlikToDAX('Month(OrderDate)');
      expect(result.translated).toContain('MONTH');
    });

    it('translates Day to DAY', () => {
      const result = translateQlikToDAX('Day(OrderDate)');
      expect(result.translated).toContain('DAY');
    });

    it('translates Today to TODAY', () => {
      const result = translateQlikToDAX('Today()');
      expect(result.translated).toContain('TODAY');
    });

    it('translates Now to NOW', () => {
      const result = translateQlikToDAX('Now()');
      expect(result.translated).toContain('NOW');
    });

    it('translates WeekDay to WEEKDAY', () => {
      const result = translateQlikToDAX('WeekDay(OrderDate)');
      expect(result.translated).toContain('WEEKDAY');
    });

    it('translates MonthStart to STARTOFMONTH', () => {
      const result = translateQlikToDAX('MonthStart(OrderDate)');
      expect(result.translated).toContain('STARTOFMONTH');
    });

    it('translates MonthEnd to ENDOFMONTH', () => {
      const result = translateQlikToDAX('MonthEnd(OrderDate)');
      expect(result.translated).toContain('ENDOFMONTH');
    });

    it('translates AddMonths to EDATE', () => {
      const result = translateQlikToDAX('AddMonths(OrderDate, 3)');
      expect(result.translated).toContain('EDATE');
    });
  });

  describe('conditional translations', () => {
    it('translates If to IF', () => {
      const result = translateQlikToDAX('If(x > 0, 1, 0)');
      expect(result.translated).toContain('IF');
    });

    it('translates Match to SWITCH with notes', () => {
      const result = translateQlikToDAX('Match(Status, Active, Inactive)');
      expect(result.translated).toContain('SWITCH');
      expect(result.warnings.length).toBeGreaterThan(0);
    });

    it('translates Pick to SWITCH with notes', () => {
      const result = translateQlikToDAX('Pick(Index, A, B, C)');
      expect(result.translated).toContain('SWITCH');
      expect(result.warnings.length).toBeGreaterThan(0);
    });

    it('translates IsNull to ISBLANK', () => {
      const result = translateQlikToDAX('IsNull(Field)');
      expect(result.translated).toContain('ISBLANK');
    });

    it('translates Alt to COALESCE', () => {
      const result = translateQlikToDAX('Alt(A, B, C)');
      expect(result.translated).toContain('COALESCE');
    });
  });

  describe('math function translations', () => {
    it('translates Round to ROUND', () => {
      const result = translateQlikToDAX('Round(Value, 2)');
      expect(result.translated).toContain('ROUND');
    });

    it('translates Abs to ABS', () => {
      const result = translateQlikToDAX('Abs(Value)');
      expect(result.translated).toContain('ABS');
    });

    it('translates Sqrt to SQRT', () => {
      const result = translateQlikToDAX('Sqrt(Value)');
      expect(result.translated).toContain('SQRT');
    });

    it('translates Floor to FLOOR', () => {
      const result = translateQlikToDAX('Floor(Value)');
      expect(result.translated).toContain('FLOOR');
    });

    it('translates Ceil to CEILING', () => {
      const result = translateQlikToDAX('Ceil(Value)');
      expect(result.translated).toContain('CEILING');
    });

    it('translates Mod to MOD', () => {
      const result = translateQlikToDAX('Mod(A, B)');
      expect(result.translated).toContain('MOD');
    });
  });

  describe('set analysis translations', () => {
    it('translates set analysis with field filter', () => {
      const result = translateQlikToDAX('Sum({<Year={2024}>} Sales)');
      expect(result.translated).toContain('CALCULATE');
      expect(result.translated).toContain('SUM');
    });

    it('translates full set {1} to ALL', () => {
      const result = translateQlikToDAX('Sum({1} Sales)');
      expect(result.warnings.some(w => w.includes('{1}'))).toBe(true);
    });

    it('translates current selection {$}', () => {
      // Task #551: `{$}` is a no-op in DAX (CALCULATE's default IS the
      // current filter context) — clean conversion, byte-identical with the
      // pattern engine's set_current_selection, no warning needed.
      const result = translateQlikToDAX('Sum({$} Sales)');
      expect(result.translated).toBe('SUM(Sales)');
      expect(result.confidence).toBe('high');
      expect(result.warnings).toEqual([]);
    });

    it('sets confidence to medium when set analysis has warnings', () => {
      const result = translateQlikToDAX('Sum({1} Sales)');
      expect(result.confidence).not.toBe('high');
    });
  });

  describe('confidence levels', () => {
    it('returns high confidence for simple translations', () => {
      const result = translateQlikToDAX('Sum(Sales)');
      expect(result.confidence).toBe('high');
    });

    it('returns medium confidence when warnings exist', () => {
      const result = translateQlikToDAX('RangeSum(Values)');
      expect(['medium', 'low']).toContain(result.confidence);
    });

    it('returns low confidence for untranslatable patterns', () => {
      // Task #54: Aggr() is now auto-translated by patternLibrary —
      // Peek() remains a true row-context-only Qlik function with no
      // DAX equivalent and is the canonical untranslatable example.
      const result = translateQlikToDAX('Peek(SomeField, 0)');
      expect(result.confidence).toBe('low');
    });

    it('returns low confidence for Peek function', () => {
      const result = translateQlikToDAX('Peek(Field, 0)');
      expect(result.confidence).toBe('low');
    });

    it('returns low confidence for Previous function', () => {
      const result = translateQlikToDAX('Previous(Sales)');
      expect(result.confidence).toBe('low');
    });

    it('returns low confidence for Dual function', () => {
      const result = translateQlikToDAX('Dual(Name, 1)');
      expect(result.confidence).toBe('low');
    });
  });

  describe('warnings array', () => {
    it('returns empty warnings for simple translations', () => {
      const result = translateQlikToDAX('Sum(Sales)');
      expect(result.warnings).toEqual([]);
    });

    it('includes notes-based warnings', () => {
      const result = translateQlikToDAX('RangeSum(Values)');
      expect(result.warnings.length).toBeGreaterThan(0);
      expect(result.warnings[0]).toContain('SUMX');
    });

    it('includes untranslatable pattern warnings', () => {
      // Task #54: Aggr() is now auto-translated; Peek() remains untranslatable.
      const result = translateQlikToDAX('Peek(SomeField, 0)');
      expect(result.warnings.some(w => w.includes('may not translate'))).toBe(true);
    });

    it('warns about unknown functions', () => {
      const result = translateQlikToDAX('CustomFunc(x)');
      expect(result.warnings.some(w => w.includes('Unknown function'))).toBe(true);
    });
  });

  describe('expression type determination', () => {
    it('identifies measure for aggregation expressions', () => {
      const result = translateQlikToDAX('Sum(Sales)');
      expect(result.type).toBe('measure');
    });

    it('identifies measure for Count expressions', () => {
      const result = translateQlikToDAX('Count(OrderID)');
      expect(result.type).toBe('measure');
    });

    it('identifies variable for LET expressions', () => {
      const result = translateQlikToDAX('let vYear = 2024');
      expect(result.type).toBe('variable');
    });

    it('identifies variable for SET expressions', () => {
      const result = translateQlikToDAX('set vMonth = 12');
      expect(result.type).toBe('variable');
    });

    it('defaults to calculated_column for other expressions', () => {
      const result = translateQlikToDAX('Year(OrderDate)');
      expect(result.type).toBe('calculated_column');
    });
  });

  describe('edge cases', () => {
    it('handles empty string', () => {
      const result = translateQlikToDAX('');
      expect(result.original).toBe('');
      expect(result.translated).toBeDefined();
    });

    it('handles whitespace-only string', () => {
      const result = translateQlikToDAX('   ');
      expect(result.original).toBe('');
    });

    it('handles expressions with no function match (passthrough)', () => {
      const result = translateQlikToDAX('42');
      expect(result.translated).toBeDefined();
    });

    it('handles very long expressions', () => {
      const longExpr = 'Sum(' + 'A'.repeat(1000) + ')';
      const result = translateQlikToDAX(longExpr);
      expect(result.translated).toContain('SUM');
    });

    it('handles nested functions', () => {
      const result = translateQlikToDAX('If(Sum(Sales) > 0, Sum(Sales), 0)');
      expect(result.translated).toContain('IF');
      expect(result.translated).toContain('SUM');
      expect(result.type).toBe('measure');
    });

    it('preserves the original expression', () => {
      const input = 'Sum(Sales)';
      const result = translateQlikToDAX(input);
      expect(result.original).toBe(input);
    });
  });

  describe('operator translation', () => {
    it('preserves & operator for string concatenation', () => {
      const result = translateQlikToDAX('Field1 & Field2');
      expect(result.translated).toContain('&');
    });

    it('preserves <> not equal operator', () => {
      const result = translateQlikToDAX('If(A <> B, 1, 0)');
      expect(result.translated).toContain('<>');
    });
  });
});

describe('translateExpressionBatch', () => {
  it('categorizes measures correctly', () => {
    const result = translateExpressionBatch(['Sum(Sales)', 'Count(Orders)']);
    expect(result.measures.length).toBe(2);
  });

  it('categorizes calculated columns correctly', () => {
    const result = translateExpressionBatch(['Year(OrderDate)']);
    expect(result.calculatedColumns.length).toBe(1);
  });

  it('categorizes variables correctly', () => {
    const result = translateExpressionBatch(['let vYear = 2024']);
    expect(result.variables.length).toBe(1);
  });

  it('puts low confidence translations in untranslatable', () => {
    // Task #54: Aggr() is now auto-translated; Peek() remains untranslatable.
    const result = translateExpressionBatch(['Peek(SomeField, 0)']);
    expect(result.untranslatable.length).toBe(1);
    expect(result.untranslatable[0].expression).toBe('Peek(SomeField, 0)');
  });

  it('handles empty array', () => {
    const result = translateExpressionBatch([]);
    expect(result.measures).toEqual([]);
    expect(result.calculatedColumns).toEqual([]);
    expect(result.variables).toEqual([]);
    expect(result.untranslatable).toEqual([]);
  });

  it('handles mixed expressions', () => {
    const result = translateExpressionBatch([
      'Sum(Sales)',
      'Year(OrderDate)',
      'let vYear = 2024',
      'Peek(SomeField, 0)',
    ]);
    expect(result.measures.length).toBeGreaterThanOrEqual(1);
    expect(result.calculatedColumns.length).toBeGreaterThanOrEqual(1);
    expect(result.variables.length).toBeGreaterThanOrEqual(1);
    expect(result.untranslatable.length).toBeGreaterThanOrEqual(1);
  });
});

describe('generateDAXMeasures', () => {
  it('generates named measures from translated expressions', () => {
    const expressions: TranslatedExpression[] = [
      { original: 'Sum(Sales)', translated: 'SUM([Sales])', type: 'measure', confidence: 'high', warnings: [] },
      { original: 'Count(Orders)', translated: 'COUNT([Orders])', type: 'measure', confidence: 'high', warnings: [] },
    ];
    const result = generateDAXMeasures(expressions);
    expect(result['Measure_1']).toBe('SUM([Sales])');
    expect(result['Measure_2']).toBe('COUNT([Orders])');
  });

  it('handles empty array', () => {
    const result = generateDAXMeasures([]);
    expect(Object.keys(result)).toHaveLength(0);
  });

  it('uses 1-based naming', () => {
    const expressions: TranslatedExpression[] = [
      { original: 'a', translated: 'b', type: 'measure', confidence: 'high', warnings: [] },
    ];
    const result = generateDAXMeasures(expressions);
    expect(result).toHaveProperty('Measure_1');
    expect(result).not.toHaveProperty('Measure_0');
  });
});

describe('getCommonTranslations', () => {
  it('returns an array of common translations', () => {
    const result = getCommonTranslations();
    expect(Array.isArray(result)).toBe(true);
    expect(result.length).toBeGreaterThan(0);
  });

  it('each translation has qlik, dax, and description fields', () => {
    const result = getCommonTranslations();
    for (const t of result) {
      expect(t).toHaveProperty('qlik');
      expect(t).toHaveProperty('dax');
      expect(t).toHaveProperty('description');
    }
  });

  it('includes Sum(Sales) translation', () => {
    const result = getCommonTranslations();
    const sumTranslation = result.find(t => t.qlik === 'Sum(Sales)');
    expect(sumTranslation).toBeDefined();
    expect(sumTranslation!.dax).toContain('SUM');
  });
});

import {
  extractReasonKeys,
  SET_ANALYSIS_REASON_LABELS,
  MANUAL_REVIEW_REASON_KEYS,
  translateQlikToDAX as translateQlikToDAX_T54,
} from './expressionTranslator';

// Task #54 — reason-key extraction is the contract the worker uses to
// build `expressionFidelity.flaggedReasons`. Any breakage here silently
// blanks the per-reason breakdown in the Expressions tab.
describe('Task #54 — extractReasonKeys + reason-tagged warnings', () => {
  it('extracts a single reason key', () => {
    expect(extractReasonKeys(['[reason:set_wildcard] foo'])).toEqual(['set_wildcard']);
  });

  it('extracts multiple reason keys across warnings', () => {
    const out = extractReasonKeys([
      '[reason:set_alternate_state] alt',
      'no key here',
      '[reason:set_algebra] algebra',
    ]);
    expect(out).toEqual(['set_alternate_state', 'set_algebra']);
  });

  it('returns [] for warnings with no reason tags', () => {
    expect(extractReasonKeys(['plain warning', 'another'])).toEqual([]);
  });

  it('translateQlikToDAX tags wildcard search with [reason:set_wildcard]', () => {
    const r = translateQlikToDAX_T54('Sum({<Product={"*Widget*"}>} Sales)');
    expect(r.warnings.some((w: string) => w.includes('[reason:set_wildcard]'))).toBe(true);
  });

  it('translateQlikToDAX tags alternate-state ref with [reason:set_alternate_state]', () => {
    const r = translateQlikToDAX_T54('Sum({$1<Year={2024}>} Sales)');
    expect(r.warnings.some((w: string) => w.includes('[reason:set_alternate_state]'))).toBe(true);
  });

  it('SET_ANALYSIS_REASON_LABELS covers every key the translator emits', () => {
    const fixtures = [
      'Sum({<Product={"*Widget*"}>} Sales)',
      'Sum({$1<Year={2024}>} Sales)',
      'Sum({<C=P({1} R)>} Sales)',
    ];
    const seen = new Set<string>();
    for (const f of fixtures) {
      const r = translateQlikToDAX_T54(f);
      for (const k of extractReasonKeys(r.warnings)) seen.add(k);
    }
    for (const k of seen) {
      expect(Object.keys(SET_ANALYSIS_REASON_LABELS)).toContain(k);
    }
  });
});

describe('translateQlikToDAX — Set Analysis field +=/-= correctness (worker path)', () => {
  it('field exclusion (-=) keeps the constraint via KEEPFILTERS(NOT(...)), never silently drops it', () => {
    const r = translateQlikToDAX_T54("Count({<Product-={'Widget'}>} Sales)");
    expect(r.translated).toContain('KEEPFILTERS');
    expect(r.translated).toMatch(/KEEPFILTERS\(\s*NOT\(/);
    expect(r.translated).toContain('[Product]');
    expect(r.translated).toContain('"Widget"');
    // regression guard: pre-fix the -= filter vanished → bare aggregation, no CALCULATE wrapper
    expect(r.translated).toContain('CALCULATE');
    // must NOT reintroduce a bare IN keyword — translateFieldReferences would bracket it to [IN]
    expect(r.translated).not.toMatch(/\[IN\]/);
    expect(r.mustRewrite).toBeFalsy();
  });

  it('field exclusion (-=) with multiple values ORs them inside a single NOT()', () => {
    const r = translateQlikToDAX_T54("Sum({<Product-={'Widget','Gadget'}>} Sales)");
    expect(r.translated).toContain('KEEPFILTERS');
    expect(r.translated).toContain('"Widget"');
    expect(r.translated).toContain('"Gadget"');
    expect(r.translated).toContain('||');
    expect(r.translated).not.toMatch(/\[IN\]/);
  });

  it('field addition (+=) is a mustRewrite: ERROR() placeholder + reason key, never a vacuous || TRUE', () => {
    const r = translateQlikToDAX_T54("Count({<Region+={'Central'}>} Sales)");
    expect(r.mustRewrite).toBe(true);
    expect(r.mustRewriteReasons).toContain('set_field_addition');
    expect(r.translated).toMatch(/ERROR\(/);
    expect(r.translated).toContain('set_field_addition');
    expect(r.translated).not.toContain('|| TRUE');
    expect(r.warnings.some(w => w.includes('[reason:set_field_addition]'))).toBe(true);
    // Enriched guidance (architect): concrete faithful non-axis form + axis caveat.
    expect(r.translated).toContain('FILTER(ALL(');
    expect(r.translated.toLowerCase()).toContain('axis');
  });

  it('set_field_addition reason key is registered for UI grouping + manual-review tally', () => {
    expect(Object.keys(SET_ANALYSIS_REASON_LABELS)).toContain('set_field_addition');
    expect(MANUAL_REVIEW_REASON_KEYS.has('set_field_addition')).toBe(true);
  });

  it('set_exclude_current reason key is registered for UI grouping + manual-review tally', () => {
    expect(Object.keys(SET_ANALYSIS_REASON_LABELS)).toContain('set_exclude_current');
    expect(MANUAL_REVIEW_REASON_KEYS.has('set_exclude_current')).toBe(true);
  });
});
