/**
 * Task #82 — diffSnapshots unit tests.
 *
 * The end-to-end corpus test asserts no-drift between a freshly-
 * emitted PBIX and the bootstrapped golden, which is tautological
 * (same input → same output). This suite proves that the differ
 * actually CATCHES drift across every dimension we care about, so a
 * future translator change that legitimately moves a golden can't
 * silently slip past.
 */
import { describe, it, expect } from "vitest";
import {
  diffSnapshots,
  stableStringify,
  type StructuralSnapshot,
} from "./pbixStructuralDiff";

function baseline(): StructuralSnapshot {
  return {
    compatibilityLevel: 1500,
    tables: [
      {
        name: "Sales",
        columnCount: 2,
        partitionCount: 1,
        columns: [
          { name: "Amount", dataType: "double" },
          { name: "Id", dataType: "int64" },
        ],
      },
    ],
    relationships: [
      { fromTable: "Sales", fromColumn: "CustId", toTable: "Customers", toColumn: "Id" },
    ],
    measures: [{ table: "Sales", name: "Total", daxNormalized: "SUM(Sales[Amount])" }],
    pages: [{ name: "p1", displayName: "Page 1", visualCount: 3 }],
    theme: { name: "ExampleHealth", partPath: "Report/StaticResources/SharedResources/BaseThemes/ExampleHealth.json" },
    irShape: null,
  };
}

describe("diffSnapshots", () => {
  it("identical snapshots produce no diffs", () => {
    expect(diffSnapshots(baseline(), baseline()).ok).toBe(true);
  });

  it("detects compat-level drift", () => {
    const a = baseline();
    const b = baseline();
    b.compatibilityLevel = 1567;
    const r = diffSnapshots(a, b);
    expect(r.ok).toBe(false);
    expect(r.diffs[0]?.code).toBe("COMPAT_LEVEL_DRIFT");
  });

  it("detects table added + removed", () => {
    const a = baseline();
    const b = baseline();
    b.tables.push({ name: "Customers", columnCount: 1, partitionCount: 1, columns: [{ name: "Id", dataType: "int64" }] });
    const r1 = diffSnapshots(a, b);
    expect(r1.diffs.find((d) => d.code === "TABLE_ADDED")).toBeTruthy();
    const r2 = diffSnapshots(b, a);
    expect(r2.diffs.find((d) => d.code === "TABLE_REMOVED")).toBeTruthy();
  });

  it("detects column drift", () => {
    const a = baseline();
    const b = baseline();
    b.tables[0]!.columns.push({ name: "Region", dataType: "string" });
    b.tables[0]!.columnCount = 3;
    const r = diffSnapshots(a, b);
    expect(r.diffs.find((d) => d.code === "COLUMN_DRIFT")).toBeTruthy();
  });

  it("detects measure DAX change + add + remove", () => {
    const a = baseline();
    const b = baseline();
    b.measures[0]!.daxNormalized = "SUM(Sales[Total])";
    b.measures.push({ table: "Sales", name: "Count", daxNormalized: "COUNTROWS(Sales)" });
    const r = diffSnapshots(a, b);
    expect(r.diffs.find((d) => d.code === "MEASURE_DAX_CHANGED")).toBeTruthy();
    expect(r.diffs.find((d) => d.code === "MEASURE_ADDED")).toBeTruthy();
    const r2 = diffSnapshots(b, a);
    expect(r2.diffs.find((d) => d.code === "MEASURE_REMOVED")).toBeTruthy();
  });

  it("detects relationship drift", () => {
    const a = baseline();
    const b = baseline();
    b.relationships[0]!.toColumn = "CustomerId";
    const r = diffSnapshots(a, b);
    expect(r.diffs.find((d) => d.code === "RELATIONSHIP_DRIFT")).toBeTruthy();
  });

  it("detects page count + per-page visual count drift", () => {
    const a = baseline();
    const b = baseline();
    b.pages[0]!.visualCount = 5;
    expect(diffSnapshots(a, b).diffs.find((d) => d.code === "VISUAL_COUNT_DRIFT")).toBeTruthy();
    b.pages.push({ name: "p2", displayName: "Page 2", visualCount: 1 });
    expect(diffSnapshots(a, b).diffs.find((d) => d.code === "PAGE_COUNT_DRIFT")).toBeTruthy();
  });

  it("detects theme drift", () => {
    const a = baseline();
    const b = baseline();
    b.theme.name = "Default";
    b.theme.partPath = "Report/StaticResources/SharedResources/BaseThemes/Default.json";
    expect(diffSnapshots(a, b).diffs.find((d) => d.code === "THEME_DRIFT")).toBeTruthy();
  });

  it("detects IR count drift when both snapshots carry irShape", () => {
    const a = baseline();
    const b = baseline();
    a.irShape = { tables: 2, columns: 5, measures: 3, partitions: 2, relationships: 1, parameters: 0, pages: 1, visuals: 3, theme: true };
    b.irShape = { tables: 3, columns: 5, measures: 3, partitions: 2, relationships: 1, parameters: 0, pages: 1, visuals: 3, theme: true };
    expect(diffSnapshots(a, b).diffs.find((d) => d.code === "IR_COUNT_DRIFT")).toBeTruthy();
  });

  it("stableStringify sorts keys deterministically", () => {
    const a = stableStringify({ b: 1, a: 2 });
    const b = stableStringify({ a: 2, b: 1 });
    expect(a).toBe(b);
  });
});
