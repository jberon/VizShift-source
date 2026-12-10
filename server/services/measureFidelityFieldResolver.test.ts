import { describe, it, expect } from "vitest";
import {
  buildTablesByField,
  buildTablesByFieldFromMappings,
  resolveDaxColumn,
  makeDimSignature,
  buildDimensionTuples,
  TOTAL_SIGNATURE,
} from "./measureFidelityFieldResolver";

describe("buildTablesByField (IR tables)", () => {
  it("keys columns by both source and DAX name; first writer wins", () => {
    const map = buildTablesByField([
      {
        name: "Sales",
        columns: [
          { name: "Region", sourceColumn: "REGION" },
          { name: "Amount" },
        ],
      },
      {
        name: "Other",
        columns: [{ name: "Region", sourceColumn: "REGION" }],
      },
    ]);
    expect(map["REGION"]).toEqual({ table: "Sales", column: "Region" });
    expect(map["Region"]).toEqual({ table: "Sales", column: "Region" });
    expect(map["Amount"]).toEqual({ table: "Sales", column: "Amount" });
    // First writer wins — the second table must not clobber.
    expect(map["REGION"].table).toBe("Sales");
  });
});

describe("buildTablesByFieldFromMappings (persisted data_mappings)", () => {
  it("maps single output table; keys by source AND target field", () => {
    const map = buildTablesByFieldFromMappings("ConvertedTable", [
      { sourceField: "REGION", targetField: "Region" },
      { sourceField: "AMT", targetField: "Amount" },
    ]);
    expect(map["REGION"]).toEqual({ table: "ConvertedTable", column: "Region" });
    expect(map["Region"]).toEqual({ table: "ConvertedTable", column: "Region" });
    expect(map["AMT"]).toEqual({ table: "ConvertedTable", column: "Amount" });
  });

  it("skips mappings with no target field", () => {
    const map = buildTablesByFieldFromMappings("T", [
      { sourceField: "X", targetField: "" },
    ]);
    expect(Object.keys(map)).toHaveLength(0);
  });
});

describe("resolveDaxColumn", () => {
  const map = buildTablesByFieldFromMappings("T", [
    { sourceField: "REGION", targetField: "Region" },
  ]);
  it("resolves a known field", () => {
    expect(resolveDaxColumn(map, "REGION")).toEqual({ table: "T", column: "Region" });
  });
  it("resolves after trimming whitespace", () => {
    expect(resolveDaxColumn(map, "  REGION  ")).toEqual({ table: "T", column: "Region" });
  });
  it("returns null for an unmapped field (never guesses)", () => {
    expect(resolveDaxColumn(map, "Nope")).toBeNull();
  });
});

describe("makeDimSignature", () => {
  it("quotes strings, bares numbers, marks null", () => {
    expect(makeDimSignature("Region", "East")).toBe("Region='East'");
    expect(makeDimSignature("Year", 2024)).toBe("Year=2024");
    expect(makeDimSignature("Region", null)).toBe("Region=(null)");
  });
});

describe("buildDimensionTuples", () => {
  it("always emits __total__ first", () => {
    const t = buildDimensionTuples({
      dimFieldValues: [],
      measureCount: 5,
      sampleCount: 100,
    });
    expect(t[0]).toEqual({ signature: TOTAL_SIGNATURE, values: {} });
    expect(t).toHaveLength(1);
  });

  it("adds single-field slices within the cell budget", () => {
    const t = buildDimensionTuples({
      dimFieldValues: [{ field: "Region", values: ["East", "West", "North"] }],
      measureCount: 1,
      sampleCount: 3,
    });
    // budget = floor(3/1) = 3 tuples total (incl. __total__)
    expect(t).toHaveLength(3);
    expect(t[0].signature).toBe(TOTAL_SIGNATURE);
    expect(t.slice(1).map((x) => x.signature)).toEqual([
      "Region='East'",
      "Region='West'",
    ]);
  });

  it("caps tuples so measures × tuples ≤ sampleCount", () => {
    const t = buildDimensionTuples({
      dimFieldValues: [{ field: "Region", values: ["A", "B", "C", "D"] }],
      measureCount: 4,
      sampleCount: 8,
    });
    // maxTuples = floor(8/4) = 2 → __total__ + 1 slice
    expect(t).toHaveLength(2);
  });

  it("dedupes identical signatures", () => {
    const t = buildDimensionTuples({
      dimFieldValues: [{ field: "Region", values: ["East", "East"] }],
      measureCount: 1,
      sampleCount: 10,
    });
    expect(t).toHaveLength(2);
    expect(t[1].signature).toBe("Region='East'");
  });

  it("returns only __total__ when measureCount is 0", () => {
    const t = buildDimensionTuples({
      dimFieldValues: [{ field: "Region", values: ["East"] }],
      measureCount: 0,
      sampleCount: 10,
    });
    expect(t).toHaveLength(1);
  });

  it("preserves null and numeric values in the tuple map", () => {
    const t = buildDimensionTuples({
      dimFieldValues: [{ field: "Year", values: [2024, null] }],
      measureCount: 1,
      sampleCount: 10,
    });
    expect(t[1].values).toEqual({ Year: 2024 });
    expect(t[2].values).toEqual({ Year: null });
  });
});
