import { describe, it, expect } from 'vitest';
import {
  extractTopNRankSpec,
  resolveRankingSpec,
  buildRankingMeasure,
  buildBackingObjectContext,
  buildDateTableRawTable,
  dateTableReferenced,
  buildDateRangeFallbackWarning,
  TIME_INTEL_DATE_TABLE,
  TIME_INTEL_DATE_COLUMN,
  TIME_INTEL_DATE_REFERENCE_TOKEN,
  TIME_INTEL_CALENDAR_HIERARCHY,
  DATE_TABLE_START_YEAR,
  DATE_TABLE_END_YEAR,
} from './timeIntelModel';

// Task #195: the ranking measure must reproduce the aggregation the Qlik
// `Rank(...)` used (Avg/Count/Max/Min), not just SUM. Anything we cannot
// reproduce faithfully must NOT bind (phantom [RankingMeasure] + manual review
// stays) so a chart never ships ranked by the wrong aggregation.
describe('Task #195 — top-N ranking aggregation detection', () => {
  const topN = (inner: string) => `Sum({<Customer={"=Rank(${inner})<=10"}>} Sales)`;

  describe('extractTopNRankSpec', () => {
    it('treats a bare field as an implicit SUM (pre-#195 behavior)', () => {
      expect(extractTopNRankSpec(topN('Sales'))).toEqual({ aggregation: 'SUM', field: 'Sales' });
    });

    it('detects explicit Sum/Avg/Count/Max/Min', () => {
      expect(extractTopNRankSpec(topN('Sum(Sales)'))).toEqual({ aggregation: 'SUM', field: 'Sales' });
      expect(extractTopNRankSpec(topN('Avg(Sales)'))).toEqual({ aggregation: 'AVERAGE', field: 'Sales' });
      expect(extractTopNRankSpec(topN('Average(Sales)'))).toEqual({ aggregation: 'AVERAGE', field: 'Sales' });
      expect(extractTopNRankSpec(topN('Count(Sales)'))).toEqual({ aggregation: 'COUNTA', field: 'Sales' });
      expect(extractTopNRankSpec(topN('Max(Sales)'))).toEqual({ aggregation: 'MAX', field: 'Sales' });
      expect(extractTopNRankSpec(topN('Min(Sales)'))).toEqual({ aggregation: 'MIN', field: 'Sales' });
    });

    it('maps Count(DISTINCT f) to DISTINCTCOUNT', () => {
      expect(extractTopNRankSpec(topN('Count(DISTINCT Customer)'))).toEqual({
        aggregation: 'DISTINCTCOUNT',
        field: 'Customer',
      });
    });

    it('is case-insensitive on the aggregation name', () => {
      expect(extractTopNRankSpec(topN('AVG(Sales)'))).toEqual({ aggregation: 'AVERAGE', field: 'Sales' });
    });

    it('returns undefined for aggregations we cannot reproduce faithfully', () => {
      expect(extractTopNRankSpec(topN('Sum(Sales)/Count(Orders)'))).toBeUndefined();
      expect(extractTopNRankSpec(topN('Sum(Sales * Qty)'))).toBeUndefined();
      expect(extractTopNRankSpec(topN('Aggr(Sum(Sales), Region)'))).toBeUndefined();
      expect(extractTopNRankSpec(topN('Only(Sales)'))).toBeUndefined();
    });

    it('returns undefined when the expression is not a top-N-rank shape', () => {
      expect(extractTopNRankSpec('Sum({<Region={"US"}>} Sales)')).toBeUndefined();
    });
  });

  describe('resolveRankingSpec', () => {
    it('resolves a single consistent spec across expressions', () => {
      expect(resolveRankingSpec([topN('Avg(Sales)'), topN('Avg(Sales)')])).toEqual({
        aggregation: 'AVERAGE',
        field: 'Sales',
      });
    });

    it('returns undefined when the aggregation diverges (same field, different agg)', () => {
      expect(resolveRankingSpec([topN('Avg(Sales)'), topN('Sum(Sales)')])).toBeUndefined();
    });

    it('returns undefined when the field diverges', () => {
      expect(resolveRankingSpec([topN('Avg(Sales)'), topN('Avg(Margin)')])).toBeUndefined();
    });

    it('returns undefined when ANY top-N expression is unfaithful', () => {
      expect(resolveRankingSpec([topN('Avg(Sales)'), topN('Sum(Sales)/Count(Orders)')])).toBeUndefined();
    });

    it('returns undefined when there are no top-N expressions', () => {
      expect(resolveRankingSpec(['Sum({<Region={"US"}>} Sales)'])).toBeUndefined();
    });
  });

  describe('buildRankingMeasure', () => {
    it('emits the detected aggregation function, not a hardcoded SUM', () => {
      expect(buildRankingMeasure('Sales', { aggregation: 'AVERAGE', field: 'Revenue' }).expression).toBe(
        "AVERAGE('Sales'[Revenue])",
      );
      expect(buildRankingMeasure('Sales', { aggregation: 'DISTINCTCOUNT', field: 'Customer' }).expression).toBe(
        "DISTINCTCOUNT('Sales'[Customer])",
      );
      expect(buildRankingMeasure('Sales', { aggregation: 'MAX', field: 'Revenue' }).expression).toBe(
        "MAX('Sales'[Revenue])",
      );
    });
  });

  describe('buildBackingObjectContext honesty gate', () => {
    it('advertises rankingMeasure only when a single faithful spec exists', () => {
      expect(buildBackingObjectContext([], [topN('Avg(Sales)')]).rankingMeasure).toBe('RankingMeasure');
      // Divergent aggregations ⇒ no measure ⇒ phantom + manual review stays.
      expect(
        buildBackingObjectContext([], [topN('Avg(Sales)'), topN('Sum(Sales)')]).rankingMeasure,
      ).toBeUndefined();
      // Unfaithful aggregation ⇒ no measure.
      expect(buildBackingObjectContext([], [topN('Sum(Sales)/Count(Orders)')]).rankingMeasure).toBeUndefined();
    });
  });
});

