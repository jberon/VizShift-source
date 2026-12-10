/**
 * Real binary Qlik app exports (.qvf from Qlik Sense, .qvw from QlikView) are
 * proprietary binary containers this tool deliberately does NOT parse. They
 * used to fail with the generic "empty, corrupt, or not a supported Qlik
 * artifact" message — insulting for a perfectly valid Qlik export and useless
 * as guidance. These tests pin the honest classification: a precise
 * `unsupported_binary_qvf` reason with an actionable migration path, while
 * every previously-working input keeps its existing behavior.
 */
import { describe, it, expect } from "vitest";
import { parseQVDFile, QvdParseError } from "./conversion";

// NUL bytes early + not zip-magic + no QVD XML header = binary app container.
const binaryApp = Buffer.concat([
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0x00, 0x01, 0x9c, 0x00]),
  Buffer.alloc(256, 0),
  Buffer.from("QlikBinaryPayload"),
]);

describe("parseQVDFile binary app container classification", () => {
  it("classifies a binary .qvf as unsupported_binary_qvf with actionable guidance", async () => {
    await expect(parseQVDFile(binaryApp, "qvf")).rejects.toMatchObject({
      name: "QvdParseError",
      reason: "unsupported_binary_qvf",
      message: expect.stringContaining("Script Analyzer"),
    });
    // The guidance must point at the two REAL migration paths this app supports.
    await expect(parseQVDFile(binaryApp, "qvf")).rejects.toThrow(/STORE its tables as \.qvd/);
    await expect(parseQVDFile(binaryApp, "qvf")).rejects.toThrow(/Qlik Sense app export/);
  });

  it("classifies a binary .qvw with QlikView-specific wording", async () => {
    await expect(parseQVDFile(binaryApp, "qvw")).rejects.toMatchObject({
      reason: "unsupported_binary_qvf",
      message: expect.stringContaining("QlikView document"),
    });
    await expect(parseQVDFile(binaryApp, "qvw")).rejects.toThrow(/Script Editor/);
  });

  it("keeps no_header for a binary buffer labeled .qvd (a valid QVD always has an XML header — binary-only means corrupt)", async () => {
    await expect(parseQVDFile(binaryApp, "qvd")).rejects.toMatchObject({
      reason: "no_header",
    });
  });

  it("keeps no_header when the file type is unknown", async () => {
    await expect(parseQVDFile(binaryApp)).rejects.toMatchObject({
      reason: "no_header",
    });
  });

  it("keeps no_header for a zip-magic .qvf that yields no sheets (zip path owns that message)", async () => {
    const junkZip = Buffer.concat([
      Buffer.from("PK\x03\x04"),
      Buffer.alloc(64, 7),
    ]);
    await expect(parseQVDFile(junkZip, "qvf")).rejects.toMatchObject({
      reason: "no_header",
    });
  });

  it("keeps no_header for plain-text garbage labeled .qvf", async () => {
    const textGarbage = Buffer.from("this is just some text, not a qlik app. ".repeat(40));
    await expect(parseQVDFile(textGarbage, "qvf")).rejects.toMatchObject({
      reason: "no_header",
    });
  });

  it("keeps no_header for an empty buffer", async () => {
    await expect(parseQVDFile(Buffer.alloc(0), "qvf")).rejects.toMatchObject({
      reason: "no_header",
    });
  });

  it("still parses a valid QVD header when sourceFileType is passed (param is diagnostic-only)", async () => {
    const validQvd = Buffer.concat([
      Buffer.from(
        "<QvdTableHeader><TableName>Encounters</TableName><NoOfRecords>2</NoOfRecords>" +
          "<Fields><QvdFieldHeader><FieldName>PatientId</FieldName><Offset>0</Offset>" +
          "<Length>1</Length></QvdFieldHeader></Fields></QvdTableHeader>",
      ),
      Buffer.from([0x00, 0x01, 0x02]),
    ]);
    const result = await parseQVDFile(validQvd, "qvd");
    expect(result.tableName).toBe("Encounters");
    expect(result.fieldCount).toBe(1);
    expect(result.recordCount).toBe(2);
  });

  it("exposes the new reason on the QvdParseError type", () => {
    const err = new QvdParseError("unsupported_binary_qvf", "x");
    expect(err.reason).toBe("unsupported_binary_qvf");
  });

  // Ordering guarantee: the binary sniff runs ONLY after the zip-sheet and
  // XML-header paths both fail. A .qvf whose buffer carries a QVD header ahead
  // of binary content (the hybrid sample-app shape) must keep parsing via the
  // header path — never be reclassified as an unsupported binary container.
  it("parses a header-bearing .qvf with a binary tail via the header path (sniff never preempts)", async () => {
    const hybrid = Buffer.concat([
      Buffer.from(
        "<QvdTableHeader><TableName>HybridApp</TableName><NoOfRecords>1</NoOfRecords>" +
          "<Fields><QvdFieldHeader><FieldName>Region</FieldName><Offset>0</Offset>" +
          "<Length>1</Length></QvdFieldHeader></Fields></QvdTableHeader>",
      ),
      Buffer.alloc(512, 0), // NUL-heavy binary tail that WOULD trip the sniff
    ]);
    const result = await parseQVDFile(hybrid, "qvf");
    expect(result.tableName).toBe("HybridApp");
    expect(result.fieldCount).toBe(1);
  });
});
