import { describe, it, expect } from "vitest";
import {
  applyMeasureConvention,
  computeMeasureNamingPlan,
  validateMeasureNamingConfig,
  DEFAULT_MEASURE_NAMING_CONVENTION,
  type MeasureNamingConfig,
} from "./measureNamingConvention";

const TABLE = "Sales";

describe("applyMeasureConvention — defaults / passthrough", () => {
  it("passthrough sanitizes when config is null", () => {
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: 'Total "Revenue"\n' },
      null,
    );
    expect(r.source).toBe("default");
    expect(r.name).toBe("Total Revenue"); // quotes + newline stripped
    expect(r.displayFolder).toBeUndefined();
  });

  it("renders {TableName}.{MeasureName} pattern by default", () => {
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "TotalRevenue" },
      DEFAULT_MEASURE_NAMING_CONVENTION,
    );
    expect(r.source).toBe("convention");
    expect(r.name).toBe("Sales.TotalRevenue");
  });

  it("falls into the catch-all defaultFolder when no rule matches", () => {
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "GenericMeasure" },
      DEFAULT_MEASURE_NAMING_CONVENTION,
    );
    expect(r.displayFolder).toBe("99 — Other");
    expect(r.reason).toContain("default folder");
  });
});

describe("applyMeasureConvention — folder rules", () => {
  it("KPI prefix → 01 — KPIs", () => {
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "KPISafetyScore" },
      DEFAULT_MEASURE_NAMING_CONVENTION,
    );
    expect(r.displayFolder).toBe("01 — KPIs");
    expect(r.reason).toContain("prefix:KPI matched");
  });

  it("YTD suffix → 02 — Time intelligence", () => {
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "RevenueYTD" },
      DEFAULT_MEASURE_NAMING_CONVENTION,
    );
    expect(r.displayFolder).toBe("02 — Time intelligence");
  });

  it("Avg prefix → 04 — Averages", () => {
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "AvgPatientStay" },
      DEFAULT_MEASURE_NAMING_CONVENTION,
    );
    expect(r.displayFolder).toBe("04 — Averages");
  });

  it("first matching rule wins (KPI prefix beats Avg prefix)", () => {
    // Synthesize a config where order matters.
    const cfg: MeasureNamingConfig = {
      pattern: "{MeasureName}",
      folderRules: [
        { when: { prefix: "KPI" }, folder: "F1" },
        { when: { prefix: "K" }, folder: "F2" },
      ],
      sanitize: true,
    };
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "KPIThing" },
      cfg,
    );
    expect(r.displayFolder).toBe("F1");
  });

  it("tag rule applies when measure carries that tag", () => {
    const cfg: MeasureNamingConfig = {
      pattern: "{MeasureName}",
      folderRules: [{ when: { tag: "kpi" }, folder: "Tagged KPIs" }],
      sanitize: true,
    };
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "X", tags: ["kpi"] },
      cfg,
    );
    expect(r.displayFolder).toBe("Tagged KPIs");
    expect(r.reason).toContain("tag:kpi matched");
  });

  it("sourceTable rule scopes to a specific host table", () => {
    const cfg: MeasureNamingConfig = {
      pattern: "{MeasureName}",
      folderRules: [{ when: { sourceTable: "Patients" }, folder: "PatientsOnly" }],
      sanitize: true,
    };
    const a = applyMeasureConvention(
      { sourceTable: "Patients", originalName: "X" },
      cfg,
    );
    const b = applyMeasureConvention(
      { sourceTable: "Sales", originalName: "X" },
      cfg,
    );
    expect(a.displayFolder).toBe("PatientsOnly");
    expect(b.displayFolder).toBeUndefined();
  });

  it("normalizes forward slashes to backslashes", () => {
    const cfg: MeasureNamingConfig = {
      pattern: "{MeasureName}",
      folderRules: [{ when: {}, folder: "Group/Sub/Leaf" }],
      sanitize: true,
    };
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "X" },
      cfg,
    );
    expect(r.displayFolder).toBe("Group\\Sub\\Leaf");
  });
});

