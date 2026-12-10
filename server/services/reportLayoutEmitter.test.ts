import { describe, it, expect } from "vitest";
import {
  buildVisualContainer,
  buildPlaceholderVisualContainer,
  buildReportLayout,
  gridToPixels,
  autoTilePosition,
} from "./reportLayoutEmitter";
import { getVisualMapping } from "./visualMappingSpec";
import type { ParsedQlikObject, ParsedQlikSheet } from "./qlikObjectParser";

function makeObj(overrides: Partial<ParsedQlikObject> = {}): ParsedQlikObject {
  return {
    qlikObjectId: "obj-1",
    chartType: "bar_chart",
    subtype: "column",
    title: "Test",
    dimensions: [{ label: "Region", field: "Region", isExpression: false }],
    measures: [{ label: "Sales", qlikExpression: "Sum(Sales)" }],
    sortOrder: [],
    rawType: "barchart",
    ...overrides,
  };
}

describe("gridToPixels", () => {
  it("scales Qlik 24-col grid into Power BI 1280px page", () => {
    const px = gridToPixels({ x: 0, y: 0, width: 24, height: 12 });
    expect(px.x).toBe(0);
    expect(px.width).toBe(1280);
  });

  it("enforces minimums for very small cells", () => {
    const px = gridToPixels({ x: 0, y: 0, width: 0, height: 0 });
    expect(px.width).toBeGreaterThanOrEqual(80);
    expect(px.height).toBeGreaterThanOrEqual(60);
  });
});

describe("autoTilePosition", () => {
  it("produces a 2-column flow for >=2 visuals", () => {
    expect(autoTilePosition(0, 4)).toEqual({ x: 0, y: 0, width: 640, height: 360 });
    expect(autoTilePosition(1, 4).x).toBe(640);
    expect(autoTilePosition(2, 4).y).toBeGreaterThan(0);
  });
});

describe("buildVisualContainer", () => {
  it("emits a clusteredColumnChart with Category + Y projections for bar_chart", () => {
    const spec = getVisualMapping("bar_chart", "column");
    const c = buildVisualContainer({
      obj: makeObj(),
      spec,
      tableName: "Sales",
      position: { x: 0, y: 0, width: 400, height: 300 },
      z: 0,
    });
    const config = JSON.parse(c.config);
    expect(config.singleVisual.visualType).toBe("clusteredColumnChart");
    expect(config.singleVisual.projections.Category[0].queryRef).toBe("Sales.Region");
    expect(config.singleVisual.projections.Y[0].queryRef).toBe("Sales.Sales");
  });

  it("pours all dims and measures into Values for straight_table", () => {
    const spec = getVisualMapping("straight_table");
    const c = buildVisualContainer({
      obj: makeObj({
        chartType: "straight_table",
        subtype: "default",
        dimensions: [
          { label: "Region", field: "Region", isExpression: false },
          { label: "Country", field: "Country", isExpression: false },
        ],
        measures: [{ label: "Sales", qlikExpression: "Sum(Sales)" }],
      }),
      spec,
      tableName: "Sales",
      position: { x: 0, y: 0, width: 400, height: 300 },
      z: 0,
    });
    const config = JSON.parse(c.config);
    expect(config.singleVisual.visualType).toBe("table");
    expect(config.singleVisual.projections.Values).toHaveLength(3);
  });

  it("emits a card for kpi with no dimensions", () => {
    const spec = getVisualMapping("kpi");
    const c = buildVisualContainer({
      obj: makeObj({ chartType: "kpi", subtype: "default", dimensions: [] }),
      spec,
      tableName: "Sales",
      position: { x: 0, y: 0, width: 200, height: 100 },
      z: 0,
    });
    const config = JSON.parse(c.config);
    expect(config.singleVisual.visualType).toBe("card");
    expect(config.singleVisual.projections.Values[0].queryRef).toBe("Sales.Sales");
  });

  it("emits a slicer with Field role for filter_pane / list_box", () => {
    const spec = getVisualMapping("list_box");
    const c = buildVisualContainer({
      obj: makeObj({ chartType: "list_box", subtype: "default", measures: [], dimensions: [{ label: "Country", field: "Country", isExpression: false }] }),
      spec,
      tableName: "Geo",
      position: { x: 0, y: 0, width: 200, height: 400 },
      z: 0,
    });
    const config = JSON.parse(c.config);
    expect(config.singleVisual.visualType).toBe("slicer");
    expect(config.singleVisual.projections.Field[0].queryRef).toBe("Geo.Country");
  });

  it("emits matrix Rows/Columns/Values for pivot_table", () => {
    const spec = getVisualMapping("pivot_table");
    const c = buildVisualContainer({
      obj: makeObj({
        chartType: "pivot_table",
        subtype: "default",
        dimensions: [
          { label: "Year", field: "Year", isExpression: false },
          { label: "Region", field: "Region", isExpression: false },
        ],
        measures: [{ label: "Sales", qlikExpression: "Sum(Sales)" }],
      }),
      spec,
      tableName: "F",
      position: { x: 0, y: 0, width: 600, height: 400 },
      z: 0,
    });
    const config = JSON.parse(c.config);
    expect(config.singleVisual.visualType).toBe("matrix");
    expect(config.singleVisual.projections.Rows[0].queryRef).toBe("F.Year");
    expect(config.singleVisual.projections.Columns[0].queryRef).toBe("F.Region");
    expect(config.singleVisual.projections.Values[0].queryRef).toBe("F.Sales");
  });

  it("escapes single quotes in the title", () => {
    const c = buildVisualContainer({
      obj: makeObj({ title: "Bob's report" }),
      spec: getVisualMapping("bar_chart"),
      tableName: "T",
      position: { x: 0, y: 0, width: 400, height: 300 },
      z: 0,
    });
    expect(c.config).toContain("Bob''s report");
  });

  it("query JSON has the expected SemanticQueryDataShapeCommand shape", () => {
    const c = buildVisualContainer({
      obj: makeObj(),
      spec: getVisualMapping("bar_chart"),
      tableName: "Sales",
      position: { x: 0, y: 0, width: 400, height: 300 },
      z: 0,
    });
    const q = JSON.parse(c.query);
    expect(q.Commands[0].SemanticQueryDataShapeCommand.Query.From[0].Entity).toBe("Sales");
    expect(q.Commands[0].SemanticQueryDataShapeCommand.Query.Select).toHaveLength(2);
  });
});

