import { describe, it, expect } from "vitest";
import { getVisualMapping, isSupportedChartType } from "./visualMappingSpec";

describe("visualMappingSpec", () => {
  it("maps bar_chart variants to clusteredColumn / clusteredBar / stackedColumn", () => {
    expect(getVisualMapping("bar_chart", "column").powerbiVisualType).toBe("clusteredColumnChart");
    expect(getVisualMapping("bar_chart", "bar").powerbiVisualType).toBe("clusteredBarChart");
    expect(getVisualMapping("bar_chart", "stacked").powerbiVisualType).toBe("stackedColumnChart");
    expect(getVisualMapping("bar_chart", "default").powerbiVisualType).toBe("clusteredColumnChart");
  });

  it("maps line_chart with area subtype to areaChart", () => {
    expect(getVisualMapping("line_chart", "default").powerbiVisualType).toBe("lineChart");
    expect(getVisualMapping("line_chart", "area").powerbiVisualType).toBe("areaChart");
  });

  it("maps pie_chart with donut subtype to donutChart", () => {
    expect(getVisualMapping("pie_chart", "default").powerbiVisualType).toBe("pieChart");
    expect(getVisualMapping("pie_chart", "donut").powerbiVisualType).toBe("donutChart");
  });

  it("maps remaining in-scope types correctly", () => {
    expect(getVisualMapping("combo_chart").powerbiVisualType).toBe("lineStackedColumnComboChart");
    expect(getVisualMapping("scatter_chart").powerbiVisualType).toBe("scatterChart");
    expect(getVisualMapping("treemap").powerbiVisualType).toBe("treemap");
    expect(getVisualMapping("straight_table").powerbiVisualType).toBe("table");
    expect(getVisualMapping("pivot_table").powerbiVisualType).toBe("matrix");
    expect(getVisualMapping("kpi").powerbiVisualType).toBe("card");
    expect(getVisualMapping("gauge").powerbiVisualType).toBe("gauge");
    expect(getVisualMapping("text_object").powerbiVisualType).toBe("textbox");
    expect(getVisualMapping("list_box").powerbiVisualType).toBe("slicer");
    expect(getVisualMapping("filter_pane").powerbiVisualType).toBe("slicer");
  });

  it("returns supported=true with confidence > 0 for in-scope types", () => {
    const m = getVisualMapping("kpi");
    expect(m.supported).toBe(true);
    expect(m.baseConfidence).toBeGreaterThan(0);
  });

  it("returns supported=false with stable reason for out-of-scope types", () => {
    // Task #134: container/button/map/waterfall/histogram are no longer
    // here — map/waterfall/histogram are first-class translators in
    // SUPPORTED, container/button are V2-gated overrides. Boxplot,
    // distribution_plot, mekko_chart, and custom_extension remain
    // genuine placeholders.
    const types = ["boxplot", "distribution_plot", "mekko_chart", "custom_extension"] as const;
    for (const t of types) {
      const m = getVisualMapping(t);
      expect(m.supported).toBe(false);
      expect(m.unsupportedReason).toBeTruthy();
      expect(m.baseConfidence).toBe(0);
    }
  });

  it("tags mekko_chart and custom_extension as never-automatable (Task #134)", () => {
    expect(getVisualMapping("mekko_chart").unsupportedReason).toMatch(/^never_automatable_/);
    expect(getVisualMapping("custom_extension").unsupportedReason).toMatch(/^never_automatable_/);
  });

  it("isSupportedChartType discriminates correctly", () => {
    expect(isSupportedChartType("bar_chart")).toBe(true);
    expect(isSupportedChartType("kpi")).toBe(true);
    // Task #134 — these now have first-class entries in SUPPORTED.
    expect(isSupportedChartType("waterfall")).toBe(true);
    expect(isSupportedChartType("histogram")).toBe(true);
    expect(isSupportedChartType("map")).toBe(true);
    expect(isSupportedChartType("custom_extension")).toBe(false);
    expect(isSupportedChartType("mekko_chart")).toBe(false);
  });

  // Task #134 — first-class translators
  it("maps map → azureMap by default with lat/lon/size roles (filledMap swap is in the emitter)", () => {
    const m = getVisualMapping("map");
    expect(m.powerbiVisualType).toBe("azureMap");
    expect(m.supported).toBe(true);
    expect(m.roles.dimensionRoles).toEqual(["Latitude", "Longitude"]);
    expect(m.roles.measureRoles).toEqual(["Size"]);
  });

  it("maps waterfall → waterfallChart with Category + Breakdown + Y roles", () => {
    const m = getVisualMapping("waterfall");
    expect(m.powerbiVisualType).toBe("waterfallChart");
    expect(m.supported).toBe(true);
    expect(m.roles.dimensionRoles).toEqual(["Category", "Breakdown"]);
    expect(m.roles.measureRoles).toEqual(["Y"]);
  });

  it("maps histogram → clusteredColumnChart (no native histogram in Power BI)", () => {
    const m = getVisualMapping("histogram");
    expect(m.powerbiVisualType).toBe("clusteredColumnChart");
    expect(m.supported).toBe(true);
    expect(m.roles.dimensionRoles).toEqual(["Category"]);
    expect(m.roles.measureRoles).toEqual(["Y"]);
  });

  it("populates dimension and measure roles for visual types that need them", () => {
    expect(getVisualMapping("bar_chart").roles.measureRoles).toContain("Y");
    expect(getVisualMapping("scatter_chart").roles.measureRoles).toEqual(["X", "Y", "Size"]);
    expect(getVisualMapping("pivot_table").roles.dimensionRoles).toEqual(["Rows", "Columns"]);
    expect(getVisualMapping("kpi").roles.dimensionRoles).toEqual([]);
    expect(getVisualMapping("kpi").roles.measureRoles).toEqual(["Values"]);
  });
});
