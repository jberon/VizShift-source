import { describe, it, expect } from "vitest";
import { summarizeIr, type IrPbix } from "./ir";

const baseIr = (): IrPbix => ({
  name: "Test",
  compatibilityLevel: 1550,
  model: {
    culture: "en-US",
    tables: [
      {
        name: "Sales",
        columns: [
          { name: "Id", dataType: "int64", sourceColumn: "Id" },
          { name: "Amount", dataType: "decimal", sourceColumn: "Amount" },
        ],
        partitions: [{ name: "P", mode: "import", mExpression: "let x=1 in x" }],
        measures: [{ name: "Total", expression: "SUM(Sales[Amount])" }],
      },
    ],
    relationships: [
      { name: "r1", fromTable: "Sales", fromColumn: "Id", toTable: "Dim", toColumn: "Id" },
    ],
    expressions: [{ name: "P_Server", expression: ['"localhost" meta [IsParameterQuery=true]'] }],
  },
  report: {
    pages: [
      { name: "P1", visualContainers: [{}, {}, {}] },
      { name: "P2", visualContainers: [{}] },
    ],
  },
});

describe("summarizeIr", () => {
  it("counts every dimension correctly", () => {
    const s = summarizeIr(baseIr());
    expect(s).toEqual({
      tableCount: 1,
      columnCount: 2,
      sortBindings: [],
      measureCount: 1,
      partitionCount: 1,
      relationshipCount: 1,
      parameterCount: 1,
      pageCount: 2,
      visualCount: 4,
      hasTheme: false,
      hierarchyCount: 0,
      hierarchyLevelCount: 0,
    });
  });

  it("captures sortByColumn bindings as normalized table[column]→[target] entries (Task #551/#212)", () => {
    const ir = baseIr();
    ir.model.tables[0].columns[0].sortByColumn = "Amount";
    expect(summarizeIr(ir).sortBindings).toEqual(["Sales[Id]→[Amount]"]);
  });

  it("flags theme presence", () => {
    const ir = baseIr();
    ir.theme = { name: "ExampleHealth", json: {} };
    expect(summarizeIr(ir).hasTheme).toBe(true);
  });

  it("derives page/visual counts from prebuiltLayout.sections when escape hatch is used", () => {
    const ir = baseIr();
    ir.report = {
      pages: [],
      prebuiltLayout: {
        id: 0,
        sections: [
          { name: "S1", visualContainers: [{}, {}, {}, {}, {}] },
          { name: "S2", visualContainers: [{}, {}] },
          { name: "S3", visualContainers: [] },
        ],
      },
    };
    const s = summarizeIr(ir);
    expect(s.pageCount).toBe(3);
    expect(s.visualCount).toBe(7);
  });

  it("zero-counts empty dimensions safely", () => {
    const ir: IrPbix = {
      name: "Empty",
      compatibilityLevel: 1500,
      model: {
        culture: "en-US",
        tables: [
          {
            name: "T",
            columns: [{ name: "A", dataType: "string" }],
            partitions: [{ name: "P", mode: "import", mExpression: "let a=1 in a" }],
          },
        ],
      },
      report: { pages: [] },
    };
    const s = summarizeIr(ir);
    expect(s.measureCount).toBe(0);
    expect(s.relationshipCount).toBe(0);
    expect(s.parameterCount).toBe(0);
    expect(s.visualCount).toBe(0);
  });
});
