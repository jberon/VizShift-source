import { describe, it, expect } from "vitest";
import { translateVisuals, outcomesToVisualMappingInserts, createBindingResolver, sanitizeName } from "./visualTranslator";
import type { ParsedQlikSheet } from "./qlikObjectParser";

function sheet(objects: ParsedQlikSheet["objects"]): ParsedQlikSheet {
  return { sheetId: "s1", title: "Sales", ordinal: 0, objects };
}

describe("translateVisuals", () => {
  it("returns counts and a layout when given a populated sheet", () => {
    const result = translateVisuals({
      tableName: "Fact",
      sheets: [
        sheet([
          {
            qlikObjectId: "v1",
            chartType: "bar_chart",
            subtype: "column",
            title: "Bar",
            dimensions: [{ label: "Region", field: "Region", isExpression: false }],
            measures: [{ label: "Sales", qlikExpression: "Sum(Sales)" }],
            sortOrder: [],
            rawType: "barchart",
          },
          {
            // Task #134 — boxplot is still a genuine placeholder.
            qlikObjectId: "v2",
            chartType: "boxplot",
            subtype: "default",
            title: "Box",
            dimensions: [],
            measures: [],
            sortOrder: [],
            rawType: "boxplot",
          },
        ]),
      ],
    });
    expect(result.counts.total).toBe(2);
    expect(result.counts.translated).toBe(1);
    expect(result.counts.placeholder).toBe(1);
    expect(result.layout.sections).toHaveLength(1);
    expect(result.layout.sections[0].visualContainers).toHaveLength(2);
  });

  it("penalizes confidence when bindings are missing", () => {
    const result = translateVisuals({
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "v1",
            chartType: "bar_chart",
            subtype: "column",
            title: "No measures",
            dimensions: [{ label: "X", field: "X", isExpression: false }],
            measures: [],
            sortOrder: [],
            rawType: "barchart",
          },
        ]),
      ],
    });
    const o = result.outcomes[0];
    expect(o.status).toBe("translated");
    expect(o.confidence).toBeLessThan(80);
    expect(o.notes).toContain("no_measures_bound");
  });

  it("returns an empty Page 1 + zero counts when no sheets", () => {
    const r = translateVisuals({ sheets: [], tableName: "T" });
    expect(r.counts.total).toBe(0);
    expect(r.layout.sections).toHaveLength(1);
    expect(r.layout.sections[0].visualContainers).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Task #83 — V2 visual translators (container/button/map + CF)
// ─────────────────────────────────────────────────────────────────────
describe("translateVisuals (V2)", () => {
  it("expands a container into header textbox + child visuals", () => {
    const childBar = {
      qlikObjectId: "child_bar",
      chartType: "bar_chart" as const,
      subtype: "column",
      title: "Inner bar",
      dimensions: [{ label: "Region", field: "Region", isExpression: false }],
      measures: [{ label: "Sales", qlikExpression: "Sum(Sales)" }],
      sortOrder: [],
      rawType: "barchart",
    };
    const result = translateVisuals({
      v2: true,
      tableName: "Fact",
      sheets: [
        sheet([
          {
            qlikObjectId: "ctr1",
            chartType: "container",
            subtype: "default",
            title: "KPI Group",
            dimensions: [],
            measures: [],
            sortOrder: [],
            rawType: "container",
            containerChildren: [childBar],
          },
        ]),
      ],
    });
    // Header textbox + the one child = 2 outcomes; container itself does
    // not surface as a placeholder anymore.
    expect(result.outcomes.length).toBe(2);
    expect(result.outcomes.some((o) => o.qlikChartType === "text_object")).toBe(true);
    expect(result.outcomes.some((o) => o.qlikChartType === "bar_chart")).toBe(true);
    // None should be a placeholder.
    expect(result.outcomes.every((o) => o.status === "translated")).toBe(true);
  });

  it("emits an actionButton for a Qlik button (no projections, action target carried)", () => {
    const result = translateVisuals({
      v2: true,
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "btn1",
            chartType: "button",
            subtype: "default",
            title: "Open Cardiology",
            dimensions: [],
            measures: [],
            sortOrder: [],
            rawType: "action-button",
            buttonActions: [
              {
                kind: "goToSheet",
                rawType: "goToSheet",
                label: "Open Cardiology",
                targetSheet: "CardiologySheet",
              },
            ],
          },
        ]),
      ],
    });
    const o = result.outcomes[0];
    expect(o.status).toBe("translated");
    expect(o.powerbiVisualType).toBe("actionButton");
    const cfg = JSON.parse(result.layout.sections[0].visualContainers[0].config);
    expect(cfg.singleVisual.visualType).toBe("actionButton");
    expect(cfg.singleVisual.objects.visualLink[0].properties.type.expr.Literal.Value).toContain("PageNavigation");
    expect(cfg.singleVisual.objects.visualLink[0].properties.navigationSection.expr.Literal.Value).toContain("CardiologySheet");
  });

  it("picks azureMap for point-style maps, filledMap for area maps", () => {
    const point = translateVisuals({
      v2: true,
      tableName: "Sites",
      sheets: [
        sheet([
          {
            qlikObjectId: "m1",
            chartType: "map",
            subtype: "default",
            title: "Sites",
            dimensions: [{ label: "Site", field: "Site", isExpression: false }],
            measures: [{ label: "Volume", qlikExpression: "Sum(Volume)" }],
            sortOrder: [],
            rawType: "map",
            mapMeta: { mapType: "point", latField: "Lat", lonField: "Lon" },
          },
        ]),
      ],
    });
    expect(point.outcomes[0].powerbiVisualType).toBe("azureMap");

    const area = translateVisuals({
      v2: true,
      tableName: "States",
      sheets: [
        sheet([
          {
            qlikObjectId: "m2",
            chartType: "map",
            subtype: "default",
            title: "States",
            dimensions: [{ label: "State", field: "State", isExpression: false }],
            measures: [{ label: "Pop", qlikExpression: "Sum(Pop)" }],
            sortOrder: [],
            rawType: "map",
            mapMeta: { mapType: "area", geoField: "State" },
          },
        ]),
      ],
    });
    expect(area.outcomes[0].powerbiVisualType).toBe("filledMap");
  });

  it("registers a model color measure when a measure carries a translatable CF expression", () => {
    const result = translateVisuals({
      v2: true,
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "v1",
            chartType: "bar_chart",
            subtype: "column",
            title: "Mortality by service",
            dimensions: [{ label: "Service", field: "Service", isExpression: false }],
            measures: [
              {
                label: "Mortality",
                qlikExpression: "Avg(Mortality)",
                colorExpression: "if(Avg(Mortality) > 5, red(), green())",
              },
            ],
            sortOrder: [],
            rawType: "barchart",
          },
        ]),
      ],
    });
    const colorMeas = result.registeredMeasures.find((m) => m.kind === "color");
    expect(colorMeas).toBeDefined();
    expect(colorMeas!.dax).toContain("SWITCH(");
    expect(colorMeas!.dax).toContain('"#FF0000"');
    // The visible binding should be wired into the emitted dataPoint
    // objects entry (rule selector keyed by `tableName.measureName`).
    const cfg = JSON.parse(result.layout.sections[0].visualContainers[0].config);
    const fillEntries = cfg.singleVisual.objects.dataPoint;
    expect(Array.isArray(fillEntries)).toBe(true);
    expect(fillEntries[0].properties.fill.solid.color.expr.Measure.Property).toBe(colorMeas!.name);
  });

  it("multi-child container becomes a bookmarkNavigator with overlapping spliced children (Task #83 review)", () => {
    const childA = {
      qlikObjectId: "tab_a",
      chartType: "bar_chart" as const,
      subtype: "column",
      title: "By Region",
      dimensions: [{ label: "Region", field: "Region", isExpression: false }],
      measures: [{ label: "S", qlikExpression: "Sum(Sales)" }],
      sortOrder: [],
      rawType: "barchart",
    };
    const childB = {
      qlikObjectId: "tab_b",
      chartType: "kpi" as const,
      subtype: "default",
      title: "Total",
      dimensions: [],
      measures: [{ label: "T", qlikExpression: "Sum(Sales)" }],
      sortOrder: [],
      rawType: "kpi",
    };
    const result = translateVisuals({
      v2: true,
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "ctr1",
            chartType: "container",
            subtype: "default",
            title: "Sales Tabs",
            dimensions: [],
            measures: [],
            sortOrder: [],
            rawType: "container",
            containerChildren: [childA, childB],
            position: { x: 10, y: 20, width: 400, height: 300 },
          },
        ]),
      ],
    });
    // Container surfaces as a bookmarkNavigator; both children are emitted.
    const navOutcome = result.outcomes.find((o) => o.powerbiVisualType === "bookmarkNavigator");
    expect(navOutcome).toBeDefined();
    expect(result.outcomes.some((o) => o.qlikChartType === "bar_chart")).toBe(true);
    expect(result.outcomes.some((o) => o.qlikChartType === "kpi")).toBe(true);

    const containers = result.layout.sections[0].visualContainers;
    // Find the bookmarkNavigator container + the two child containers.
    const navContainer = containers.find((c) => {
      const cfg = JSON.parse(c.config) as { singleVisual?: { visualType?: string } };
      return cfg.singleVisual?.visualType === "bookmarkNavigator";
    });
    expect(navContainer).toBeDefined();
    const navCfg = JSON.parse(navContainer!.config) as {
      singleVisual: { objects: { bookmarks: Array<{ properties: { defaultActive: { expr: { Literal: { Value: string } } } } }> } };
    };
    const bookmarks = navCfg.singleVisual.objects.bookmarks;
    expect(bookmarks).toHaveLength(2);
    expect(bookmarks[0].properties.defaultActive.expr.Literal.Value).toBe("true");
    expect(bookmarks[1].properties.defaultActive.expr.Literal.Value).toBe("false");

    // Spliced children must overlap each other AND the navigator at the
    // same pixel position (the container's translated position grid).
    const childContainers = containers.filter((c) => c !== navContainer);
    expect(childContainers.length).toBeGreaterThanOrEqual(2);
    for (const c of childContainers) {
      expect(c.x).toBe(navContainer!.x);
      expect(c.y).toBe(navContainer!.y);
    }
  });

  it("multi-layer map stacks one Power BI map visual per Qlik layer at the same position (Task #83 review)", () => {
    const result = translateVisuals({
      v2: true,
      tableName: "Geo",
      sheets: [
        sheet([
          {
            qlikObjectId: "map_multi",
            chartType: "map",
            subtype: "default",
            title: "Census + sites",
            dimensions: [
              { label: "State", field: "State", isExpression: false },
              { label: "Lat", field: "Lat", isExpression: false },
              { label: "Lon", field: "Lon", isExpression: false },
            ],
            measures: [{ label: "Pop", qlikExpression: "Sum(Pop)" }],
            sortOrder: [],
            rawType: "map",
            mapMeta: {
              mapType: "area",
              geoField: "State",
              latField: "Lat",
              lonField: "Lon",
              layers: [
                { layerType: "area", geoField: "State" },
                { layerType: "point", latField: "Lat", lonField: "Lon" },
              ],
            },
            position: { x: 0, y: 0, width: 500, height: 400 },
          },
        ]),
      ],
    });
    const containers = result.layout.sections[0].visualContainers;
    expect(containers.length).toBe(2);
    // Both containers at the same x/y; z increases with layer index.
    expect(containers[0].x).toBe(containers[1].x);
    expect(containers[0].y).toBe(containers[1].y);
    expect(containers[1].z).toBe(containers[0].z + 1);
    const types = containers.map((c) => {
      const cfg = JSON.parse(c.config) as { singleVisual: { visualType: string } };
      return cfg.singleVisual.visualType;
    });
    expect(types[0]).toBe("filledMap");
    expect(types[1]).toBe("azureMap");
    // The reported "primary" type is the top (last) layer.
    expect(result.outcomes[0].powerbiVisualType).toBe("azureMap");
  });

  it("translates a drillThrough button to PageNavigation (Task #83 review)", () => {
    const result = translateVisuals({
      v2: true,
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "btn_drill",
            chartType: "button",
            subtype: "default",
            title: "Drill",
            dimensions: [],
            measures: [],
            sortOrder: [],
            rawType: "action-button",
            buttonActions: [
              {
                kind: "drillThrough",
                rawType: "drillThrough",
                label: "Drill",
                targetSheet: "DetailSheet",
              },
            ],
          },
        ]),
      ],
    });
    const cfg = JSON.parse(result.layout.sections[0].visualContainers[0].config) as {
      singleVisual: { visualType: string; objects: { visualLink: Array<{ properties: { type: { expr: { Literal: { Value: string } } }; navigationSection?: { expr: { Literal: { Value: string } } } } }> } };
    };
    expect(cfg.singleVisual.visualType).toBe("actionButton");
    expect(cfg.singleVisual.objects.visualLink[0].properties.type.expr.Literal.Value).toContain("PageNavigation");
    expect(cfg.singleVisual.objects.visualLink[0].properties.navigationSection!.expr.Literal.Value).toContain("DetailSheet");
  });

  it("multi-layer map reserves z-space so subsequent visuals don't collide (Task #83 review v3)", () => {
    const result = translateVisuals({
      v2: true,
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "map_stack",
            chartType: "map",
            subtype: "default",
            title: "Stacked",
            dimensions: [{ label: "S", field: "S", isExpression: false }],
            measures: [{ label: "P", qlikExpression: "Sum(P)" }],
            sortOrder: [],
            rawType: "map",
            mapMeta: {
              mapType: "area",
              geoField: "S",
              layers: [
                { layerType: "area", geoField: "S" },
                { layerType: "point", latField: "Lat", lonField: "Lon" },
                { layerType: "point", latField: "Lat2", lonField: "Lon2" },
              ],
            },
            position: { x: 0, y: 0, width: 400, height: 300 },
          },
          {
            qlikObjectId: "kpi_after",
            chartType: "kpi",
            subtype: "default",
            title: "After",
            dimensions: [],
            measures: [{ label: "T", qlikExpression: "Sum(T)" }],
            sortOrder: [],
            rawType: "kpi",
            position: { x: 500, y: 0, width: 200, height: 200 },
          },
        ]),
      ],
    });
    const containers = result.layout.sections[0].visualContainers;
    expect(containers.length).toBe(4);
    const zs = containers.map((c) => c.z).sort((a, b) => a - b);
    expect(new Set(zs).size).toBe(4);
    const kpi = containers.find((c) => {
      const cfg = JSON.parse(c.config) as { name?: string };
      return cfg.name === "kpi_after";
    });
    expect(kpi).toBeDefined();
    const mapZs = containers.filter((c) => c !== kpi).map((c) => c.z);
    expect(kpi!.z).toBeGreaterThan(Math.max(...mapZs));
  });

  it("CF selector metadata uses the resolved measure name (not the raw label) (Task #83 review v3)", () => {
    const result = translateVisuals({
      v2: true,
      tableName: "Sales",
      measureMap: new Map([["Sum(Amount)", "RenamedTotalAmount"]]),
      sheets: [
        sheet([
          {
            qlikObjectId: "kpi_cf",
            chartType: "kpi",
            subtype: "default",
            title: "CF",
            dimensions: [],
            measures: [
              {
                label: "OriginalLabel",
                qlikExpression: "Sum(Amount)",
                colorExpression: "if(Sum(Amount) > 100, red(), green())",
              },
            ],
            sortOrder: [],
            rawType: "kpi",
          },
        ]),
      ],
    });
    const cfg = JSON.parse(result.layout.sections[0].visualContainers[0].config) as {
      singleVisual: { objects?: { dataPoint?: Array<{ selector?: { metadata?: string } }> } };
    };
    const dp = cfg.singleVisual.objects?.dataPoint;
    expect(dp).toBeDefined();
    const meta = dp![0].selector?.metadata ?? "";
    expect(meta).toBe("Sales.RenamedTotalAmount");
    expect(meta).not.toContain("OriginalLabel");
    expect(meta).not.toContain("Sum(Amount)");
  });

  it("preserves per-tab visibility condition on the bookmarkNavigator (Task #83 review)", () => {
    const childA = {
      qlikObjectId: "tab_a",
      chartType: "kpi" as const,
      subtype: "default",
      title: "Always",
      dimensions: [],
      measures: [{ label: "T", qlikExpression: "Sum(Sales)" }],
      sortOrder: [],
      rawType: "kpi",
    };
    const childB = {
      qlikObjectId: "tab_b",
      chartType: "kpi" as const,
      subtype: "default",
      title: "Admin only",
      dimensions: [],
      measures: [{ label: "T", qlikExpression: "Sum(Sales)" }],
      sortOrder: [],
      rawType: "kpi",
      visibilityCondition: "=OSUser()='ADMIN'",
    };
    const result = translateVisuals({
      v2: true,
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "ctr_v",
            chartType: "container",
            subtype: "default",
            title: "Tabs",
            dimensions: [],
            measures: [],
            sortOrder: [],
            rawType: "container",
            containerChildren: [childA, childB],
          },
        ]),
      ],
    });
    const navContainer = result.layout.sections[0].visualContainers.find((c) => {
      const cfg = JSON.parse(c.config) as { singleVisual?: { visualType?: string } };
      return cfg.singleVisual?.visualType === "bookmarkNavigator";
    });
    expect(navContainer).toBeDefined();
    const navCfg = JSON.parse(navContainer!.config) as {
      singleVisual: { objects: { bookmarks: Array<{ properties: { qlikVisibilityCondition?: { expr: { Literal: { Value: string } } } } }> } };
    };
    expect(navCfg.singleVisual.objects.bookmarks[0].properties.qlikVisibilityCondition).toBeUndefined();
    expect(navCfg.singleVisual.objects.bookmarks[1].properties.qlikVisibilityCondition!.expr.Literal.Value).toContain("OSUser");
  });

  it("filledMap projects WKT geometry into Location when wktField is present (Task #83 review)", () => {
    const result = translateVisuals({
      v2: true,
      tableName: "Geo",
      sheets: [
        sheet([
          {
            qlikObjectId: "map_wkt",
            chartType: "map",
            subtype: "default",
            title: "Polygons",
            dimensions: [{ label: "RegionPoly", field: "RegionPoly", isExpression: false }],
            measures: [{ label: "Pop", qlikExpression: "Sum(Pop)" }],
            sortOrder: [],
            rawType: "map",
            mapMeta: {
              mapType: "area",
              geoField: "RegionName",
              wktField: "RegionPoly",
              layers: [{ layerType: "area", geoField: "RegionName", wktField: "RegionPoly" }],
            },
            position: { x: 0, y: 0, width: 400, height: 300 },
          },
        ]),
      ],
    });
    const cfg = JSON.parse(result.layout.sections[0].visualContainers[0].config) as {
      singleVisual: { visualType: string; projections: Record<string, Array<{ queryRef: string }>> };
    };
    expect(cfg.singleVisual.visualType).toBe("filledMap");
    // The Location projection must reference the WKT polygon column,
    // NOT the (also-present) geoField.
    const proj = JSON.stringify(cfg.singleVisual.projections);
    expect(proj).toContain("RegionPoly");
    expect(proj).not.toContain("RegionName");
  });

  it("emits a button_action_unmappable warning when the only action is back/forward (Task #83 review)", () => {
    const result = translateVisuals({
      v2: true,
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "btn_back",
            chartType: "button",
            subtype: "default",
            title: "Back",
            dimensions: [],
            measures: [],
            sortOrder: [],
            rawType: "action-button",
            buttonActions: [{ kind: "back", rawType: "back", label: "Back" }],
          },
        ]),
      ],
    });
    const outcome = result.outcomes.find((o) => o.qlikObjectId === "btn_back");
    expect(outcome).toBeDefined();
    expect(outcome!.powerbiVisualType).toBe("actionButton");
    expect(outcome!.notes.some((n) => n.startsWith("button_action_unmappable_"))).toBe(true);
  });

  it("falls back to annotation-only when CF references set-analysis", () => {
    const result = translateVisuals({
      v2: true,
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "v1",
            chartType: "bar_chart",
            subtype: "column",
            title: "Year-locked",
            dimensions: [{ label: "Region", field: "Region", isExpression: false }],
            measures: [
              {
                label: "S",
                qlikExpression: "Sum(Sales)",
                colorExpression: "if(Sum({<Year={2025}>}Sales) > 100, red(), green())",
              },
            ],
            sortOrder: [],
            rawType: "barchart",
          },
        ]),
      ],
    });
    expect(result.registeredMeasures.find((m) => m.kind === "color")).toBeUndefined();
    expect(result.outcomes[0].notes).toContain("conditional_formatting_annotation_only");
  });

  it("does NOT flag annotation-only when the CF expression was actually translated (G-CNV-06 false-note fix)", () => {
    const result = translateVisuals({
      v2: true,
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "v1",
            chartType: "bar_chart",
            subtype: "column",
            title: "Translatable CF",
            dimensions: [{ label: "Region", field: "Region", isExpression: false }],
            measures: [
              {
                label: "S",
                qlikExpression: "Sum(Sales)",
                colorExpression: "if(Sum(Sales) > 100, red(), green())",
              },
            ],
            sortOrder: [],
            rawType: "barchart",
          },
        ]),
      ],
    });
    // CF translated into a working measure rule ⇒ NOT annotation-only.
    expect(result.registeredMeasures.find((m) => m.kind === "color")).toBeDefined();
    expect(result.outcomes[0].notes).not.toContain("conditional_formatting_annotation_only");
  });

  it("translates a measure backgroundColorExpression into a _BackColor measure wired onto objects.values.backColor (G-CNV-06)", () => {
    const result = translateVisuals({
      v2: true,
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "v1",
            chartType: "straight_table",
            subtype: "default",
            title: "Straight table",
            dimensions: [{ label: "Region", field: "Region", isExpression: false }],
            measures: [
              {
                label: "S",
                qlikExpression: "Sum(Sales)",
                backgroundColorExpression: "if(Sum(Sales) > 100, red(), green())",
              },
            ],
            sortOrder: [],
            rawType: "table",
          },
        ]),
      ],
    });
    // Background CF registers a distinct `_BackColor` model measure...
    const backMeas = result.registeredMeasures.find((m) => m.kind === "color");
    expect(backMeas).toBeDefined();
    expect(backMeas!.name).toContain("BackColor");
    expect(backMeas!.dax).toContain("SWITCH(");
    // ...and is wired onto the visual's `objects.values.backColor` rule
    // (NOT dataPoint, which is for the mark/font colour).
    const cfg = JSON.parse(result.layout.sections[0].visualContainers[0].config);
    const backEntries = cfg.singleVisual.objects.values;
    expect(Array.isArray(backEntries)).toBe(true);
    expect(backEntries[0].properties.backColor.solid.color.expr.Measure.Property).toBe(backMeas!.name);
    expect(backEntries[0].selector.metadata).toBe("F.S");
    // Fully translated ⇒ no annotation-only note.
    expect(result.outcomes[0].notes).not.toContain("conditional_formatting_annotation_only");
  });

  it("translates font AND background CF on the same measure into two distinct color measures + both bindings (G-CNV-06)", () => {
    const result = translateVisuals({
      v2: true,
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "v1",
            chartType: "straight_table",
            subtype: "default",
            title: "Dual CF",
            dimensions: [{ label: "Region", field: "Region", isExpression: false }],
            measures: [
              {
                label: "S",
                qlikExpression: "Sum(Sales)",
                colorExpression: "if(Sum(Sales) > 100, white(), black())",
                backgroundColorExpression: "if(Sum(Sales) > 100, red(), green())",
              },
            ],
            sortOrder: [],
            rawType: "table",
          },
        ]),
      ],
    });
    const colorMeasures = result.registeredMeasures.filter((m) => m.kind === "color");
    // Two distinct measures — one _Color (font), one _BackColor (background).
    expect(colorMeasures).toHaveLength(2);
    expect(colorMeasures.some((m) => m.name.endsWith("_Color"))).toBe(true);
    expect(colorMeasures.some((m) => m.name.endsWith("_BackColor"))).toBe(true);
    const cfg = JSON.parse(result.layout.sections[0].visualContainers[0].config);
    expect(Array.isArray(cfg.singleVisual.objects.dataPoint)).toBe(true);
    expect(Array.isArray(cfg.singleVisual.objects.values)).toBe(true);
    expect(result.outcomes[0].notes).not.toContain("conditional_formatting_annotation_only");
  });

  it("does NOT credit a background CF on a non-table visual — stays honest (annotation-only, no objects.values) (G-CNV-06)", () => {
    const result = translateVisuals({
      v2: true,
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "v1",
            chartType: "bar_chart",
            subtype: "default",
            title: "Bar with background CF",
            dimensions: [{ label: "Region", field: "Region", isExpression: false }],
            measures: [
              {
                label: "S",
                qlikExpression: "Sum(Sales)",
                backgroundColorExpression: "if(Sum(Sales) > 100, red(), green())",
              },
            ],
            sortOrder: [],
            rawType: "barchart",
          },
        ]),
      ],
    });
    // `objects.values.backColor` is a table/matrix-only target; a bar chart must
    // NOT emit it (Power BI would silently ignore it) and must NOT register a
    // _BackColor measure.
    expect(result.registeredMeasures.find((m) => m.name.includes("BackColor"))).toBeUndefined();
    const cfg = JSON.parse(result.layout.sections[0].visualContainers[0].config);
    expect(cfg.singleVisual.objects?.values).toBeUndefined();
    // Honesty: an untranslatable-here CF must surface the annotation-only note
    // rather than being falsely credited as fully translated.
    expect(result.outcomes[0].notes).toContain("conditional_formatting_annotation_only");
  });
});

