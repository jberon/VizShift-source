import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { validatePbixBuffer } from "./pbixValidator";

async function makePbix(parts: Record<string, string | undefined>): Promise<Buffer> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(parts)) {
    if (content !== undefined) zip.file(name, content);
  }
  return zip.generateAsync({ type: "nodebuffer" });
}

const MINIMAL_DMS = {
  name: "T",
  compatibilityLevel: 1550,
  model: {
    culture: "en-US",
    tables: [
      {
        name: "T",
        columns: [{ name: "C", dataType: "string" }],
        partitions: [
          { name: "P", mode: "import", source: { type: "m", expression: "let Source = #table({},{}) in Source" } },
        ],
      },
    ],
  },
};

const VALID_PARTS = {
  "[Content_Types].xml": "<Types/>",
  DataModelSchema: JSON.stringify(MINIMAL_DMS),
  DiagramLayout: JSON.stringify({ ordinal: 0, diagrams: [] }),
  "Report/Layout": JSON.stringify({ id: 0, sections: [{ name: "S" }] }),
  Settings: JSON.stringify({ version: "1.0" }),
  Metadata: JSON.stringify({ version: "1.0" }),
  Version: "2.109.801.0",
};

describe("validatePbixBuffer", () => {
  it("accepts a structurally valid PBIX", async () => {
    const buf = await makePbix(VALID_PARTS);
    const result = await validatePbixBuffer(buf);
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.dataModelSchema).toBeDefined();
  });

  it("rejects a non-ZIP buffer", async () => {
    const result = await validatePbixBuffer(Buffer.from("not a zip"));
    expect(result.ok).toBe(false);
    expect(result.issues[0]?.code).toBe("ZIP_INVALID");
  });

  it("flags every missing required part", async () => {
    const buf = await makePbix({ Version: "1.0" });
    const result = await validatePbixBuffer(buf);
    const missing = result.issues.filter((i) => i.code === "PART_MISSING").map((i) => i.path);
    expect(missing).toContain("[Content_Types].xml");
    expect(missing).toContain("DataModelSchema");
    expect(missing).toContain("DiagramLayout");
    expect(missing).toContain("Report/Layout");
    expect(missing).toContain("Settings");
    expect(missing).toContain("Metadata");
    expect(result.ok).toBe(false);
  });

  it("flags malformed DataModelSchema JSON", async () => {
    const buf = await makePbix({ ...VALID_PARTS, DataModelSchema: "{not json" });
    const result = await validatePbixBuffer(buf);
    expect(result.issues.some((i) => i.code === "DMS_NOT_JSON")).toBe(true);
    expect(result.ok).toBe(false);
  });

  it("flags compatibilityLevel below 1500", async () => {
    const buf = await makePbix({
      ...VALID_PARTS,
      DataModelSchema: JSON.stringify({ ...MINIMAL_DMS, compatibilityLevel: 1200 }),
    });
    const result = await validatePbixBuffer(buf);
    expect(result.issues.some((i) => i.code === "DMS_COMPAT_LEVEL")).toBe(true);
  });

  it("flags an empty model.tables[]", async () => {
    const buf = await makePbix({
      ...VALID_PARTS,
      DataModelSchema: JSON.stringify({ ...MINIMAL_DMS, model: { culture: "en-US", tables: [] } }),
    });
    const result = await validatePbixBuffer(buf);
    expect(result.issues.some((i) => i.code === "DMS_NO_TABLES")).toBe(true);
  });

  it("flags a partition with empty M expression", async () => {
    const broken = JSON.parse(JSON.stringify(MINIMAL_DMS));
    broken.model.tables[0].partitions[0].source.expression = "";
    const buf = await makePbix({ ...VALID_PARTS, DataModelSchema: JSON.stringify(broken) });
    const result = await validatePbixBuffer(buf);
    expect(result.issues.some((i) => i.code === "PARTITION_EMPTY_M")).toBe(true);
  });

  it("flags a partition whose M doesn't start with a legal head", async () => {
    const broken = JSON.parse(JSON.stringify(MINIMAL_DMS));
    broken.model.tables[0].partitions[0].source.expression = "SELECT * FROM foo";
    const buf = await makePbix({ ...VALID_PARTS, DataModelSchema: JSON.stringify(broken) });
    const result = await validatePbixBuffer(buf);
    expect(result.issues.some((i) => i.code === "PARTITION_M_MALFORMED")).toBe(true);
  });

  it("accepts a partition whose M starts with a leading // comment before let (Task #239)", async () => {
    const ok = JSON.parse(JSON.stringify(MINIMAL_DMS));
    ok.model.tables[0].partitions[0].source.expression = [
      "// QVD source — Power Query has no native QVD reader.",
      "// register the QVD in the QVD Source Registry to bind to a real upstream.",
      "let",
      '    Source = Csv.Document(File.Contents(#"P_Path"), [Delimiter=",", Encoding=65001])',
      "in",
      "    Source",
    ].join("\n");
    const buf = await makePbix({ ...VALID_PARTS, DataModelSchema: JSON.stringify(ok) });
    const result = await validatePbixBuffer(buf);
    expect(result.issues.some((i) => i.code === "PARTITION_M_MALFORMED")).toBe(false);
  });

  it("accepts a partition whose M starts with the generic emitPlaceholder TODO comment head (Task #240)", async () => {
    const ok = JSON.parse(JSON.stringify(MINIMAL_DMS));
    ok.model.tables[0].partitions[0].source.expression = [
      "// TODO(analyst): real Power Query connector could not be inferred (unknown_source_kind:unknown).",
      "// Original Qlik LOAD preserved below for manual reconstruction:",
      "let",
      '    Source = #table(type table [Note = text], {{"Replace this placeholder with a real source binding."}})',
      "in",
      "    Source",
    ].join("\n");
    const buf = await makePbix({ ...VALID_PARTS, DataModelSchema: JSON.stringify(ok) });
    const result = await validatePbixBuffer(buf);
    expect(result.issues.some((i) => i.code === "PARTITION_M_MALFORMED")).toBe(false);
  });

  it("flags a table with no columns", async () => {
    const broken = JSON.parse(JSON.stringify(MINIMAL_DMS));
    broken.model.tables[0].columns = [];
    const buf = await makePbix({ ...VALID_PARTS, DataModelSchema: JSON.stringify(broken) });
    const result = await validatePbixBuffer(buf);
    expect(result.issues.some((i) => i.code === "TABLE_NO_COLUMNS")).toBe(true);
  });

  it("flags an expression entry with empty body", async () => {
    const dms = JSON.parse(JSON.stringify(MINIMAL_DMS));
    dms.model.expressions = [{ name: "P_X", kind: "m", expression: "" }];
    const buf = await makePbix({ ...VALID_PARTS, DataModelSchema: JSON.stringify(dms) });
    const result = await validatePbixBuffer(buf);
    expect(result.issues.some((i) => i.code === "EXPR_EMPTY")).toBe(true);
  });

  it("accepts string[] expression bodies (canonical PBIX shape)", async () => {
    const dms = JSON.parse(JSON.stringify(MINIMAL_DMS));
    dms.model.expressions = [{ name: "P_X", kind: "m", expression: ['"server.local" meta [IsParameterQuery=true]'] }];
    const buf = await makePbix({ ...VALID_PARTS, DataModelSchema: JSON.stringify(dms) });
    const result = await validatePbixBuffer(buf);
    expect(result.ok).toBe(true);
  });

  it("accepts partition source.expression as string[] (PBI Desktop shape)", async () => {
    const dms = JSON.parse(JSON.stringify(MINIMAL_DMS));
    dms.model.tables[0].partitions[0].source.expression = [
      "let",
      "    Source = #table({},{})",
      "in",
      "    Source",
    ];
    const buf = await makePbix({ ...VALID_PARTS, DataModelSchema: JSON.stringify(dms) });
    const result = await validatePbixBuffer(buf);
    expect(result.ok).toBe(true);
  });

  it("flags partition source.expression with non-string array entries", async () => {
    const dms = JSON.parse(JSON.stringify(MINIMAL_DMS));
    dms.model.tables[0].partitions[0].source.expression = ["let", 42, "in Source"];
    const buf = await makePbix({ ...VALID_PARTS, DataModelSchema: JSON.stringify(dms) });
    const result = await validatePbixBuffer(buf);
    expect(result.issues.some((i) => i.code === "PARTITION_M_BAD_ARRAY")).toBe(true);
  });

  it("flags Report/Layout without sections[]", async () => {
    const buf = await makePbix({ ...VALID_PARTS, "Report/Layout": JSON.stringify({ id: 0 }) });
    const result = await validatePbixBuffer(buf);
    expect(result.issues.some((i) => i.code === "LAYOUT_NO_SECTIONS")).toBe(true);
  });

  it("flags malformed Report/Layout JSON", async () => {
    const buf = await makePbix({ ...VALID_PARTS, "Report/Layout": "}{" });
    const result = await validatePbixBuffer(buf);
    expect(result.issues.some((i) => i.code === "LAYOUT_NOT_JSON")).toBe(true);
  });
});
