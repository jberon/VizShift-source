import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import {
  normalizeChartType,
  parseQlikObject,
  parseQlikSheet,
  parseQlikQvfBundle,
  tryParseQvfSheetsFromZip,
} from "./qlikObjectParser";

describe("normalizeChartType", () => {
  it("recognizes the canonical Qlik object types", () => {
    expect(normalizeChartType("barchart").chartType).toBe("bar_chart");
    expect(normalizeChartType("linechart").chartType).toBe("line_chart");
    expect(normalizeChartType("piechart").chartType).toBe("pie_chart");
    expect(normalizeChartType("scatterplot").chartType).toBe("scatter_chart");
    expect(normalizeChartType("treemap").chartType).toBe("treemap");
    expect(normalizeChartType("kpi").chartType).toBe("kpi");
    expect(normalizeChartType("filterpane").chartType).toBe("filter_pane");
    expect(normalizeChartType("text-image").chartType).toBe("text_object");
  });

  it("collapses unknown types to custom_extension instead of throwing", () => {
    expect(normalizeChartType("foo-bar-quux").chartType).toBe("custom_extension");
    expect(normalizeChartType(undefined).chartType).toBe("custom_extension");
    expect(normalizeChartType("").chartType).toBe("custom_extension");
  });

  it("strips Qlik 'sn-' extension prefix", () => {
    expect(normalizeChartType("sn-barchart").chartType).toBe("bar_chart");
  });
});

describe("parseQlikObject", () => {
  it("extracts dimensions and measures from qHyperCubeDef", () => {
    const obj = parseQlikObject({
      qInfo: { qId: "obj1", qType: "barchart" },
      visualization: "barchart",
      qMetaDef: { title: "Sales by Region" },
      qHyperCubeDef: {
        qDimensions: [{ qDef: { qFieldDefs: ["Region"], qFieldLabels: ["Region"] } }],
        qMeasures: [{ qDef: { qDef: "Sum(Sales)", qLabel: "Sales" } }],
      },
    });
    expect(obj.chartType).toBe("bar_chart");
    expect(obj.title).toBe("Sales by Region");
    expect(obj.dimensions).toEqual([{ label: "Region", field: "Region", isExpression: false }]);
    expect(obj.measures[0]).toMatchObject({ label: "Sales", qlikExpression: "Sum(Sales)" });
  });

  it("detects donut subtype from innerRadius prop", () => {
    const obj = parseQlikObject({
      qInfo: { qId: "p1" },
      visualization: "piechart",
      innerRadius: 0.4,
    } as any);
    expect(obj.chartType).toBe("pie_chart");
    expect(obj.subtype).toBe("donut");
  });

  it("detects horizontal bar orientation", () => {
    const obj = parseQlikObject({
      qInfo: { qId: "b1" },
      visualization: "barchart",
      orientation: "horizontal",
    } as any);
    expect(obj.subtype).toBe("bar");
  });

  it("detects stacked bar grouping", () => {
    const obj = parseQlikObject({
      qInfo: { qId: "b2" },
      visualization: "barchart",
      barGrouping: "stacked",
    } as any);
    expect(obj.subtype).toBe("stacked");
  });

  it("extracts list_box field via qListObjectDef", () => {
    const obj = parseQlikObject({
      qInfo: { qId: "lb1", qType: "listbox" },
      visualization: "listbox",
      qListObjectDef: { qDef: { qFieldDefs: ["Country"], qFieldLabels: ["Country"] } },
    });
    expect(obj.chartType).toBe("list_box");
    expect(obj.dimensions[0].field).toBe("Country");
  });

  it("extracts text content for text_object", () => {
    const obj = parseQlikObject({
      qInfo: { qId: "t1" },
      visualization: "text-image",
      paragraphs: [{ Children: [{ text: "Hello world" }] }],
    } as any);
    expect(obj.chartType).toBe("text_object");
    expect(obj.textContent).toBe("Hello world");
  });

  it("flags inline expression dimensions", () => {
    const obj = parseQlikObject({
      qInfo: { qId: "e1" },
      visualization: "linechart",
      qHyperCubeDef: {
        qDimensions: [{ qDef: { qFieldDefs: ["=Year(Date)"] } }],
        qMeasures: [],
      },
    });
    expect(obj.dimensions[0]).toEqual({ label: "Year(Date)", field: "Year(Date)", isExpression: true });
  });
});