describe("outcomesToVisualMappingInserts", () => {
  it("projects outcomes onto InsertVisualMapping shape", () => {
    const r = translateVisuals({
      tableName: "T",
      sheets: [
        sheet([
          {
            qlikObjectId: "k1",
            chartType: "kpi",
            subtype: "default",
            title: "Revenue",
            dimensions: [],
            measures: [{ label: "Rev", qlikExpression: "Sum(Rev)" }],
            sortOrder: [],
            rawType: "kpi",
          },
          {
            // Task #134 — mekko_chart is documented as never-automatable
            // and remains a true placeholder.
            qlikObjectId: "mk1",
            chartType: "mekko_chart",
            subtype: "default",
            title: "Mekko",
            dimensions: [],
            measures: [],
            sortOrder: [],
            rawType: "mekkochart",
          },
        ]),
      ],
    });
    const inserts = outcomesToVisualMappingInserts(r.outcomes, "job-123");
    expect(inserts).toHaveLength(2);
    expect(inserts[0]).toMatchObject({
      jobId: "job-123",
      qlikObjectId: "k1",
      qlikChartType: "kpi",
      powerbiVisualType: "card",
      title: "Revenue",
      sheetName: "Sales",
      requiresCustomVisual: 0,
    });
    expect(inserts[1]).toMatchObject({
      qlikObjectId: "mk1",
      qlikChartType: "mekko_chart",
      powerbiVisualType: "textbox",
      requiresCustomVisual: 1,
    });
    expect(inserts[1].conversionNotes).toMatch(/never_automatable_/);
    // Confidence/status now embedded in conversionNotes prefix.
    expect(inserts[0].conversionNotes).toMatch(/^\[confidence=\d+; status=translated\]/);
    expect(inserts[1].conversionNotes).toMatch(/^\[confidence=\d+; status=placeholder\]/);
  });
});

