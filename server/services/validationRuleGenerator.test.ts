import { describe, it, expect } from "vitest";
import { generateValidationRules, extractFactTables } from "./validationRuleGenerator";
import type { DataMapping, Expression, ModelAnalysis } from "@shared/schema";

function mapping(over: Partial<DataMapping>): DataMapping {
  return {
    id: "m" + Math.random(),
    jobId: "j1",
    sourceField: "f",
    sourceType: "TEXT",
    targetField: "f",
    targetType: "Text",
    transformation: null,
    warning: null,
    ...over,
  };
}

function expression(over: Partial<Expression>): Expression {
  return {
    id: "e" + Math.random(),
    jobId: "j1",
    name: "MyMeasure",
    qlikExpression: "Sum(Sales)",
    daxExpression: "SUM(Sales[Amount])",
    expressionType: "aggregation",
    translationStatus: "completed",
    complexity: null,
    notes: null,
    usageCount: 0,
    isReusable: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
}

describe("generateValidationRules", () => {
  const baseJob = { id: "j1", originalFileName: "Sales.qvd", tableName: "Sales" };

  it("emits exactly one row_count rule per job", () => {
    const rules = generateValidationRules({ job: baseJob, mappings: [], expressions: [] });
    const rowCounts = rules.filter((r) => r.validationType === "row_count");
    expect(rowCounts).toHaveLength(1);
    expect(rowCounts[0].name).toBe("auto:row_count:Sales");
    expect(rowCounts[0].source).toBe("auto");
    expect(rowCounts[0].priority).toBe(1);
  });

  it("emits an aggregation rule per measure-like expression with inferred function", () => {
    const rules = generateValidationRules({
      job: baseJob,
      mappings: [],
      expressions: [
        expression({ name: "TotalSales", qlikExpression: "Sum(Sales)" }),
        expression({ name: "AvgPrice", qlikExpression: "Avg(Price)", expressionType: "calculated_field" }),
        expression({ name: "MaxQty", qlikExpression: "Max(Qty)", expressionType: "master_item" }),
        // Should be ignored: not a measure type.
        expression({ name: "Skip", qlikExpression: "Sum(X)", expressionType: "script" }),
      ],
    });
    const aggs = rules.filter((r) => r.validationType === "aggregation");
    expect(aggs.map((r) => r.fieldName).sort()).toEqual(["AvgPrice", "MaxQty", "TotalSales"]);
    expect(aggs.find((r) => r.fieldName === "AvgPrice")?.aggregationFunction).toBe("AVG");
    expect(aggs.find((r) => r.fieldName === "MaxQty")?.aggregationFunction).toBe("MAX");
    expect(aggs.find((r) => r.fieldName === "TotalSales")?.aggregationFunction).toBe("SUM");
  });

  it("emits distinct_count for text mappings and aggregation+null_check for numeric mappings", () => {
    const rules = generateValidationRules({
      job: baseJob,
      mappings: [
        mapping({ targetField: "Region", targetType: "Text" }),
        mapping({ targetField: "Amount", targetType: "Decimal" }),
      ],
      expressions: [],
    });
    const distinct = rules.filter((r) => r.validationType === "distinct_count");
    const aggs = rules.filter((r) => r.validationType === "aggregation");
    const nulls = rules.filter((r) => r.validationType === "null_check");
    expect(distinct.map((r) => r.fieldName)).toEqual(["Region"]);
    expect(aggs.map((r) => r.fieldName)).toEqual(["Amount"]);
    expect(nulls.map((r) => r.fieldName)).toEqual(["Amount"]);
    expect(nulls[0].expectedValue).toBe("0");
  });

  it("dedups by target field and by expression name; tags every rule with source='auto'", () => {
    const rules = generateValidationRules({
      job: baseJob,
      mappings: [
        mapping({ targetField: "Region", targetType: "Text" }),
        mapping({ targetField: "Region", targetType: "Text" }), // duplicate
      ],
      expressions: [
        expression({ name: "M", qlikExpression: "Sum(A)" }),
        expression({ name: "M", qlikExpression: "Sum(A)" }), // duplicate
      ],
    });
    expect(rules.filter((r) => r.fieldName === "Region")).toHaveLength(1);
    expect(rules.filter((r) => r.fieldName === "M")).toHaveLength(1);
    expect(rules.every((r) => r.source === "auto")).toBe(true);
    expect(rules.every((r) => r.jobId === "j1")).toBe(true);
  });

  it("skips DateTime/Duration mappings (no auto rule for those)", () => {
    const rules = generateValidationRules({
      job: baseJob,
      mappings: [
        mapping({ targetField: "OrderDate", targetType: "DateTime" }),
        mapping({ targetField: "ShipTime", targetType: "Duration" }),
      ],
      expressions: [],
    });
    // Only the row_count rule survives.
    expect(rules).toHaveLength(1);
    expect(rules[0].validationType).toBe("row_count");
  });

  it("emits one row_count rule per fact table when factTables is supplied (multi-table model)", () => {
    const rules = generateValidationRules({
      job: baseJob,
      mappings: [],
      expressions: [],
      factTables: ["Sales", "Inventory", "Customers"],
    });
    const rowCounts = rules.filter((r) => r.validationType === "row_count");
    expect(rowCounts.map((r) => r.fieldName).sort()).toEqual([
      "Customers", "Inventory", "Sales",
    ]);
    expect(rowCounts.map((r) => r.name).sort()).toEqual([
      "auto:row_count:Customers",
      "auto:row_count:Inventory",
      "auto:row_count:Sales",
    ]);
    expect(rowCounts.every((r) => r.source === "auto")).toBe(true);
  });

  it("dedups factTables and ignores empty entries", () => {
    const rules = generateValidationRules({
      job: baseJob,
      mappings: [],
      expressions: [],
      factTables: ["Sales", "Sales", "", "Inventory"],
    });
    const rowCounts = rules.filter((r) => r.validationType === "row_count");
    expect(rowCounts.map((r) => r.fieldName).sort()).toEqual(["Inventory", "Sales"]);
  });

  it("derives fact tables from modelAnalysis.modelStructure.tables when factTables omitted", () => {
    const modelAnalysis = {
      id: "ma1", jobId: "j1",
      modelStructure: {
        tables: [
          { name: "Sales", kind: "fact" },
          { name: "DimDate", kind: "dimension" },
          { name: "Inventory", isFact: true },
          { name: "DimProduct", isFact: false },
        ],
      },
    } as unknown as ModelAnalysis;
    const rules = generateValidationRules({
      job: baseJob,
      mappings: [],
      expressions: [],
      modelAnalysis,
    });
    const rowCounts = rules.filter((r) => r.validationType === "row_count");
    expect(rowCounts.map((r) => r.fieldName).sort()).toEqual(["Inventory", "Sales"]);
  });

  it("factTables takes precedence over modelAnalysis", () => {
    const modelAnalysis = {
      id: "ma1", jobId: "j1",
      modelStructure: { tables: [{ name: "FromModel", kind: "fact" }] },
    } as unknown as ModelAnalysis;
    const rules = generateValidationRules({
      job: baseJob,
      mappings: [],
      expressions: [],
      factTables: ["FromCaller"],
      modelAnalysis,
    });
    const rowCounts = rules.filter((r) => r.validationType === "row_count");
    expect(rowCounts.map((r) => r.fieldName)).toEqual(["FromCaller"]);
  });

  it("extractFactTables defensively narrows malformed model_structure JSON", () => {
    expect(extractFactTables(null)).toEqual([]);
    expect(extractFactTables(undefined)).toEqual([]);
    expect(extractFactTables({ modelStructure: null } as unknown as ModelAnalysis)).toEqual([]);
    expect(extractFactTables({ modelStructure: "not-an-object" } as unknown as ModelAnalysis)).toEqual([]);
    expect(extractFactTables({ modelStructure: { tables: "nope" } } as unknown as ModelAnalysis)).toEqual([]);
    // Tables with no classifier hints are treated as fact-table-shaped
    // (over-emit a row_count rather than silently skip a real table).
    expect(extractFactTables({
      modelStructure: { tables: [{ name: "Mystery" }] },
    } as unknown as ModelAnalysis)).toEqual(["Mystery"]);
  });

  it("falls back to originalFileName when tableName is null and produces deterministic ordering", () => {
    const rules1 = generateValidationRules({
      job: { id: "j1", originalFileName: "X.qvd", tableName: null },
      mappings: [
        mapping({ targetField: "B", targetType: "Text" }),
        mapping({ targetField: "A", targetType: "Text" }),
      ],
      expressions: [],
    });
    const rules2 = generateValidationRules({
      job: { id: "j1", originalFileName: "X.qvd", tableName: null },
      mappings: [
        mapping({ targetField: "A", targetType: "Text" }),
        mapping({ targetField: "B", targetType: "Text" }),
      ],
      expressions: [],
    });
    // Same set, sorted by (validationType, fieldName).
    expect(rules1.map((r) => `${r.validationType}:${r.fieldName}`)).toEqual(
      rules2.map((r) => `${r.validationType}:${r.fieldName}`),
    );
    const rowCount = rules1.find((r) => r.validationType === "row_count");
    expect(rowCount?.name).toBe("auto:row_count:X_qvd");
    expect(rowCount?.fieldName).toBe("X.qvd");
  });
});
