import { describe, it, expect } from "vitest";
import {
  analyzeScript,
  computeParseCompleteness,
  convertSingleStatement,
  fidelityToStatus,
} from "./scriptConverter";

/**
 * Honesty regression (Task #268). The Script Analyzer must run on the real
 * parser + Power Query emitter and MUST NEVER stamp `conversion_status:
 * "converted"` unless the emitter reported real M (docs/honesty-policy.md).
 * The old route fabricated a hardcoded `Sql.Database("server", "database")`
 * template and unconditionally marked it "converted" — these tests lock that
 * behaviour out for good.
 */
const FABRICATED_TEMPLATE = 'Sql.Database("server", "database")';

describe("scriptConverter — honesty invariant", () => {
  it("maps ONLY real emitter fidelity to 'converted'", () => {
    expect(fidelityToStatus("real")).toBe("converted");
    expect(fidelityToStatus("placeholder")).not.toBe("converted");
    expect(fidelityToStatus("manual_review")).not.toBe("converted");
  });

  it("emits real, parameterized M for a SQL SELECT and marks it converted", () => {
    const { transformations } = analyzeScript(
      "Sales:\nSQL SELECT CustomerID, Amount FROM dbo.Sales;",
    );
    expect(transformations).toHaveLength(1);
    const t = transformations[0];
    expect(t.conversionStatus).toBe("converted");
    expect(t.confidenceScore).toBeGreaterThanOrEqual(80);
    expect(t.powerQueryM).toContain("Sql.Database");
    // Never the old fabricated placeholder template.
    expect(t.powerQueryM).not.toContain(FABRICATED_TEMPLATE);
  });

  // Task #296 — a well-formed INLINE table is now a LEGITIMATE conversion
  // (the emitter ships real Table.FromRows M with the literal's own values),
  // so "converted" is honest here. The invariant that still matters: the M
  // must be the real literal, never the fabricated SQL template.
  it("converts a well-formed INLINE table with real Table.FromRows M (never the fabricated template)", () => {
    const { transformations } = analyzeScript(
      "Colors:\nLOAD * INLINE [\nColor\nRed\nBlue\n];",
    );
    expect(transformations).toHaveLength(1);
    expect(transformations[0].conversionStatus).toBe("converted");
    expect(transformations[0].powerQueryM).toContain("Table.FromRows");
    expect(transformations[0].powerQueryM).toContain('{"Red"}');
    expect(transformations[0].powerQueryM).not.toContain(FABRICATED_TEMPLATE);
  });

  it("never fabricates 'converted' for a malformed INLINE table", () => {
    const { transformations } = analyzeScript(
      "Colors:\nLOAD * INLINE [\nColor\nRed, ExtraCell\n];",
    );
    expect(transformations).toHaveLength(1);
    expect(transformations[0].conversionStatus).not.toBe("converted");
    expect(transformations[0].powerQueryM).not.toContain(FABRICATED_TEMPLATE);
  });

  it("never fabricates 'converted' for transform-prefix loads (IntervalMatch et al.)", () => {
    const { transformations } = analyzeScript(
      "INNER JOIN IntervalMatch(EventDate)\nLOAD IntervalStart, IntervalEnd RESIDENT Intervals;",
    );
    expect(transformations).toHaveLength(1);
    expect(transformations[0].conversionStatus).not.toBe("converted");
    expect(transformations[0].powerQueryM).toContain("MANUAL REVIEW REQUIRED");
  });

  it("never fabricates 'converted' for BINARY LOAD (no Power BI equivalent)", () => {
    const { transformations } = analyzeScript("BINARY [lib://Apps/Sales.qvf];");
    expect(transformations).toHaveLength(1);
    expect(transformations[0].conversionStatus).not.toBe("converted");
  });

  it("blocks whole-script and single-statement conversion for automatic concatenation", () => {
    const script = `
      A: LOAD K FROM [lib://Files/a.csv] (txt, embedded labels);
      B: LOAD K FROM [lib://Files/b.csv] (txt, embedded labels);
    `;
    const whole = analyzeScript(script).transformations[1];
    const single = convertSingleStatement(script, { tableName: "B" });
    expect(whole.conversionStatus).not.toBe("converted");
    expect(whole.notes).toContain("implicit_concatenation_unmaterialized");
    expect(single?.conversionStatus).not.toBe("converted");
    expect(single?.notes).toContain("implicit_concatenation_unmaterialized");
  });

  it("surfaces detailed parser caveats in full and single conversion", () => {
    const script = `
      Good: SQL SELECT K FROM dbo.Good;
      Broken: BEFORE LOAD Date(Floor(CreatedAt)) FROM [lib://X/bad.csv] (txt);
    `;
    const full = analyzeScript(script);
    expect(full.parseCompleteness.caveats).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "parser_diagnostic" }),
    ]));
    expect(full.transformations[0].conversionStatus).not.toBe("converted");
    expect(full.transformations[0].confidenceScore).toBeLessThan(90);
    expect(full.transformations[0].notes).toContain("unparsed_load_bearing_statement");
    const single = convertSingleStatement(script, { tableName: "Good" });
    expect(single?.conversionStatus).not.toBe("converted");
    expect(single?.notes).toContain("unparsed_load_bearing_statement");
  });

  it("counts tables, variables and includes honestly", () => {
    const result = analyzeScript(
      [
        "SET vToday = Today();",
        "LET vYear = Year($(vToday));",
        "$(Include=lib://Scripts/common.qvs);",
        "Sales:",
        "SQL SELECT Id FROM dbo.Sales;",
      ].join("\n"),
    );
    expect(result.variableCount).toBe(2);
    expect(result.includeCount).toBe(1);
    expect(result.tableCount).toBeGreaterThanOrEqual(1);
  });

  it("convertSingleStatement re-emits identically with full parent context", () => {
    const content = "Sales:\nSQL SELECT CustomerID, Amount FROM dbo.Sales;";
    const [seed] = analyzeScript(content).transformations;
    const again = convertSingleStatement(content, {
      originalCode: seed.originalCode,
      tableName: seed.tableName,
    });
    expect(again).not.toBeNull();
    expect(again!.conversionStatus).toBe(seed.conversionStatus);
    expect(again!.powerQueryM).toBe(seed.powerQueryM);
  });

  it("returns null when the statement is absent from the parent script", () => {
    const orphan = convertSingleStatement(
      "Sales:\nLOAD 1 AS X AUTOGENERATE 1;",
      { originalCode: "nope", tableName: "Ghost" },
    );
    expect(orphan).toBeNull();
  });
});