// ─────────────────────────────────────────────────────────────────────
// Task #134 — first-class waterfall / histogram / map (no V2 flag)
// ─────────────────────────────────────────────────────────────────────
describe("translateVisuals (Task #134 — waterfall / histogram / map)", () => {
  it("translates waterfall to native waterfallChart with Category + Breakdown + Y bound", () => {
    const r = translateVisuals({
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "w1",
            chartType: "waterfall",
            subtype: "default",
            title: "Cash bridge",
            dimensions: [
              { label: "Period", field: "Period", isExpression: false },
              { label: "Driver", field: "Driver", isExpression: false },
            ],
            measures: [{ label: "Delta", qlikExpression: "Sum(Delta)" }],
            sortOrder: [],
            rawType: "waterfallchart",
          },
        ]),
      ],
    });
    const o = r.outcomes[0];
    expect(o.status).toBe("translated");
    expect(o.powerbiVisualType).toBe("waterfallChart");
    expect(o.notes).not.toContain("waterfall_missing_breakdown_dim");
    expect(o.confidence).toBeGreaterThanOrEqual(70);
  });

  it("penalizes waterfall when the breakdown dim is missing", () => {
    const r = translateVisuals({
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "w2",
            chartType: "waterfall",
            subtype: "default",
            title: "Cash (no breakdown)",
            dimensions: [{ label: "Period", field: "Period", isExpression: false }],
            measures: [{ label: "Delta", qlikExpression: "Sum(Delta)" }],
            sortOrder: [],
            rawType: "waterfallchart",
          },
        ]),
      ],
    });
    const o = r.outcomes[0];
    expect(o.status).toBe("translated");
    expect(o.powerbiVisualType).toBe("waterfallChart");
    expect(o.notes).toContain("waterfall_missing_breakdown_dim");
  });

  it("translates histogram to clusteredColumnChart and stamps qlikHistogramBin annotation when binWidth is known", () => {
    const r = translateVisuals({
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "h1",
            chartType: "histogram",
            subtype: "default",
            title: "Length of stay",
            dimensions: [{ label: "LOS", field: "LOS", isExpression: false }],
            measures: [{ label: "Cnt", qlikExpression: "Count(EncounterId)" }],
            sortOrder: [],
            rawType: "histogram",
            histogramMeta: { binWidth: 5, binCount: 20 },
          },
        ]),
      ],
    });
    const o = r.outcomes[0];
    expect(o.status).toBe("translated");
    expect(o.powerbiVisualType).toBe("clusteredColumnChart");
    expect(o.notes).not.toContain("histogram_missing_bin_width_manual_binning_required");
    const cfg = JSON.parse(r.layout.sections[0].visualContainers[0].config) as {
      singleVisual: { objects: { general: Array<{ properties: Record<string, { expr: { Literal: { Value: string } } }> }> } };
    };
    const general = cfg.singleVisual.objects.general;
    const ann = general.find((g) => "qlikHistogramBin" in g.properties);
    expect(ann).toBeDefined();
    expect(ann!.properties.qlikHistogramBin.expr.Literal.Value).toMatch(/binWidth=5/);
    expect(ann!.properties.qlikHistogramBin.expr.Literal.Value).toMatch(/binCount=20/);
  });

  it("flags histogram missing binWidth as manual-binning-required", () => {
    const r = translateVisuals({
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "h2",
            chartType: "histogram",
            subtype: "default",
            title: "Unknown bin",
            dimensions: [{ label: "X", field: "X", isExpression: false }],
            measures: [{ label: "Cnt", qlikExpression: "Count(*)" }],
            sortOrder: [],
            rawType: "histogram",
          },
        ]),
      ],
    });
    const o = r.outcomes[0];
    expect(o.status).toBe("translated");
    expect(o.powerbiVisualType).toBe("clusteredColumnChart");
    expect(o.notes).toContain("histogram_missing_bin_width_manual_binning_required");
  });

  it("map is now first-class without the V2 flag (point ⇒ azureMap, area ⇒ filledMap)", () => {
    const point = translateVisuals({
      tableName: "Sites",
      sheets: [
        sheet([
          {
            qlikObjectId: "m1",
            chartType: "map",
            subtype: "default",
            title: "Sites",
            dimensions: [{ label: "Site", field: "Site", isExpression: false }],
            measures: [{ label: "Vol", qlikExpression: "Sum(Vol)" }],
            sortOrder: [],
            rawType: "map",
            mapMeta: { mapType: "point", latField: "Lat", lonField: "Lon" },
          },
        ]),
      ],
    });
    expect(point.outcomes[0].powerbiVisualType).toBe("azureMap");
    expect(point.outcomes[0].status).toBe("translated");

    const area = translateVisuals({
      tableName: "States",
      sheets: [
        sheet([
          {
            qlikObjectId: "m2",
            chartType: "map",
            subtype: "default",
            title: "States",
            dimensions: [{ label: "State", field: "State", isExpression: false }],
            measures: [{ label: "Pop", qlikExpression: "Sum(Pop)" }],
            sortOrder: [],
            rawType: "map",
            mapMeta: { mapType: "area", geoField: "State" },
          },
        ]),
      ],
    });
    expect(area.outcomes[0].powerbiVisualType).toBe("filledMap");
    expect(area.outcomes[0].status).toBe("translated");
  });

  it("ArcGIS provider routes both point and area layers to arcgisMap (Task #134)", () => {
    const point = translateVisuals({
      tableName: "Sites",
      sheets: [
        sheet([
          {
            qlikObjectId: "ag1",
            chartType: "map",
            subtype: "default",
            title: "ArcGIS Sites",
            dimensions: [{ label: "Site", field: "Site", isExpression: false }],
            measures: [{ label: "Vol", qlikExpression: "Sum(Vol)" }],
            sortOrder: [],
            rawType: "qlik-sense-extension-arcgis-map",
            mapMeta: { mapType: "point", latField: "Lat", lonField: "Lon", provider: "arcgis" },
          },
        ]),
      ],
    });
    expect(point.outcomes[0].powerbiVisualType).toBe("arcgisMap");
    expect(point.outcomes[0].status).toBe("translated");

    const area = translateVisuals({
      tableName: "States",
      sheets: [
        sheet([
          {
            qlikObjectId: "ag2",
            chartType: "map",
            subtype: "default",
            title: "ArcGIS States",
            dimensions: [{ label: "State", field: "State", isExpression: false }],
            measures: [{ label: "Pop", qlikExpression: "Sum(Pop)" }],
            sortOrder: [],
            rawType: "esri-map",
            mapMeta: { mapType: "area", geoField: "State", provider: "arcgis" },
          },
        ]),
      ],
    });
    expect(area.outcomes[0].powerbiVisualType).toBe("arcgisMap");
    expect(area.outcomes[0].status).toBe("translated");

    // Default (no provider) still resolves to the Azure / built-in path.
    const azureDefault = translateVisuals({
      tableName: "Sites",
      sheets: [
        sheet([
          {
            qlikObjectId: "ag3",
            chartType: "map",
            subtype: "default",
            title: "Default",
            dimensions: [{ label: "Site", field: "Site", isExpression: false }],
            measures: [{ label: "Vol", qlikExpression: "Sum(Vol)" }],
            sortOrder: [],
            rawType: "map",
            mapMeta: { mapType: "point", latField: "Lat", lonField: "Lon" },
          },
        ]),
      ],
    });
    expect(azureDefault.outcomes[0].powerbiVisualType).toBe("azureMap");
  });

  it("multi-layer map outcome gets a decomposition note", () => {
    const r = translateVisuals({
      tableName: "Geo",
      sheets: [
        sheet([
          {
            qlikObjectId: "m3",
            chartType: "map",
            subtype: "default",
            title: "Layered",
            dimensions: [{ label: "State", field: "State", isExpression: false }],
            measures: [{ label: "Pop", qlikExpression: "Sum(Pop)" }],
            sortOrder: [],
            rawType: "map",
            mapMeta: {
              mapType: "area",
              geoField: "State",
              layers: [
                { layerType: "area", geoField: "State" },
                { layerType: "point", latField: "Lat", lonField: "Lon" },
              ],
            },
          },
        ]),
      ],
    });
    expect(r.outcomes[0].notes).toContain("map_multilayer_decomposed_into_2_visuals");
  });

  it("mekko_chart and custom_extension remain placeholders tagged never_automatable", () => {
    const r = translateVisuals({
      tableName: "F",
      sheets: [
        sheet([
          {
            qlikObjectId: "mk",
            chartType: "mekko_chart",
            subtype: "default",
            title: "Mekko",
            dimensions: [],
            measures: [],
            sortOrder: [],
            rawType: "mekkochart",
          },
          {
            qlikObjectId: "ext",
            chartType: "custom_extension",
            subtype: "default",
            title: "Custom",
            dimensions: [],
            measures: [],
            sortOrder: [],
            rawType: "qlik-extension-foo",
          },
        ]),
      ],
    });
    expect(r.outcomes.every((o) => o.status === "placeholder")).toBe(true);
    expect(r.outcomes.every((o) => o.reason && o.reason.startsWith("never_automatable_"))).toBe(true);
  });
});

