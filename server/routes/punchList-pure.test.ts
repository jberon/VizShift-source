import { describe, it, expect, beforeAll } from "vitest";
// Import from the pure module only — no asyncHandler / server bootstrap.
import {
  buildPunchList,
  punchListToCsv,
  punchListToMarkdown,
  type PunchList,
} from "./punchList-pure";
import type { ConversionReport } from "@shared/schema";

// Known translator outcomes (verified in expressionTranslator.test.ts):
//   Sum(Sales)                          → high, no warnings → NOT mustRewrite
//   Sum({<C=P({1<Y={2023}>}C)>} Sales)  → P() mustRewrite   → expression_rewrite item
//   Sum({$1<Year={2024}>} Sales)        → alt-state must-rewrite → expression_rewrite item
const FAITHFUL_EXPR = "Sum(Sales)";
const REFUSED_EXPR_A = "Sum({<Country=P({1<Year={2023}>}Country)>} Sales)";
const REFUSED_EXPR_B = "Sum({$1<Year={2024}>} Sales)";

/** A report that trips all four signal sources. */
function mixedReport(): ConversionReport {
  return {
    summary: {
      totalFields: 10,
      convertedFields: 8,
      warningsCount: 3,
      errorsCount: 0,
      recordsProcessed: 1000,
    },
    expressionConversions: [
      { original: FAITHFUL_EXPR, converted: "SUM([Sales])", type: "expression", status: "success" },
      { original: REFUSED_EXPR_A, converted: "(rewrite)", type: "set_analysis", status: "manual_review" },
      { original: REFUSED_EXPR_B, converted: "(rewrite)", type: "set_analysis", status: "manual_review" },
    ],
    visualSummary: {
      counts: { translated: 1, placeholder: 2, total: 3 },
      fallbackMeasureCount: 2,
      outcomes: [
        { qlikObjectId: "v1", sheetName: "S1", title: "Sales KPI", qlikChartType: "kpi", powerbiVisualType: "card", status: "translated", confidence: 90, notes: [] },
        {
          qlikObjectId: "v2",
          sheetName: "Overview",
          title: "Revenue Mix",
          qlikChartType: "mekko_chart",
          powerbiVisualType: "shape",
          status: "placeholder",
          confidence: 0,
          reason: "never_automatable_no_powerbi_native_equivalent_rebuild_as_stacked_bar",
          notes: [],
        },
        {
          qlikObjectId: "v3",
          sheetName: "Detail",
          title: "Mystery",
          qlikChartType: "custom_extension",
          powerbiVisualType: "shape",
          status: "placeholder",
          confidence: 0,
          reason: "never_automatable_qlik_extension_is_js_bundle_rebuild_as_custom_visual",
          notes: [],
        },
      ],
    },
    sectionAccessTranslation: {
      adDomain: { defaultDomain: "CORP", upnSuffix: null, aliases: 0 },
      counts: { total: 3, converted: 1, needsReview: 0, manualRequired: 2, incompatible: 0 },
      perBranch: { user: 1, group: 0, ntname: 0, admin: 1, reduction: 0, omit: 1, empty: 0 },
      perRole: [
        {
          roleName: "AnalystRole",
          tableName: "SecurityTable",
          branch: "user",
          conversionStatus: "converted",
          confidenceScore: 100,
          warnings: [],
          omittedColumns: [],
        },
        {
          roleName: "NurseRole",
          tableName: "Patient",
          branch: "omit",
          conversionStatus: "manual_required",
          confidenceScore: 50,
          warnings: ["OMIT is column-level — OLS required."],
          omittedColumns: [
            { table: "Patient", column: "MRN" },
            { table: "Patient", column: "SSN" },
          ],
        },
        {
          roleName: "SuperUser",
          tableName: "SecurityTable",
          branch: "admin",
          conversionStatus: "manual_required",
          confidenceScore: 100,
          warnings: ["Power BI workspace-admin assignment is operator action."],
          omittedColumns: [],
        },
      ],
    },
  };
}

function job(id: string, name: string, report: ConversionReport | null, status = "completed") {
  return { id, name, status, conversionReport: report };
}