describe("buildPlaceholderVisualContainer", () => {
  it("emits a textbox with manual-rebuild copy and the original chart type", () => {
    const c = buildPlaceholderVisualContainer({
      obj: makeObj({ chartType: "waterfall", rawType: "waterfallchart", title: "Cash flow" }),
      reason: "powerbi_waterfall_needs_explicit_breakdown_dim",
      position: { x: 0, y: 0, width: 400, height: 300 },
      z: 0,
    });
    expect(c.config).toContain("Manual rebuild required");
    expect(c.config).toContain("waterfallchart");
    expect(c.config).toContain("Cash flow");
  });
});

describe("buildReportLayout", () => {
  it("returns an empty Page 1 section when no sheets are supplied", () => {
    const { layout, results } = buildReportLayout({
      sheets: [],
      tableName: "T",
      resolveSpec: (o) => getVisualMapping(o.chartType, o.subtype),
    });
    expect(layout.sections).toHaveLength(1);
    expect(layout.sections[0].visualContainers).toEqual([]);
    expect(results).toEqual([]);
  });

  it("creates one section per sheet and reports per-visual outcomes", () => {
    const sheet: ParsedQlikSheet = {
      sheetId: "s1",
      title: "Overview",
      ordinal: 0,
      objects: [
        makeObj({ qlikObjectId: "v1" }),
        // Task #134 — waterfall is now first-class, so use mekko_chart
        // (still genuinely never-automatable) for the placeholder shape
        // assertion.
        makeObj({ qlikObjectId: "v2", chartType: "mekko_chart", rawType: "mekkochart" }),
      ],
    };
    const { layout, results } = buildReportLayout({
      sheets: [sheet],
      tableName: "T",
      resolveSpec: (o) => getVisualMapping(o.chartType, o.subtype),
    });
    expect(layout.sections).toHaveLength(1);
    expect(layout.sections[0].visualContainers).toHaveLength(2);
    expect(results).toHaveLength(2);
    expect(results[0].supported).toBe(true);
    expect(results[1].supported).toBe(false);
    expect(results[1].reason).toBeTruthy();
  });
});

describe("layoutJsonToIrPages (Task #131)", () => {
  // Round-trip: every section field that the legacy writer's
  // `prebuiltLayout` branch passed through verbatim must survive
  // `layoutJsonToIrPages` → IR page so the post-#131 `pages[]` path
  // emits a byte-equivalent Report/Layout.
  it("preserves every section field (filters, displayOption, width, height, ordinal)", async () => {
    const { layoutJsonToIrPages } = await import("./reportLayoutEmitter");
    const layout = {
      id: 0,
      resourcePackages: [{ pkg: "x" }],
      layoutOptimization: 0,
      config: '{"version":"5.51"}',
      sections: [
        {
          name: "ReportSection",
          displayName: "Page 1",
          ordinal: 0,
          width: 1280,
          height: 720,
          displayOption: 1,
          filters: '[{"name":"f"}]',
          visualContainers: [{ x: 1 }, { x: 2 }],
          config: '{"relationships":[]}',
        },
      ],
    };
    const triple = layoutJsonToIrPages(layout);
    expect(triple.pages).toHaveLength(1);
    const p = triple.pages[0];
    expect(p.name).toBe("ReportSection");
    expect(p.displayName).toBe("Page 1");
    expect(p.ordinal).toBe(0);
    expect(p.width).toBe(1280);
    expect(p.height).toBe(720);
    expect(p.displayOption).toBe(1);
    expect(p.filters).toBe('[{"name":"f"}]');
    expect(p.visualContainers).toHaveLength(2);
    expect(p.config).toBe('{"relationships":[]}');
    expect(triple.config).toBe('{"version":"5.51"}');
    expect(triple.layoutExtras).toMatchObject({
      id: 0,
      resourcePackages: [{ pkg: "x" }],
      layoutOptimization: 0,
    });
  });

  it("defaults filters to '[]' and provides id/resourcePackages defaults", async () => {
    const { layoutJsonToIrPages } = await import("./reportLayoutEmitter");
    const triple = layoutJsonToIrPages({ sections: [{ name: "S", ordinal: 0 }] });
    expect(triple.pages[0].filters).toBe("[]");
    expect(triple.layoutExtras?.id).toBe(0);
    expect(triple.layoutExtras?.resourcePackages).toEqual([]);
  });
});