describe("sanitizeName", () => {
  it("collapses non-alphanum to underscores and strips edges", () => {
    expect(sanitizeName("Sales by Region!")).toBe("Sales_by_Region");
    expect(sanitizeName("  __spaced__  ")).toBe("spaced");
  });
  it("prefixes leading digits with underscore", () => {
    expect(sanitizeName("2024_Sales")).toBe("_2024_Sales");
  });
  it("falls back to Unknown for empty or all-symbol input", () => {
    expect(sanitizeName("")).toBe("Unknown");
    expect(sanitizeName("!!!")).toBe("Unknown");
  });
});

describe("createBindingResolver", () => {
  it("resolves a known source field to its sanitized target column name", () => {
    const r = createBindingResolver({
      fieldMap: new Map([["Sales by Region", "Sales_by_Region"]]),
      measureMap: new Map(),
    });
    expect(r.resolveField("Sales by Region")).toBe("Sales_by_Region");
  });
  it("falls back to a sanitized name when the field is not in the map", () => {
    const r = createBindingResolver({ fieldMap: new Map(), measureMap: new Map() });
    expect(r.resolveField("Mystery Field")).toBe("Mystery_Field");
  });
  it("matches case-insensitively when there is no exact hit", () => {
    const r = createBindingResolver({
      fieldMap: new Map([["region", "Region"]]),
      measureMap: new Map(),
    });
    expect(r.resolveField("Region")).toBe("Region");
  });
  it("resolves a known measure expression to the existing model measure name", () => {
    const r = createBindingResolver({
      fieldMap: new Map(),
      measureMap: new Map([["Sum(Sales)", "TotalSales"]]),
    });
    const out = r.resolveMeasure({ label: "Sales", qlikExpression: "Sum(Sales)" });
    expect(out.name).toBe("TotalSales");
    expect(r.getRegisteredMeasures()).toHaveLength(0);
  });
  it("registers a new measure with a fallback DAX body when not in the map", () => {
    const r = createBindingResolver({ fieldMap: new Map(), measureMap: new Map() });
    const out = r.resolveMeasure({ label: "Avg Margin %", qlikExpression: "Avg(Margin)/Sum(Sales)" });
    expect(out.name).toBe("Avg_Margin");
    const reg = r.getRegisteredMeasures();
    expect(reg).toHaveLength(1);
    expect(reg[0]).toMatchObject({
      name: "Avg_Margin",
      sourceExpression: "Avg(Margin)/Sum(Sales)",
      isFallback: true,
    });
    expect(reg[0].dax).toContain("TODO(analyst)");
    expect(reg[0].dax).toContain("BLANK()");
  });
  it("dedupes registrations by Qlik expression across multiple resolveMeasure calls", () => {
    const r = createBindingResolver({ fieldMap: new Map(), measureMap: new Map() });
    const a = r.resolveMeasure({ label: "Sales", qlikExpression: "Sum(Sales)" });
    const b = r.resolveMeasure({ label: "Sales", qlikExpression: "Sum(Sales)" });
    expect(a.name).toBe(b.name);
    expect(r.getRegisteredMeasures()).toHaveLength(1);
  });
  it("disambiguates distinct Qlik expressions whose labels sanitize to the same name", () => {
    // Regression: previously the second expression silently bound to the
    // first measure's DAX. Now it must get a unique `_2` suffix and a
    // separate registry row so analysts see two correct values.
    const r = createBindingResolver({ fieldMap: new Map(), measureMap: new Map() });
    const a = r.resolveMeasure({ label: "Total", qlikExpression: "Sum(Sales)" });
    const b = r.resolveMeasure({ label: "Total", qlikExpression: "Avg(Sales)" });
    const c = r.resolveMeasure({ label: "Total", qlikExpression: "Count(Sales)" });
    expect(a.name).toBe("Total");
    expect(b.name).toBe("Total_2");
    expect(c.name).toBe("Total_3");
    const reg = r.getRegisteredMeasures();
    expect(reg).toHaveLength(3);
    expect(reg.map((m) => m.sourceExpression)).toEqual(["Sum(Sales)", "Avg(Sales)", "Count(Sales)"]);
  });
  it("avoids collisions with names already present in the pre-translated measureMap", () => {
    const r = createBindingResolver({
      fieldMap: new Map(),
      measureMap: new Map([["Sum(Sales)", "Total"]]),
    });
    const out = r.resolveMeasure({ label: "Total", qlikExpression: "Avg(Sales)" });
    expect(out.name).toBe("Total_2");
  });
});

