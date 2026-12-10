import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { writePbixFromIrLegacy } from "./legacyWriter";
import { PbixWriterError } from "./types";
import { validatePbixBuffer } from "../../pbixValidator";
import { validatePbixRoundTrip } from "../roundTrip";
import type { IrPbix } from "../ir";

const ir: IrPbix = {
  name: "RT",
  compatibilityLevel: 1550,
  model: {
    culture: "en-US",
    tables: [
      {
        name: "Sales",
        columns: [
          { name: "Id", dataType: "int64", sourceColumn: "Id" },
          { name: "Amount", dataType: "decimal", sourceColumn: "Amount" },
          { name: "Bonus", dataType: "decimal", isCalculated: true, expression: "[Amount] * 0.1" },
        ],
        partitions: [
          {
            name: "Partition",
            mode: "import",
            mExpression: 'let Source = Sql.Database("srv","db") in Source',
          },
        ],
        measures: [
          { name: "Total", expression: "SUM(Sales[Amount])", formatString: "#,0" },
          {
            name: "Avg",
            expression: "AVERAGE(Sales[Amount])",
            description: "average ticket",
            displayFolder: "KPIs",
          },
        ],
      },
      {
        name: "Dim",
        columns: [{ name: "Id", dataType: "int64", sourceColumn: "Id" }],
        partitions: [
          { name: "Partition", mode: "import", mExpression: ["let", "  Source = #table({},{})", "in", "  Source"] },
        ],
      },
    ],
    relationships: [
      { name: "Sales->Dim", fromTable: "Sales", fromColumn: "Id", toTable: "Dim", toColumn: "Id" },
    ],
    expressions: [
      { name: "P_Server", expression: ['"srv" meta [IsParameterQuery=true]'] },
    ],
  },
  report: {
    pages: [
      { name: "ReportSection1", displayName: "Page 1", visualContainers: [{ x: 0 }, { x: 1 }] },
    ],
  },
  theme: { name: "ExampleHealth", json: { name: "ExampleHealth", dataColors: ["#0066B3"] } },
};

