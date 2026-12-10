import { describe, it, expect } from "vitest";
import {
  createParameterRegistry,
  registerRangeStartEnd,
  renderParameterExpressions,
  wrapPartitionForIncrementalRefresh,
  type EmittedM,
} from "../powerQueryEmitter";

const baseM: EmittedM = {
  m: [
    "let",
    `    Source = Sql.Database(P_Sales_Server, P_Sales_Database)`,
    `    , Nav = Source{[Schema="dbo", Item="Sales"]}[Data]`,
    "in",
    "    Nav",
  ].join("\n"),
  fidelity: "real",
  parametersUsed: ["P_Sales_Server", "P_Sales_Database"],
};

describe("Task #132 — incremental refresh wrap", () => {
  it("registers RangeStart/RangeEnd as datetime parameters (idempotent)", () => {
    const reg = createParameterRegistry();
    const a = registerRangeStartEnd(reg);
    const b = registerRangeStartEnd(reg);
    expect(a).toEqual(b);
    const names = reg.list().map((p) => p.name);
    expect(names.filter((n) => n === "RangeStart")).toHaveLength(1);
    expect(names.filter((n) => n === "RangeEnd")).toHaveLength(1);
    const range = reg.list().find((p) => p.name === "RangeStart");
    expect(range?.kind).toBe("datetime");
    expect(range?.defaultValue).toMatch(/^#datetime\(\d+, \d+, \d+, 0, 0, 0\)$/);
  });

  it("renders DateTime parameters with #datetime literal + Type=\"DateTime\"", () => {
    const reg = createParameterRegistry();
    registerRangeStartEnd(reg);
    const exprs = renderParameterExpressions(reg);
    const rs = exprs.find((e) => e.name === "RangeStart");
    expect(rs).toBeDefined();
    expect(rs!.expression[0]).toMatch(/^#datetime\(.*\) meta \[IsParameterQuery=true, Type="DateTime", IsParameterQueryRequired=true\]$/);
  });

  it("splices Table.SelectRows step before `in`, preserves prior steps", () => {
    const reg = createParameterRegistry();
    const wrapped = wrapPartitionForIncrementalRefresh(baseM, "OrderDate", reg);
    expect(wrapped.m).toContain('Table.SelectRows(Nav, each [#"OrderDate"] >= RangeStart and [#"OrderDate"] < RangeEnd)');
    expect(wrapped.m).toContain("RangeFiltered =");
    // Last step should be RangeFiltered after `in`
    const lines = wrapped.m.split("\n");
    const inIdx = lines.findIndex((l) => /^in\s*$/.test(l.trim()));
    expect(inIdx).toBeGreaterThan(0);
    expect(lines[inIdx + 1]?.trim()).toBe("RangeFiltered");
    // Original steps remain
    expect(wrapped.m).toContain('Source = Sql.Database(P_Sales_Server, P_Sales_Database)');
    expect(wrapped.m).toContain('Nav = Source{[Schema="dbo", Item="Sales"]}[Data]');
    // RangeStart/RangeEnd registered
    expect(wrapped.parametersUsed).toEqual(
      expect.arrayContaining(["P_Sales_Server", "P_Sales_Database", "RangeStart", "RangeEnd"]),
    );
  });

  it("escapes embedded quotes in date column name", () => {
    const reg = createParameterRegistry();
    const wrapped = wrapPartitionForIncrementalRefresh(baseM, 'Order"Date', reg);
    expect(wrapped.m).toContain('[#"Order""Date"] >= RangeStart');
  });

  it("returns base unchanged when M has no `in` line (defensive)", () => {
    const reg = createParameterRegistry();
    const broken: EmittedM = { m: "let x = 1", fidelity: "real", parametersUsed: [] };
    const result = wrapPartitionForIncrementalRefresh(broken, "OrderDate", reg);
    expect(result).toBe(broken);
  });
});