describe("translateVisuals binding integration", () => {
  it("flushes new visual measures into registeredMeasures and uses them in projections", () => {
    const result = translateVisuals({
      tableName: "Fact",
      fieldMap: new Map([["Region Name", "Region_Name"]]),
      measureMap: new Map(),
      sheets: [
        sheet([
          {
            qlikObjectId: "v1",
            chartType: "bar_chart",
            subtype: "column",
            title: "Bar",
            dimensions: [{ label: "Region", field: "Region Name", isExpression: false }],
            measures: [{ label: "Total Sales", qlikExpression: "Sum(Sales)" }],
            sortOrder: [],
            rawType: "barchart",
          },
        ]),
      ],
    });
    expect(result.registeredMeasures).toHaveLength(1);
    expect(result.registeredMeasures[0].name).toBe("Total_Sales");
    const container = result.layout.sections[0].visualContainers[0];
    const config = JSON.parse(container.config);
    expect(config.singleVisual.projections.Category[0].queryRef).toBe("Fact.Region_Name");
    expect(config.singleVisual.projections.Y[0].queryRef).toBe("Fact.Total_Sales");
    const query = JSON.parse(container.query);
    const select = query.Commands[0].SemanticQueryDataShapeCommand.Query.Select;
    expect(select[1].Expression.Measure.Property).toBe("Total_Sales");
  });
  it("reuses existing translated measure names from measureMap (no re-registration)", () => {
    const result = translateVisuals({
      tableName: "Fact",
      fieldMap: new Map([["Region", "Region"]]),
      measureMap: new Map([["Sum(Sales)", "PreTranslatedSales"]]),
      sheets: [
        sheet([
          {
            qlikObjectId: "v1",
            chartType: "kpi",
            subtype: "default",
            title: "KPI",
            dimensions: [],
            measures: [{ label: "Sales", qlikExpression: "Sum(Sales)" }],
            sortOrder: [],
            rawType: "kpi",
          },
        ]),
      ],
    });
    expect(result.registeredMeasures).toHaveLength(0);
    const config = JSON.parse(result.layout.sections[0].visualContainers[0].config);
    expect(config.singleVisual.projections.Values[0].queryRef).toBe("Fact.PreTranslatedSales");
  });
});
