import { describe, it, expect } from "vitest";
// Sprint #12: import from the pure-helpers module to avoid pulling in
// asyncHandler → server/index.ts → entire server bootstrap chain inside
// the vitest sandbox. See translationReport-pure.ts header for the rule.
import { buildTranslationReport, reportToCsv } from "./translationReport-pure";

const baseJob = {
  id: "job-1",
  name: "Q1 Sales",
  conversionReport: {
    summary: {
      totalFields: 1,
      convertedFields: 1,
      warningsCount: 0,
      errorsCount: 0,
      recordsProcessed: 0,
    },
    expressionConversions: [
      {
        original: "Sum(Sales)",
        converted: "SUM([Sales])",
        type: "expression" as const,
        status: "success" as const,
      },
      {
        original: "Sum({<Country=P({1<Year={2023}>}Country)>} Sales)",
        converted: "(needs rewrite)",
        type: "set_analysis" as const,
        status: "manual_review" as const,
        notes: "Original P() construct",
      },
      {
        original: "Sum({$1<Year={2024}>} Sales)",
        converted: "(alternate state)",
        type: "set_analysis" as const,
        status: "manual_review" as const,
      },
      {
        original: 'Sum({<Country={"US*"}>} Sales)',
        converted: "(wildcard search)",
        type: "set_analysis" as const,
        status: "warning" as const,
      },
    ],
  },
};

describe("buildTranslationReport", () => {
  it("emits one row per stored expression with re-computed confidence", () => {
    const r = buildTranslationReport(baseJob);
    expect(r.rows).toHaveLength(4);
    expect(r.jobId).toBe("job-1");
    expect(r.jobName).toBe("Q1 Sales");
    expect(r.totals.expressions).toBe(4);
  });

  it("classifies a clean Sum(Sales) as high confidence with no warnings", () => {
    const r = buildTranslationReport(baseJob);
    const row = r.rows[0];
    expect(row.confidence).toBe("high");
    expect(row.warnings).toEqual([]);
    expect(row.translated).toContain("SUM");
  });

  it("flags Set Analysis P() as needing manual rewrite", () => {
    const r = buildTranslationReport(baseJob);
    const row = r.rows[1];
    expect(row.warnings.some((w) => /P\(\)\/E\(\)/.test(w))).toBe(true);
  });

  it("flags alternate-state references", () => {
    const r = buildTranslationReport(baseJob);
    const row = r.rows[2];
    expect(row.warnings.some((w) => /alternate-state/i.test(w))).toBe(true);
  });

  it("flags wildcard search expressions", () => {
    const r = buildTranslationReport(baseJob);
    const row = r.rows[3];
    expect(row.warnings.some((w) => /[Ww]ildcard/.test(w))).toBe(true);
  });

  it("aggregates totals across confidence buckets", () => {
    const r = buildTranslationReport(baseJob);
    expect(r.totals.high + r.totals.medium + r.totals.low).toBe(r.totals.expressions);
    expect(r.totals.withWarnings).toBeGreaterThan(0);
  });

  it("handles a job with no conversionReport (returns empty rows, not 500)", () => {
    const r = buildTranslationReport({ id: "x", name: "y", conversionReport: null });
    expect(r.rows).toEqual([]);
    expect(r.totals.expressions).toBe(0);
    expect(r.totals.mustRewrite).toBe(0);
    expect(r.mustRewriteRows).toEqual([]);
  });

  // Task #125: advanced Set Analysis (P()/E(), alternate-state, set
  // algebra, wildcard) is surfaced separately so the
  // bulk-approve-"Should review" flow cannot accidentally clear it.
  describe("mustRewrite section (Task #125)", () => {
    it("populates mustRewriteRows for P() / alternate-state / wildcard expressions", () => {
      const r = buildTranslationReport(baseJob);
      // baseJob has 3 advanced shapes (P(), $1<...>, wildcard) at indices 1,2,3
      expect(r.totals.mustRewrite).toBeGreaterThanOrEqual(3);
      expect(r.mustRewriteRows.length).toBe(r.totals.mustRewrite);
      for (const row of r.mustRewriteRows) {
        expect(row.translated).toMatch(/ERROR\("MANUAL_REWRITE_REQUIRED /);
        expect(row.mustRewrite).toBe(true);
        expect(row.mustRewriteReasons.length).toBeGreaterThan(0);
        expect(row.confidence).toBe("low");
      }
    });

    it("clean Sum(Sales) is NOT flagged mustRewrite", () => {
      const r = buildTranslationReport(baseJob);
      expect(r.rows[0].mustRewrite).toBe(false);
      expect(r.rows[0].mustRewriteReasons).toEqual([]);
    });

    it("CSV exposes must_rewrite + must_rewrite_reasons columns", () => {
      const r = buildTranslationReport(baseJob);
      const csv = reportToCsv(r);
      const header = csv.split("\r\n")[0];
      expect(header).toContain("must_rewrite");
      expect(header).toContain("must_rewrite_reasons");
      expect(csv).toMatch(/,true,/);
    });
  });
});

describe("reportToCsv", () => {
  it("emits a header row + one data row per expression with CRLF line endings", () => {
    const r = buildTranslationReport(baseJob);
    const csv = reportToCsv(r);
    const lines = csv.split("\r\n").filter((l) => l.length > 0);
    expect(lines.length).toBe(5); // 1 header + 4 data
    expect(lines[0]).toContain("original");
    expect(lines[0]).toContain("warnings");
  });

  it("RFC-4180 quotes any field containing comma, quote, or newline", () => {
    const r = buildTranslationReport({
      id: "j",
      name: "n",
      conversionReport: {
        summary: { totalFields: 0, convertedFields: 0, warningsCount: 0, errorsCount: 0, recordsProcessed: 0 },
        expressionConversions: [
          {
            original: 'Sum({<Country={"A,B"}>} Sales)',
            converted: 'CALCULATE(SUM([Sales]), [Country] = "A,B")',
            type: "set_analysis" as const,
            status: "success" as const,
            notes: 'has "quotes" in it',
          },
        ],
      },
    });
    const csv = reportToCsv(r);
    // The notes field carries embedded quotes — must be doubled.
    expect(csv).toContain('"has ""quotes"" in it"');
    // The original carries an embedded comma — must be wrapped in quotes.
    expect(csv).toMatch(/"Sum\(\{<Country=\{""A,B""\}>\} Sales\)"/);
  });
});