describe("applyMeasureConvention — overrides", () => {
  it("override name wins over convention", () => {
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "Foo" },
      DEFAULT_MEASURE_NAMING_CONVENTION,
      { name: "MyCustomName" },
    );
    expect(r.source).toBe("override");
    expect(r.name).toBe("MyCustomName");
    // Folder: convention still applies when only name is overridden.
    expect(r.displayFolder).toBe("99 — Other");
  });

  it("override folder wins over rule + default", () => {
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "AvgX" },
      DEFAULT_MEASURE_NAMING_CONVENTION,
      { name: "AvgX", displayFolder: "Manual\\Section" },
    );
    expect(r.displayFolder).toBe("Manual\\Section");
  });

  it("folder-only override (no name) reports source:override", () => {
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "AvgX" },
      DEFAULT_MEASURE_NAMING_CONVENTION,
      { displayFolder: "Manual" },
    );
    expect(r.source).toBe("override");
    expect(r.displayFolder).toBe("Manual");
    expect(r.name).toBe("Sales.AvgX"); // convention still drives name
  });

  it("strips illegal Power BI chars from override displayFolder", () => {
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "Foo" },
      DEFAULT_MEASURE_NAMING_CONVENTION,
      { displayFolder: "Bad|<:>?*\"Folder" },
    );
    expect(r.displayFolder).toBe("BadFolder");
  });

  it("empty override folder = top-level (no folder)", () => {
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "AvgX" },
      DEFAULT_MEASURE_NAMING_CONVENTION,
      { name: "AvgX", displayFolder: "" },
    );
    expect(r.displayFolder).toBeUndefined();
  });

  it("blank override name falls back to convention", () => {
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "Foo" },
      DEFAULT_MEASURE_NAMING_CONVENTION,
      { name: "   " },
    );
    expect(r.source).toBe("convention");
    expect(r.name).toBe("Sales.Foo");
  });

  it("sanitizes illegal characters from override names by default", () => {
    const r = applyMeasureConvention(
      { sourceTable: TABLE, originalName: "Foo" },
      DEFAULT_MEASURE_NAMING_CONVENTION,
      { name: 'Bad["name"]' },
    );
    expect(r.name).toBe("Badname");
  });
});

describe("computeMeasureNamingPlan", () => {
  it("returns one entry per measure preserving originalName", () => {
    const plan = computeMeasureNamingPlan(
      [
        { sourceTable: TABLE, originalName: "Revenue" },
        { sourceTable: TABLE, originalName: "AvgPatients" },
        { sourceTable: TABLE, originalName: "KPIScore" },
      ],
      DEFAULT_MEASURE_NAMING_CONVENTION,
      { Revenue: { name: "Total_Revenue" } },
    );
    expect(plan).toHaveLength(3);
    expect(plan[0].source).toBe("override");
    expect(plan[0].name).toBe("Total_Revenue");
    expect(plan[1].displayFolder).toBe("04 — Averages");
    expect(plan[2].displayFolder).toBe("01 — KPIs");
  });
});

describe("validateMeasureNamingConfig", () => {
  it("accepts a minimal config and applies defaults", () => {
    const r = validateMeasureNamingConfig({});
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.pattern).toBe("{TableName}.{MeasureName}");
      expect(r.config.sanitize).toBe(true);
    }
  });

  it("rejects pattern lacking both {TableName} and {MeasureName}", () => {
    const r = validateMeasureNamingConfig({ pattern: "ConstantName" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("pattern");
  });

  it("rejects folder containing pipe character", () => {
    const r = validateMeasureNamingConfig({
      folderRules: [{ when: {}, folder: "Bad|Folder" }],
    });
    expect(r.ok).toBe(false);
  });

  it("rejects folderRules > 100", () => {
    const r = validateMeasureNamingConfig({
      folderRules: Array.from({ length: 101 }, () => ({ when: {}, folder: "X" })),
    });
    expect(r.ok).toBe(false);
  });
});
