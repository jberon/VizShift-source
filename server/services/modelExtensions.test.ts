import { describe, it, expect } from "vitest";
import {
  detectIncrementalRefreshCandidates,
  detectCyclicGroups,
  detectCalendarIslands,
  analyzeModelExtensions,
} from "./modelExtensions";
import { parseLoadStatements } from "./loadStatementParser";
import type { ParsedQlikSheet } from "./qlikObjectParser";

function sheet(opts: {
  sheetId?: string;
  title?: string;
  ordinal?: number;
  dimensions: Array<{ field: string; isExpression: boolean; label?: string }>;
}): ParsedQlikSheet {
  return {
    sheetId: opts.sheetId ?? "s1",
    title: opts.title ?? "Sheet 1",
    ordinal: opts.ordinal ?? 0,
    objects: [
      {
        qlikObjectId: "obj1",
        chartType: "bar_chart",
        subtype: "column",
        title: "Visual",
        dimensions: opts.dimensions.map((d) => ({
          label: d.label ?? d.field,
          field: d.field,
          isExpression: d.isExpression,
        })),
        measures: [],
        sortOrder: [],
      },
    ],
  };
}

describe("detectIncrementalRefreshCandidates — Task #85", () => {
  it("flags a sql_server fact with a date column", () => {
    const stmts = parseLoadStatements(`
      Orders:
      SQL SELECT OrderID, CustomerID, OrderDate FROM dbo.Orders;
    `);
    const out = detectIncrementalRefreshCandidates(stmts);
    expect(out).toHaveLength(1);
    expect(out[0].tableName).toBe("Orders");
    expect(out[0].dateColumn).toBe("OrderDate");
    expect(out[0].sourceKind).toBe("sql_server");
    expect(out[0].premiumRequired).toBe(true);
    expect(out[0].recommendedWindow).toEqual({ historyYears: 5, incrementalDays: 30 });
  });

  it("skips QVD / file sources (not foldable)", () => {
    const stmts = parseLoadStatements(`
      Orders:
      LOAD OrderID, OrderDate
      FROM [lib://Data/Orders.qvd] (qvd);
    `);
    expect(detectIncrementalRefreshCandidates(stmts)).toHaveLength(0);
  });

  it("skips RDBMS tables without any date column", () => {
    const stmts = parseLoadStatements(`
      Lookup:
      SQL SELECT CodeID, CodeName FROM dbo.Lookup;
    `);
    expect(detectIncrementalRefreshCandidates(stmts)).toHaveLength(0);
  });
});

describe("detectCyclicGroups — Task #85", () => {
  it("detects Pick(Match(...)) cyclic-group surrogate with inferred labels", () => {
    const sheets = [
      sheet({
        dimensions: [
          {
            field: "Pick(Match($(vCycleDim), 'Region','Country','Store'), Region, Country, Store)",
            isExpression: true,
          },
        ],
      }),
    ];
    const out = detectCyclicGroups(sheets);
    expect(out).toHaveLength(1);
    expect(out[0].inferredChoices).toEqual(["Region", "Country", "Store"]);
  });

  it("detects bare $(vDim) variable-driven dimension with empty choice list", () => {
    const sheets = [
      sheet({ dimensions: [{ field: "$(vCycleDim)", isExpression: true }] }),
    ];
    const out = detectCyclicGroups(sheets);
    expect(out).toHaveLength(1);
    expect(out[0].inferredChoices).toEqual([]);
    expect(out[0].rationale).toMatch(/manually/);
  });

  it("does not flag non-expression dimensions", () => {
    const sheets = [
      sheet({ dimensions: [{ field: "Region", isExpression: false }] }),
    ];
    expect(detectCyclicGroups(sheets)).toHaveLength(0);
  });

  it("does not flag arbitrary Pick(...) calls (avoid false positives)", () => {
    const sheets = [
      sheet({
        dimensions: [{ field: "Pick(WeekDay(Date), 'Sun','Mon','Tue')", isExpression: true }],
      }),
    ];
    expect(detectCyclicGroups(sheets)).toHaveLength(0);
  });
});

describe("detectCalendarIslands — Task #85", () => {
  it("flags a fact with multiple date columns + lists candidate calendar table", () => {
    const stmts = parseLoadStatements(`
      Calendar:
      SQL SELECT CalDate, CalYear FROM dbo.Calendar;

      Orders:
      SQL SELECT OrderID, OrderDate, ShipDate, DueDate FROM dbo.Orders;
    `);
    const out = detectCalendarIslands(stmts);
    expect(out).toHaveLength(1);
    expect(out[0].factTable).toBe("Orders");
    expect(out[0].dateColumns).toEqual(["OrderDate", "ShipDate", "DueDate"]);
    expect(out[0].candidateCalendarTables).toEqual(["Calendar"]);
  });

  it("does not flag a calendar table itself", () => {
    const stmts = parseLoadStatements(`
      Calendar:
      SQL SELECT CalDate, WeekStartDate FROM dbo.Calendar;
    `);
    expect(detectCalendarIslands(stmts)).toHaveLength(0);
  });

  it("does not flag a fact with only one date column", () => {
    const stmts = parseLoadStatements(`
      Orders:
      SQL SELECT OrderID, OrderDate FROM dbo.Orders;
    `);
    expect(detectCalendarIslands(stmts)).toHaveLength(0);
  });
});

describe("analyzeModelExtensions — Task #85 top-level", () => {
  it("returns counts mirroring per-detector arrays", () => {
    const stmts = parseLoadStatements(`
      Calendar:
      SQL SELECT CalDate FROM dbo.Calendar;

      Orders:
      SQL SELECT OrderID, OrderDate, ShipDate FROM dbo.Orders;
    `);
    const sheets = [
      sheet({
        dimensions: [
          {
            field: "Pick(Match($(vCycleDim), 'A','B'), FieldA, FieldB)",
            isExpression: true,
          },
        ],
      }),
    ];
    const summary = analyzeModelExtensions(stmts, sheets);
    expect(summary.counts).toEqual({
      incrementalRefresh: 2,
      cyclicGroups: 1,
      calendarIslands: 1,
    });
  });
});
