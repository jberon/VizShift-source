import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { writePbixFromIrLegacy } from "./legacyWriter";
import type { IrPbix } from "../ir";

const ir: IrPbix = {
  name: "IR",
  compatibilityLevel: 1550,
  model: {
    culture: "en-US",
    tables: [
      {
        name: "Sales",
        columns: [
          { name: "Id", dataType: "int64", sourceColumn: "Id" },
          { name: "OrderDate", dataType: "dateTime", sourceColumn: "OrderDate" },
        ],
        partitions: [
          {
            name: "Partition",
            mode: "import",
            mExpression: 'let Source = Sql.Database("srv","db") in Source',
          },
        ],
        refreshPolicy: {
          policyType: "basic",
          rollingWindowGranularity: "year",
          rollingWindowPeriods: 5,
          incrementalGranularity: "day",
          incrementalPeriods: 30,
          sourceExpression: 'let Source = Sql.Database("srv","db") in Source',
        },
      },
    ],
  },
  report: { pages: [{ name: "ReportSection1", displayName: "Page 1", visualContainers: [] }] },
};

describe("Task #132 — legacy writer emits TOM refreshPolicy verbatim", () => {
  it("serializes refreshPolicy onto the table when present", async () => {
    const buf = await writePbixFromIrLegacy(ir);
    const zip = await JSZip.loadAsync(buf);
    const dms = await zip.file("DataModelSchema")!.async("string");
    const parsed = JSON.parse(dms);
    const sales = parsed.model.tables.find((t: { name: string }) => t.name === "Sales");
    expect(sales.refreshPolicy).toEqual({
      policyType: "basic",
      rollingWindowGranularity: "year",
      rollingWindowPeriods: 5,
      incrementalGranularity: "day",
      incrementalPeriods: 30,
      sourceExpression: 'let Source = Sql.Database("srv","db") in Source',
    });
  });

  it("omits refreshPolicy when not set", async () => {
    const irNoPolicy: IrPbix = {
      ...ir,
      model: {
        ...ir.model,
        tables: ir.model.tables.map((t) => ({ ...t, refreshPolicy: undefined })),
      },
    };
    const buf = await writePbixFromIrLegacy(irNoPolicy);
    const zip = await JSZip.loadAsync(buf);
    const dms = await zip.file("DataModelSchema")!.async("string");
    const parsed = JSON.parse(dms);
    expect(parsed.model.tables[0].refreshPolicy).toBeUndefined();
  });
});