describe("legacyWriter Report/Layout equivalence (Task #131)", () => {
  // Regression: an IR built via `layoutJsonToIrPages` (post-#131 hot
  // path) MUST emit a `Report/Layout` that is *parsed-equivalent* to
  // the prior `prebuiltLayout` verbatim path. Power BI parses the
  // JSON so JSON key order is not a correctness contract — but
  // dropped/added fields (e.g. an unwanted `layoutOptimization: 0`
  // injection) WOULD be a regression. This deep-equal guards that.
  it("pages[] path parses identically to the prebuiltLayout path", async () => {
    const { layoutJsonToIrPages } = await import("../../reportLayoutEmitter");
    const sourceLayout = {
      id: 0,
      resourcePackages: [{ pkg: "x" }],
      config: '{"version":"5.51"}',
      sections: [
        {
          name: "ReportSection",
          displayName: "Page 1",
          ordinal: 0,
          width: 1280,
          height: 720,
          displayOption: 1,
          filters: "[]",
          visualContainers: [{ x: 1 }],
          config: '{"relationships":[]}',
        },
      ],
    };
    const baseIr: IrPbix = {
      name: "S",
      compatibilityLevel: 1550,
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
    const triple = layoutJsonToIrPages(sourceLayout);
    const irPages: IrPbix = {
      ...baseIr,
      report: { pages: triple.pages, config: triple.config, layoutExtras: triple.layoutExtras },
    };
    const irPrebuilt: IrPbix = {
      ...baseIr,
      report: { pages: [], prebuiltLayout: sourceLayout as Record<string, unknown> },
    };
    const [pagesBuf, prebuiltBuf] = await Promise.all([
      writePbixFromIrLegacy(irPages),
      writePbixFromIrLegacy(irPrebuilt),
    ]);
    const [pagesZip, prebuiltZip] = await Promise.all([
      JSZip.loadAsync(pagesBuf),
      JSZip.loadAsync(prebuiltBuf),
    ]);
    const pagesLayout = JSON.parse(await pagesZip.file("Report/Layout")!.async("string"));
    const prebuiltLayout = JSON.parse(await prebuiltZip.file("Report/Layout")!.async("string"));
    expect(pagesLayout).toEqual(prebuiltLayout);
  });
});

describe("legacyWriter (IR → PBIX)", () => {
  it("emits a structurally valid PBIX that the structural validator accepts", async () => {
    const buf = await writePbixFromIrLegacy(ir);
    const v = await validatePbixBuffer(buf);
    expect(v.ok, JSON.stringify(v.issues, null, 2)).toBe(true);
  });

  it("round-trips through the count-summary validator", async () => {
    const buf = await writePbixFromIrLegacy(ir);
    const rt = await validatePbixRoundTrip(buf, ir);
    expect(rt.ok, JSON.stringify(rt.issues, null, 2)).toBe(true);
    expect(rt.actual.tableCount).toBe(2);
    expect(rt.actual.measureCount).toBe(2);
    expect(rt.actual.parameterCount).toBe(1);
    expect(rt.actual.relationshipCount).toBe(1);
    expect(rt.actual.hasTheme).toBe(true);
    expect(rt.actual.visualCount).toBe(2);
  });

  it("serializes TOM user hierarchies onto the table (Task #199)", async () => {
    const irWithHierarchy: IrPbix = {
      ...ir,
      model: {
        ...ir.model,
        tables: [
          {
            name: "DateTable",
            dataCategory: "Time",
            columns: [
              { name: "Date", dataType: "dateTime", sourceColumn: "Date" },
              { name: "Year", dataType: "int64", isCalculated: true, expression: "YEAR([Date])" },
              { name: "Quarter", dataType: "int64", isCalculated: true, expression: "QUARTER([Date])" },
              { name: "Month", dataType: "int64", isCalculated: true, expression: "MONTH([Date])" },
            ],
            partitions: [{ name: "Partition", mode: "import", mExpression: "let Source = #table({},{}) in Source" }],
            hierarchies: [
              {
                name: "Calendar",
                levels: [
                  { name: "Year", column: "Year", ordinal: 0 },
                  { name: "Quarter", column: "Quarter", ordinal: 1 },
                  { name: "Month", column: "Month", ordinal: 2 },
                ],
              },
            ],
          },
        ],
        relationships: [],
        expressions: [],
      },
    };
    const buf = await writePbixFromIrLegacy(irWithHierarchy);
    const zip = await JSZip.loadAsync(buf);
    const dms = JSON.parse(await zip.file("DataModelSchema")!.async("string"));
    const table = dms.model.tables.find((t: { name: string }) => t.name === "DateTable");
    expect(table.hierarchies).toHaveLength(1);
    expect(table.hierarchies[0].name).toBe("Calendar");
    expect(table.hierarchies[0].levels.map((l: { name: string }) => l.name)).toEqual([
      "Year",
      "Quarter",
      "Month",
    ]);
    expect(table.hierarchies[0].levels.map((l: { ordinal: number }) => l.ordinal)).toEqual([0, 1, 2]);
    // Round-trip count-summary still passes (hierarchies don't change counts).
    const rt = await validatePbixRoundTrip(buf, irWithHierarchy);
    expect(rt.ok, JSON.stringify(rt.issues, null, 2)).toBe(true);
  });

  it("detects a silently-dropped hierarchy as round-trip drift (Task #208)", async () => {
    const irWithHierarchy: IrPbix = {
      ...ir,
      model: {
        ...ir.model,
        tables: [
          {
            name: "DateTable",
            dataCategory: "Time",
            columns: [
              { name: "Date", dataType: "dateTime", sourceColumn: "Date" },
              { name: "Year", dataType: "int64", isCalculated: true, expression: "YEAR([Date])" },
              { name: "Quarter", dataType: "int64", isCalculated: true, expression: "QUARTER([Date])" },
              { name: "Month", dataType: "int64", isCalculated: true, expression: "MONTH([Date])" },
            ],
            partitions: [{ name: "Partition", mode: "import", mExpression: "let Source = #table({},{}) in Source" }],
            hierarchies: [
              {
                name: "Calendar",
                levels: [
                  { name: "Year", column: "Year", ordinal: 0 },
                  { name: "Quarter", column: "Quarter", ordinal: 1 },
                  { name: "Month", column: "Month", ordinal: 2 },
                ],
              },
            ],
          },
        ],
        relationships: [],
        expressions: [],
      },
    };
    // Simulate a writer that silently drops the Calendar hierarchy: build
    // the PBIX from a stripped IR, then validate against the IR that DID
    // expect the hierarchy. The round-trip must flag the loss.
    const strippedIr: IrPbix = {
      ...irWithHierarchy,
      model: {
        ...irWithHierarchy.model,
        tables: irWithHierarchy.model.tables.map((t) => ({ ...t, hierarchies: undefined })),
      },
    };
    const buf = await writePbixFromIrLegacy(strippedIr);
    const rt = await validatePbixRoundTrip(buf, irWithHierarchy);
    expect(rt.ok).toBe(false);
    const codes = rt.issues.map((i) => i.code);
    expect(codes).toContain("RT_HIERARCHY_COUNT");
    expect(codes).toContain("RT_HIERARCHY_LEVEL_COUNT");
    const hierIssue = rt.issues.find((i) => i.code === "RT_HIERARCHY_COUNT")!;
    expect(hierIssue.expected).toBe(1);
    expect(hierIssue.actual).toBe(0);
    const levelIssue = rt.issues.find((i) => i.code === "RT_HIERARCHY_LEVEL_COUNT")!;
    expect(levelIssue.expected).toBe(3);
    expect(levelIssue.actual).toBe(0);
  });

  it("round-trips sortByColumn bindings and detects a silent drop as drift (Task #551/#212)", async () => {
    // Sort-by-column is behavior-critical (month names sort alphabetically
    // without it) and used to be invisible to the round-trip validator: a
    // writer that dropped it still validated "clean".
    const irWithSortBy: IrPbix = {
      ...ir,
      model: {
        ...ir.model,
        tables: [
          {
            name: "DateTable",
            columns: [
              { name: "MonthName", dataType: "string", sourceColumn: "MonthName", sortByColumn: "MonthNo" },
              { name: "MonthNo", dataType: "int64", sourceColumn: "MonthNo" },
            ],
            partitions: [{ name: "Partition", mode: "import", mExpression: "let Source = #table({},{}) in Source" }],
          },
        ],
        relationships: [],
        expressions: [],
      },
    };
    // Faithful writer: the binding survives and the round trip is clean.
    const buf = await writePbixFromIrLegacy(irWithSortBy);
    const rt = await validatePbixRoundTrip(buf, irWithSortBy);
    expect(rt.ok, JSON.stringify(rt.issues, null, 2)).toBe(true);
    expect(rt.actual.sortBindings).toEqual(["DateTable[MonthName]→[MonthNo]"]);

    // Simulate a writer that silently drops the binding: build the PBIX from
    // a stripped IR, then validate against the IR that DID expect it.
    const strippedIr: IrPbix = {
      ...irWithSortBy,
      model: {
        ...irWithSortBy.model,
        tables: irWithSortBy.model.tables.map((t) => ({
          ...t,
          columns: t.columns.map((c) => ({ ...c, sortByColumn: undefined })),
        })),
      },
    };
    const droppedBuf = await writePbixFromIrLegacy(strippedIr);
    const droppedRt = await validatePbixRoundTrip(droppedBuf, irWithSortBy);
    expect(droppedRt.ok).toBe(false);
    const sortIssue = droppedRt.issues.find((i) => i.code === "RT_SORTBY_BINDINGS")!;
    expect(sortIssue.expected).toBe(1);
    expect(sortIssue.actual).toBe(0);
    expect(sortIssue.message).toContain("missing DateTable[MonthName]→[MonthNo]");
  });

  it("detects a RE-TARGETED sortByColumn binding even though the count is unchanged (Task #551 review)", async () => {
    // Count-blindness guard: `MonthName.sortByColumn` flips from `MonthNo`
    // to `Quarter` — one binding before, one binding after, yet month names
    // now sort by the wrong column in every visual.
    const mkIr = (target: string): IrPbix => ({
      ...ir,
      model: {
        ...ir.model,
        tables: [
          {
            name: "DateTable",
            columns: [
              { name: "MonthName", dataType: "string", sourceColumn: "MonthName", sortByColumn: target },
              { name: "MonthNo", dataType: "int64", sourceColumn: "MonthNo" },
              { name: "Quarter", dataType: "int64", sourceColumn: "Quarter" },
            ],
            partitions: [{ name: "Partition", mode: "import", mExpression: "let Source = #table({},{}) in Source" }],
          },
        ],
        relationships: [],
        expressions: [],
      },
    });
    const expectedIr = mkIr("MonthNo");
    const retargetedBuf = await writePbixFromIrLegacy(mkIr("Quarter"));
    const rt = await validatePbixRoundTrip(retargetedBuf, expectedIr);
    expect(rt.ok).toBe(false);
    const issue = rt.issues.find((i) => i.code === "RT_SORTBY_BINDINGS")!;
    expect(issue.expected).toBe(1);
    expect(issue.actual).toBe(1); // counts equal — content comparison caught it
    expect(issue.message).toContain("missing DateTable[MonthName]→[MonthNo]");
    expect(issue.message).toContain("unexpected DateTable[MonthName]→[Quarter]");
  });

  it("detects a sortByColumn binding MOVED to a different column while the total stays constant (Task #551 review)", async () => {
    const mkIr = (bindings: Record<string, string | undefined>): IrPbix => ({
      ...ir,
      model: {
        ...ir.model,
        tables: [
          {
            name: "DateTable",
            columns: [
              { name: "MonthName", dataType: "string", sourceColumn: "MonthName", sortByColumn: bindings.MonthName },
              { name: "MonthNo", dataType: "int64", sourceColumn: "MonthNo" },
              { name: "WeekdayName", dataType: "string", sourceColumn: "WeekdayName", sortByColumn: bindings.WeekdayName },
              { name: "WeekdayNo", dataType: "int64", sourceColumn: "WeekdayNo" },
            ],
            partitions: [{ name: "Partition", mode: "import", mExpression: "let Source = #table({},{}) in Source" }],
          },
        ],
        relationships: [],
        expressions: [],
      },
    });
    const expectedIr = mkIr({ MonthName: "MonthNo", WeekdayName: undefined });
    const movedBuf = await writePbixFromIrLegacy(mkIr({ MonthName: undefined, WeekdayName: "WeekdayNo" }));
    const rt = await validatePbixRoundTrip(movedBuf, expectedIr);
    expect(rt.ok).toBe(false);
    const issue = rt.issues.find((i) => i.code === "RT_SORTBY_BINDINGS")!;
    expect(issue.expected).toBe(1);
    expect(issue.actual).toBe(1); // moved, not dropped — count alone would pass
    expect(issue.message).toContain("missing DateTable[MonthName]→[MonthNo]");
    expect(issue.message).toContain("unexpected DateTable[WeekdayName]→[WeekdayNo]");
  });

  it("omits the hierarchies key entirely for a table with no drill path", async () => {
    const buf = await writePbixFromIrLegacy(ir);
    const zip = await JSZip.loadAsync(buf);
    const dms = JSON.parse(await zip.file("DataModelSchema")!.async("string"));
    for (const t of dms.model.tables) {
      expect(t.hierarchies).toBeUndefined();
    }
  });

  it("rejects an IR with no tables (deterministic, non-retriable)", async () => {
    const bad: IrPbix = { ...ir, model: { ...ir.model, tables: [] } };
    await expect(writePbixFromIrLegacy(bad)).rejects.toBeInstanceOf(PbixWriterError);
  });

  it("rejects a table with no columns", async () => {
    const bad: IrPbix = {
      ...ir,
      model: {
        ...ir.model,
        tables: [{ name: "T", columns: [], partitions: ir.model.tables[0].partitions }],
      },
    };
    await expect(writePbixFromIrLegacy(bad)).rejects.toThrow(/no columns/);
  });
});