/**
 * Task #296 — parse-completeness caveats. The analyzer must never present
 * "N statements analyzed" as "the whole script was understood" when includes,
 * dollar-expansions, or control flow are present but not simulated.
 */
describe("computeParseCompleteness", () => {
  it("returns no caveats for a plain fully-parsed script", () => {
    const pc = computeParseCompleteness(
      "Sales:\nSQL SELECT Id FROM dbo.Sales;",
    );
    expect(pc.statementsAnalyzed).toBe(1);
    expect(pc.caveats).toEqual([]);
  });

  it("flags $(Include=…) directives as not expanded", () => {
    const pc = computeParseCompleteness(
      "$(Include=lib://Scripts/common.qvs);\nSales:\nSQL SELECT Id FROM dbo.Sales;",
    );
    const caveat = pc.caveats.find((c) => c.code === "includes_not_expanded");
    expect(caveat).toBeDefined();
    expect(caveat!.count).toBe(1);
    expect(caveat!.message).toMatch(/NOT fetched/);
  });

  it("flags dollar-expansions beyond includes as unevaluated", () => {
    const pc = computeParseCompleteness(
      "SET vTable = Sales;\n$(vTable):\nLOAD Id FROM [lib://X/$(vTable).csv] (txt);",
    );
    const caveat = pc.caveats.find(
      (c) => c.code === "dollar_expansion_not_evaluated",
    );
    expect(caveat).toBeDefined();
    expect(caveat!.count).toBe(2);
  });

  it("does not double-count include directives as dollar-expansions", () => {
    const pc = computeParseCompleteness(
      "$(Include=lib://Scripts/common.qvs);\nSales:\nSQL SELECT Id FROM dbo.Sales;",
    );
    expect(
      pc.caveats.find((c) => c.code === "dollar_expansion_not_evaluated"),
    ).toBeUndefined();
  });

  it("flags control flow (IF/FOR/SUB) as not evaluated", () => {
    const pc = computeParseCompleteness(
      [
        "IF '$(vEnv)' = 'prod' THEN",
        "  Sales:",
        "  SQL SELECT Id FROM dbo.Sales;",
        "END IF",
        "FOR i = 1 to 3",
        "NEXT",
      ].join("\n"),
    );
    const caveat = pc.caveats.find(
      (c) => c.code === "control_flow_not_evaluated",
    );
    expect(caveat).toBeDefined();
    expect(caveat!.count).toBeGreaterThanOrEqual(3);
  });

  it("flags a script whose LOAD/SELECT text produced zero statements", () => {
    const pc = computeParseCompleteness(
      "// commentary mentioning LOAD strategies without a real statement",
    );
    expect(pc.statementsAnalyzed).toBe(0);
    const caveat = pc.caveats.find(
      (c) => c.code === "no_statements_recognized",
    );
    expect(caveat).toBeDefined();
  });

  it("is attached to analyzeScript results", () => {
    const result = analyzeScript(
      "$(Include=lib://Scripts/common.qvs);\nSales:\nSQL SELECT Id FROM dbo.Sales;",
    );
    expect(result.parseCompleteness.statementsAnalyzed).toBe(1);
    expect(
      result.parseCompleteness.caveats.map((c) => c.code),
    ).toContain("includes_not_expanded");
  });
});

describe("computeParseCompleteness — control-flow counting is literal-aware", () => {
  it("does NOT emit a control-flow caveat for INLINE rows named ELSE/NEXT", () => {
    const pc = computeParseCompleteness(
      [
        "Keywords:",
        "LOAD * INLINE [",
        "Word",
        "ELSE",
        "NEXT",
        "];",
      ].join("\n"),
    );
    expect(pc.statementsAnalyzed).toBe(1);
    expect(pc.caveats.map((c) => c.code)).not.toContain("control_flow_not_evaluated");
  });

  it("does NOT count control-flow keywords inside string literals", () => {
    const pc = computeParseCompleteness(
      "T:\nLOAD 'ELSE' AS Word AUTOGENERATE 1;",
    );
    expect(pc.caveats.map((c) => c.code)).not.toContain("control_flow_not_evaluated");
  });

  it("still counts real control-flow lines around an INLINE table", () => {
    const pc = computeParseCompleteness(
      [
        "IF 1=1 THEN",
        "L:",
        "LOAD * INLINE [",
        "Word",
        "ELSE",
        "];",
        "END IF",
      ].join("\n"),
    );
    const cf = pc.caveats.find((c) => c.code === "control_flow_not_evaluated");
    expect(cf?.count).toBe(2);
    expect(pc.statementsAnalyzed).toBe(1);
  });
});