describe("buildDateTableRawTable (Task #196 calendar hierarchy)", () => {
  it("marks the table as a Time table with the canonical Date column", () => {
    const t = buildDateTableRawTable();
    expect(t.name).toBe(TIME_INTEL_DATE_TABLE);
    expect(t.dataCategory).toBe("Time");
    const dateCol = t.columns.find((c) => c.name === TIME_INTEL_DATE_COLUMN);
    expect(dateCol).toBeDefined();
    expect(dateCol!.sourceColumn).toBe(TIME_INTEL_DATE_COLUMN);
  });

  it("emits Year / Quarter / Month / Month Name calculated columns", () => {
    const t = buildDateTableRawTable();
    for (const name of ["Year", "Quarter", "Month", "Month Name"]) {
      const col = t.columns.find((c) => c.name === name);
      expect(col, `column ${name}`).toBeDefined();
      expect(col!.type).toBe("calculated");
      expect(col!.expression).toContain(
        `'${TIME_INTEL_DATE_TABLE}'[${TIME_INTEL_DATE_COLUMN}]`,
      );
    }
  });

  it("sorts Month Name by the Month number (so Jan…Dec, not alphabetical)", () => {
    const t = buildDateTableRawTable();
    const monthName = t.columns.find((c) => c.name === "Month Name");
    expect(monthName!.sortByColumn).toBe("Month");
    expect(monthName!.dataType).toBe("string");
    const month = t.columns.find((c) => c.name === "Month");
    expect(month!.dataType).toBe("int64");
  });

  it("uses the fixed 2010–2035 window when no fact range source is given", () => {
    const m = buildDateTableRawTable().partitions[0].source.expression;
    expect(m).toContain("#date(2010, 1, 1)");
    expect(m).toContain("#date(2035, 12, 31)");
    expect(m).not.toContain("Table.Column");
  });

  it("derives the range from the fact's min/max date, try-guarded to the fixed fallback", () => {
    const m = buildDateTableRawTable({ table: "Sales", columns: ["OrderDate"] })
      .partitions[0].source.expression;
    // References the fact query + column.
    expect(m).toContain('#"Sales"');
    expect(m).toContain('"OrderDate"');
    expect(m).toContain("List.Min");
    expect(m).toContain("List.Max");
    expect(m).toContain("List.RemoveNulls");
    // Falls back to the fixed window on any refresh-time failure.
    expect(m).toContain("otherwise #date(2010, 1, 1)");
    expect(m).toContain("otherwise #date(2035, 12, 31)");
  });

  it("tries every candidate column name in order before the fixed fallback (Task #235)", () => {
    // Target name first, source name second — resolves regardless of which name
    // the fact query's Power Query output actually uses (load-path dependent).
    const m = buildDateTableRawTable({
      table: "Sales",
      columns: ["Order Date", "OrderDate"],
    }).partitions[0].source.expression;
    // Both candidate names are referenced.
    expect(m).toContain('"Order Date"');
    expect(m).toContain('"OrderDate"');
    // The target candidate is tried before the source candidate (short-circuit
    // order): its Table.Column appears earlier in the emitted M.
    expect(m.indexOf('"Order Date"')).toBeLessThan(m.indexOf('"OrderDate"'));
    // Nested try/otherwise: two attempts per bound plus the fixed fallback.
    expect((m.match(/try #date\(Date\.Year\(Date\.From\(List\.Min/g) ?? []).length).toBe(2);
    expect((m.match(/try #date\(Date\.Year\(Date\.From\(List\.Max/g) ?? []).length).toBe(2);
    expect(m).toContain("otherwise #date(2010, 1, 1)");
    expect(m).toContain("otherwise #date(2035, 12, 31)");
  });

  it("ignores empty candidate names and uses the fixed window when none remain (Task #235)", () => {
    const m = buildDateTableRawTable({ table: "Sales", columns: [""] })
      .partitions[0].source.expression;
    expect(m).not.toContain("Table.Column");
    expect(m).toContain("#date(2010, 1, 1)");
    expect(m).toContain("#date(2035, 12, 31)");
  });

  it("escapes embedded quotes in fact table / column identifiers", () => {
    const m = buildDateTableRawTable({ table: 'Wei"rd', columns: ['Or"der'] })
      .partitions[0].source.expression;
    expect(m).toContain('#"Wei""rd"');
    expect(m).toContain('"Or""der"');
  });

  it("emits a named Calendar hierarchy: Year → Quarter → Month (Task #199)", () => {
    const t = buildDateTableRawTable();
    expect(t.hierarchies).toBeDefined();
    expect(t.hierarchies).toHaveLength(1);
    const cal = t.hierarchies![0];
    expect(cal.name).toBe(TIME_INTEL_CALENDAR_HIERARCHY);
    expect(cal.levels.map((l) => l.name)).toEqual(["Year", "Quarter", "Month"]);
    // Ordinals are the 0-based drill order (top level = 0).
    expect(cal.levels.map((l) => l.ordinal)).toEqual([0, 1, 2]);
    // Every level must reference a real column that exists on the table.
    const columnNames = new Set(t.columns.map((c) => c.name));
    for (const level of cal.levels) {
      expect(columnNames.has(level.column), `level column ${level.column}`).toBe(true);
    }
  });
});

// Task #245 — the emitter's date-table gate and the worker's report-side
// advisory must test for the IDENTICAL `DateTable[Date]` token, and the
// advisory must name the exact fact table/column + fixed window an operator
// has to verify after refresh.
describe('Task #245 — Date-table refresh-fallback advisory helpers', () => {
  describe('TIME_INTEL_DATE_REFERENCE_TOKEN', () => {
    it('is the bare-identifier DateTable[Date] token (no quotes)', () => {
      expect(TIME_INTEL_DATE_REFERENCE_TOKEN).toBe(
        `${TIME_INTEL_DATE_TABLE}[${TIME_INTEL_DATE_COLUMN}]`,
      );
      expect(TIME_INTEL_DATE_REFERENCE_TOKEN).toBe('DateTable[Date]');
    });
  });

  describe('dateTableReferenced', () => {
    it('is true when any measure references the marked Date table', () => {
      expect(
        dateTableReferenced([
          'SUM ( Sales[Amount] )',
          'CALCULATE ( [Total], DATESYTD ( DateTable[Date] ) )',
        ]),
      ).toBe(true);
    });

    it('is false when no measure references it', () => {
      expect(dateTableReferenced(['SUM ( Sales[Amount] )'])).toBe(false);
      expect(dateTableReferenced([])).toBe(false);
    });

    it('does not match a quoted table reference (parity guard)', () => {
      // A quoted `'DateTable'[Date]` is NOT the emitted form; matching it
      // would drift the report advisory away from the emitter gate.
      expect(dateTableReferenced(["CALCULATE ( [x], 'DateTable'[Date] )"])).toBe(false);
    });
  });

  describe('buildDateRangeFallbackWarning', () => {
    it('names the fact table, date column, and the fixed fallback window', () => {
      const w = buildDateRangeFallbackWarning('Sales', 'OrderDate');
      expect(w).toContain("'Sales'[OrderDate]");
      expect(w).toContain(String(DATE_TABLE_START_YEAR));
      expect(w).toContain(String(DATE_TABLE_END_YEAR));
      expect(w).toMatch(/verify/i);
    });
  });
});