describe("buildPunchList — derives every item from a real engine flag", () => {
  const pl = buildPunchList(job("job-1", "Clinical Ops", mixedReport()));

  it("counts each category from the persisted flags", () => {
    expect(pl.countsByCategory).toEqual({
      expression_rewrite: 2, // REFUSED_EXPR_A + REFUSED_EXPR_B
      visual_measure_rewrite: 1, // fallbackMeasureCount: 2 → one aggregate item
      object_level_security: 2, // MRN + SSN on NurseRole
      unsupported_visual: 2, // mekko + custom_extension placeholders
      workspace_admin: 1, // SuperUser admin branch
    });
    expect(pl.totalItems).toBe(8);
    expect(pl.items).toHaveLength(8);
  });

  it("orders items model-first: expressions → fallback measures → OLS → visuals → workspace admin", () => {
    const categories = pl.items.map((i) => i.category);
    expect(categories).toEqual([
      "expression_rewrite",
      "expression_rewrite",
      "visual_measure_rewrite",
      "object_level_security",
      "object_level_security",
      "unsupported_visual",
      "unsupported_visual",
      "workspace_admin",
    ]);
    // order field is a contiguous 1..N sequence.
    expect(pl.items.map((i) => i.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("aggregates fallback (BLANK) measures into one honest item", () => {
    const fm = pl.items.find((i) => i.category === "visual_measure_rewrite");
    expect(fm).toBeDefined();
    expect(fm!.object).toBe("2 visual-driven measures");
    expect(fm!.tool).toBe("Power BI Desktop");
    expect(fm!.action).toContain("BLANK()");
  });

  it("every item names an object, a why, a concrete action and a tool", () => {
    for (const it of pl.items) {
      expect(it.object.length).toBeGreaterThan(0);
      expect(it.why.length).toBeGreaterThan(0);
      expect(it.action.length).toBeGreaterThan(0);
      expect(it.tool.length).toBeGreaterThan(0);
    }
  });

  it("expression items point at the ERROR() placeholder + carry Qlik source detail", () => {
    const exprs = pl.items.filter((i) => i.category === "expression_rewrite");
    expect(exprs.map((e) => e.object)).toEqual(
      expect.arrayContaining([expect.stringContaining("Sum(")]),
    );
    for (const e of exprs) {
      expect(e.tool).toBe("Power BI Desktop");
      expect(e.action).toContain("MANUAL_REWRITE_REQUIRED");
      expect(e.detail).toContain("Qlik source");
    }
    // the clean expression must NEVER surface as work.
    expect(exprs.some((e) => e.object.includes("Sum(Sales)") && !e.object.includes("{"))).toBe(false);
  });

  it("OLS items name the exact table[column] + role and route to Tabular Editor", () => {
    const ols = pl.items.filter((i) => i.category === "object_level_security");
    expect(ols.map((o) => o.object)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("Patient[MRN]"),
        expect.stringContaining("Patient[SSN]"),
      ]),
    );
    for (const o of ols) {
      expect(o.object).toContain('role "NurseRole"');
      expect(o.tool).toBe("Tabular Editor");
      expect(o.action).toContain("Object-Level Security");
    }
  });

  it("workspace-admin item routes to the Power BI Service, not an RLS role", () => {
    const admin = pl.items.find((i) => i.category === "workspace_admin");
    expect(admin).toBeDefined();
    expect(admin!.object).toContain("SuperUser");
    expect(admin!.tool).toBe("Power BI Service");
    expect(admin!.action).toContain("Admin or Member");
    expect(admin!.why.toLowerCase()).toContain("bypass");
  });

  it("visual items name sheet › title and give a chart-specific rebuild action", () => {
    const visuals = pl.items.filter((i) => i.category === "unsupported_visual");
    const mekko = visuals.find((v) => v.object.includes("mekko_chart"));
    expect(mekko).toBeDefined();
    expect(mekko!.object).toContain("Overview › Revenue Mix");
    expect(mekko!.action.toLowerCase()).toContain("stacked bar");
    const ext = visuals.find((v) => v.object.includes("custom_extension"));
    expect(ext!.action.toLowerCase()).toContain("appsource");
  });
});

describe("buildPunchList — self-updating & honest empty state", () => {
  it("a clean conversion yields zero items and an honest note", () => {
    const clean: ConversionReport = {
      summary: { totalFields: 1, convertedFields: 1, warningsCount: 0, errorsCount: 0, recordsProcessed: 0 },
      expressionConversions: [
        { original: FAITHFUL_EXPR, converted: "SUM([Sales])", type: "expression", status: "success" },
      ],
      visualSummary: {
        counts: { translated: 1, placeholder: 0, total: 1 },
        outcomes: [
          { qlikObjectId: "v1", sheetName: "S1", title: "KPI", qlikChartType: "kpi", powerbiVisualType: "card", status: "translated", confidence: 95, notes: [] },
        ],
      },
    };
    const pl = buildPunchList(job("clean", "Clean", clean));
    expect(pl.totalItems).toBe(0);
    expect(pl.items).toEqual([]);
    expect(pl.note).toMatch(/no outstanding manual steps/i);
  });

  it("a role the engine marked 'converted' produces no OLS/admin work", () => {
    const report: ConversionReport = {
      summary: { totalFields: 0, convertedFields: 0, warningsCount: 0, errorsCount: 0, recordsProcessed: 0 },
      sectionAccessTranslation: {
        adDomain: { defaultDomain: "CORP", upnSuffix: null, aliases: 0 },
        counts: { total: 1, converted: 1, needsReview: 0, manualRequired: 0, incompatible: 0 },
        perBranch: { user: 0, group: 0, ntname: 0, admin: 1, reduction: 0, omit: 1, empty: 0 },
        perRole: [
          // omit but already handled → no work
          { roleName: "R1", tableName: "T", branch: "omit", conversionStatus: "converted", confidenceScore: 100, warnings: [], omittedColumns: [{ table: "T", column: "C" }] },
          // admin but already handled → no work
          { roleName: "R2", tableName: "T", branch: "admin", conversionStatus: "converted", confidenceScore: 100, warnings: [], omittedColumns: [] },
        ],
      },
    };
    const pl = buildPunchList(job("j", "J", report));
    expect(pl.totalItems).toBe(0);
  });

  it("returns an empty, non-throwing list when there is no report at all", () => {
    const pl = buildPunchList(job("empty", "Empty", null));
    expect(pl.totalItems).toBe(0);
    expect(pl.items).toEqual([]);
  });
});

describe("punch-list serializers", () => {
  let pl: PunchList;
  beforeAll(() => {
    pl = buildPunchList(job("job-1", "Clinical Ops", mixedReport()));
  });

  it("CSV has a header and one row per item", () => {
    const csv = punchListToCsv(pl);
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("order,category,object,why,tool,action,reasons");
    expect(lines.length - 1).toBe(pl.totalItems);
  });

  it("Markdown renders a GitHub-style checkbox per item + the honesty note", () => {
    const md = punchListToMarkdown(pl);
    const boxes = md.match(/- \[ \]/g) ?? [];
    expect(boxes.length).toBe(pl.totalItems);
    expect(md).toContain("Finish in Power BI");
    expect(md).toContain("Patient[MRN]");
  });

  it("CSV neutralizes formula-injection payloads", () => {
    const evil: ConversionReport = {
      summary: { totalFields: 0, convertedFields: 0, warningsCount: 0, errorsCount: 0, recordsProcessed: 0 },
      visualSummary: {
        counts: { translated: 0, placeholder: 1, total: 1 },
        outcomes: [
          {
            qlikObjectId: "v1",
            sheetName: "=cmd|'/c calc'!A1",
            title: "pwn",
            qlikChartType: "mekko_chart",
            powerbiVisualType: "shape",
            status: "placeholder",
            confidence: 0,
            reason: "never_automatable_no_powerbi_native_equivalent_rebuild_as_stacked_bar",
            notes: [],
          },
        ],
      },
    };
    const csv = punchListToCsv(buildPunchList(job("evil", "Evil", evil)));
    // The dangerous leading '=' must be neutralized with an apostrophe prefix,
    // and must never appear un-neutralized at a field boundary.
    expect(csv).toContain("'=cmd");
    expect(csv).not.toContain(",=cmd");
  });
});