describe("parseQlikSheet", () => {
  it("resolves cells against an objects-by-id lookup with positions", () => {
    const obj = {
      qInfo: { qId: "obj-a" },
      visualization: "barchart",
      qHyperCubeDef: { qDimensions: [{ qDef: { qFieldDefs: ["X"] } }], qMeasures: [{ qDef: { qDef: "Sum(Y)" } }] },
    };
    const sheet = parseQlikSheet(
      {
        qInfo: { qId: "s1" },
        qMetaDef: { title: "Overview" },
        cells: [{ name: "obj-a", col: 0, row: 0, colspan: 12, rowspan: 6 }],
      },
      0,
      new Map([["obj-a", obj]]),
    );
    expect(sheet.title).toBe("Overview");
    expect(sheet.objects).toHaveLength(1);
    expect(sheet.objects[0].position).toEqual({ x: 0, y: 0, width: 12, height: 6 });
  });

  it("falls back to qChildren when cells is empty", () => {
    const sheet = parseQlikSheet(
      {
        qInfo: { qId: "s2" },
        qChildren: [{ qInfo: { qId: "k1" }, visualization: "kpi", qHyperCubeDef: { qDimensions: [], qMeasures: [{ qDef: { qDef: "Sum(R)" } }] } }],
      },
      1,
      new Map(),
    );
    expect(sheet.objects).toHaveLength(1);
    expect(sheet.objects[0].chartType).toBe("kpi");
  });
});

describe("parseQlikQvfBundle", () => {
  it("threads object lookup across sheets in display order", () => {
    const sheets = parseQlikQvfBundle({
      sheets: [
        { qInfo: { qId: "s1" }, qMetaDef: { title: "A" }, cells: [{ name: "o1", col: 0, row: 0, colspan: 6, rowspan: 4 }] },
        { qInfo: { qId: "s2" }, qMetaDef: { title: "B" }, cells: [{ name: "o2", col: 0, row: 0, colspan: 12, rowspan: 6 }] },
      ],
      objects: [
        { qInfo: { qId: "o1" }, visualization: "kpi", qHyperCubeDef: { qDimensions: [], qMeasures: [{ qDef: { qDef: "Sum(X)" } }] } },
        { qInfo: { qId: "o2" }, visualization: "linechart", qHyperCubeDef: { qDimensions: [{ qDef: { qFieldDefs: ["D"] } }], qMeasures: [{ qDef: { qDef: "Sum(Y)" } }] } },
      ],
    });
    expect(sheets).toHaveLength(2);
    expect(sheets[0].title).toBe("A");
    expect(sheets[0].objects[0].chartType).toBe("kpi");
    expect(sheets[1].objects[0].chartType).toBe("line_chart");
  });
});

describe("tryParseQvfSheetsFromZip", () => {
  it("returns [] for non-zip buffers", async () => {
    expect(await tryParseQvfSheetsFromZip(Buffer.from(""))).toEqual([]);
    expect(await tryParseQvfSheetsFromZip(Buffer.from("plain text not a zip"))).toEqual([]);
  });

  it("extracts sheets and objects from a synthetic QVF zip", async () => {
    const zip = new JSZip();
    zip.file(
      "sheets/s1.json",
      JSON.stringify({
        qInfo: { qId: "s1" },
        qMetaDef: { title: "Sales" },
        cells: [{ name: "obj1", col: 0, row: 0, colspan: 12, rowspan: 6 }],
      }),
    );
    zip.file(
      "objects/obj1.json",
      JSON.stringify({
        qInfo: { qId: "obj1" },
        visualization: "barchart",
        qMetaDef: { title: "Revenue by Region" },
        qHyperCubeDef: {
          qDimensions: [{ qDef: { qFieldDefs: ["Region"] } }],
          qMeasures: [{ qDef: { qDef: "Sum(Revenue)", qLabel: "Revenue" } }],
        },
      }),
    );
    const buf = await zip.generateAsync({ type: "nodebuffer" });
    const sheets = await tryParseQvfSheetsFromZip(buf);
    expect(sheets).toHaveLength(1);
    expect(sheets[0].title).toBe("Sales");
    expect(sheets[0].objects[0].chartType).toBe("bar_chart");
    expect(sheets[0].objects[0].title).toBe("Revenue by Region");
    expect(sheets[0].objects[0].position).toEqual({ x: 0, y: 0, width: 12, height: 6 });
  });

  it("returns [] when zip exists but no sheet/object descriptors are present", async () => {
    const zip = new JSZip();
    zip.file("README.txt", "no descriptors here");
    const buf = await zip.generateAsync({ type: "nodebuffer" });
    expect(await tryParseQvfSheetsFromZip(buf)).toEqual([]);
  });
});
