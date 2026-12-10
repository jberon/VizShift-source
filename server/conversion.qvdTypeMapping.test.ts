/**
 * QVD field-type mapping: content tags beat display format.
 *
 * A QVD field header carries two type signals. `NumberFormat.Type` records
 * how the original load script FORMATTED the field (presentation); the
 * `<Tags>` block records what the engine saw in the actual symbol values
 * (content: $text/$ascii vs $numeric/$integer).
 *
 * Real-world regression these tests lock in: CountriesAndRegions.qvd
 * (tonikautto/world-countries-regions-qlik) stores ISO alpha-3 codes
 * ("AND", "ARE", "AFG" — pure strings in the symbol table) in a field
 * formatted REAL. Mapping by format alone emitted a `double` column that
 * would reject every real value once the analyst wires up the source.
 */
import { describe, it, expect, vi } from "vitest";
import { mapQVDFieldType, normalizeQvdFieldTags, parseQVDFile } from "./conversion";
import {
  buildSourceTypeDiagnostics,
  buildSourceTypeReportArtifacts,
  mapQvdSourceType,
} from "@shared/sourceTypeMapping";

vi.mock("./index", () => ({ log: vi.fn() }));

/** Minimal QVD header with the given field headers, as parseQVDFile sees it. */
function qvdBuffer(fieldHeadersXml: string): Buffer {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<QvdTableHeader>
  <TableName>TagBoundary</TableName>
  <CreatorDoc>test.qvf</CreatorDoc>
  <CreateUtcTime>2020-06-16 07:37:05</CreateUtcTime>
  <NoOfRecords>3</NoOfRecords>
  <Fields>${fieldHeadersXml}</Fields>
</QvdTableHeader>`;
  return Buffer.concat([Buffer.from(xml, "utf-8"), Buffer.from([0x0d, 0x0a, 0x00])]);
}

describe("normalizeQvdFieldTags", () => {
  it("returns [] for missing tags", () => {
    expect(normalizeQvdFieldTags(undefined)).toEqual([]);
    expect(normalizeQvdFieldTags({})).toEqual([]);
  });

  it("wraps a single tag and lowercases arrays", () => {
    expect(normalizeQvdFieldTags({ String: "$TEXT" })).toEqual(["$text"]);
    expect(normalizeQvdFieldTags({ String: ["$key", "$Text", "$ascii"] })).toEqual([
      "$key",
      "$text",
      "$ascii",
    ]);
  });
});

describe("mapQVDFieldType — content tags beat display format", () => {
  it("REAL format + text-only tags → TEXT (the alpha-3 country-code case)", () => {
    expect(mapQVDFieldType("REAL", ["$key", "$text", "$ascii"])).toBe("TEXT");
  });

  it("INTEGER/FIX/MONEY formats + text-only tags → TEXT", () => {
    expect(mapQVDFieldType("INTEGER", ["$text"])).toBe("TEXT");
    expect(mapQVDFieldType("FIX", ["$text", "$ascii"])).toBe("TEXT");
    expect(mapQVDFieldType("MONEY", ["$text"])).toBe("TEXT");
  });

  it("DATE format + text-only tags → TEXT (strings are strings, whatever the format)", () => {
    expect(mapQVDFieldType("DATE", ["$text", "$ascii"])).toBe("TEXT");
  });

  it("numeric content with General (UNKNOWN) format → numeric, not TEXT", () => {
    expect(mapQVDFieldType("UNKNOWN", ["$numeric"])).toBe("DOUBLE");
    expect(mapQVDFieldType("UNKNOWN", ["$integer", "$numeric"])).toBe("INTEGER");
    expect(mapQVDFieldType(undefined, ["$numeric"])).toBe("DOUBLE");
  });

  it("numeric tags + explicit numeric format keep the format's specificity", () => {
    expect(mapQVDFieldType("REAL", ["$numeric"])).toBe("DOUBLE");
    expect(mapQVDFieldType("INTEGER", ["$integer", "$numeric"])).toBe("INTEGER");
    expect(mapQVDFieldType("TIMESTAMP", ["$numeric", "$timestamp"])).toBe("TIMESTAMP");
  });

  it("dual-tagged fields ($text AND $numeric) defer to the display format", () => {
    expect(mapQVDFieldType("REAL", ["$text", "$numeric"])).toBe("DOUBLE");
    expect(mapQVDFieldType("DATE", ["$text", "$numeric"])).toBe("DATE");
  });

  it("temporal tags beat the numeric upgrade when the format is General/absent", () => {
    expect(mapQVDFieldType("UNKNOWN", ["$date", "$numeric", "$integer"])).toBe("DATE");
    expect(mapQVDFieldType(undefined, ["$timestamp", "$numeric"])).toBe("TIMESTAMP");
    expect(mapQVDFieldType("UNKNOWN", ["$time", "$numeric"])).toBe("TIME");
    expect(mapQVDFieldType("UNKNOWN", ["$interval", "$numeric"])).toBe("INTERVAL");
    // $timestamp is more specific than $date when both are stamped.
    expect(mapQVDFieldType("UNKNOWN", ["$date", "$timestamp", "$numeric"])).toBe("TIMESTAMP");
  });

  it("an explicit temporal display format still stands on its own", () => {
    expect(mapQVDFieldType("TIMESTAMP", ["$numeric", "$timestamp"])).toBe("TIMESTAMP");
    expect(mapQVDFieldType("DATE", ["$numeric"])).toBe("DATE");
  });

  it("date-LOOKING strings without numeric backing stay TEXT", () => {
    expect(mapQVDFieldType("UNKNOWN", ["$text", "$date"])).toBe("TEXT");
  });

  it("dual content ($text + $numeric) in General format takes the numeric side", () => {
    expect(mapQVDFieldType("UNKNOWN", ["$text", "$numeric"])).toBe("DOUBLE");
  });

  it("$key alone carries no content signal → legacy format behavior", () => {
    expect(mapQVDFieldType("UNKNOWN", ["$key"])).toBe("TEXT");
    expect(mapQVDFieldType("REAL", ["$key"])).toBe("DOUBLE");
  });

  it("no tags at all → legacy format-only behavior unchanged", () => {
    expect(mapQVDFieldType("REAL")).toBe("DOUBLE");
    expect(mapQVDFieldType("REAL", [])).toBe("DOUBLE");
    expect(mapQVDFieldType("INTEGER", [])).toBe("INTEGER");
    expect(mapQVDFieldType("DATE", [])).toBe("DATE");
    expect(mapQVDFieldType("UNKNOWN", [])).toBe("TEXT");
    expect(mapQVDFieldType(undefined, [])).toBe("TEXT");
    expect(mapQVDFieldType("SOMETHING_NEW", [])).toBe("TEXT");
  });
});

describe("mapQvdSourceType — honest structured result", () => {
  it("distinguishes a known Text field from an unknown field with a Text fallback", () => {
    expect(mapQvdSourceType("TEXT")).toEqual({
      rawSourceType: "TEXT",
      canonicalType: "TEXT",
      physicalPowerBIType: "Text",
      status: "known",
      reason: "explicit_text_display_type",
    });
    expect(mapQvdSourceType("VENDOR_BINARY")).toEqual({
      rawSourceType: "VENDOR_BINARY",
      canonicalType: "TEXT",
      physicalPowerBIType: "Text",
      status: "unknown",
      reason: "unrecognized_source_type",
    });
    expect(mapQvdSourceType("REAL", ["$ascii"])).toMatchObject({
      canonicalType: "DOUBLE",
      status: "known",
      reason: "explicit_known_non_text_display_type",
    });
  });

  it("marks General tag-based typing inferred while preserving the raw type", () => {
    expect(mapQvdSourceType("UNKNOWN", ["$date", "$numeric"])).toEqual({
      rawSourceType: "UNKNOWN",
      canonicalType: "DATE",
      physicalPowerBIType: "DateTime",
      status: "inferred",
      reason: "temporal_content_tags",
    });
  });

  it("keeps missing and explicit UNKNOWN metadata unknown without inference tags", () => {
    expect(mapQvdSourceType()).toMatchObject({
      rawSourceType: null,
      status: "unknown",
      reason: "missing_source_type_without_inferential_tags",
      physicalPowerBIType: "Text",
    });
    expect(mapQvdSourceType("UNKNOWN", ["$key"])).toMatchObject({
      rawSourceType: "UNKNOWN",
      status: "unknown",
      reason: "explicit_unknown_without_inferential_tags",
      physicalPowerBIType: "Text",
    });
  });

  it.each([
    ["TEXT", "TEXT", "Text"],
    ["ASCII", "TEXT", "Text"],
    ["HIDDEN", "TEXT", "Text"],
    ["INTEGER", "INTEGER", "Int64"],
    ["REAL", "DOUBLE", "Double"],
    ["DOUBLE", "DOUBLE", "Double"],
    ["FIX", "DOUBLE", "Double"],
    ["MONEY", "MONEY", "Decimal"],
    ["DATE", "DATE", "DateTime"],
    ["TIME", "TIME", "DateTime"],
    ["TIMESTAMP", "TIMESTAMP", "DateTime"],
    ["INTERVAL", "INTERVAL", "Duration"],
  ])(
    "maps known NumberFormat %s to canonical %s and physical %s",
    (raw, canonicalType, physicalPowerBIType) => {
      expect(mapQvdSourceType(raw)).toMatchObject({
        rawSourceType: raw,
        canonicalType,
        physicalPowerBIType,
        status: "known",
      });
    },
  );

  it.each([
    ["REAL", ["$text"], "TEXT", "Text", "known", "text_only_content_tags"],
    ["INTEGER", ["$date", "$numeric"], "INTEGER", "Int64", "known", "explicit_known_non_text_display_type"],
    ["TEXT", ["$numeric"], "DOUBLE", "Double", "inferred", "numeric_content_tags"],
    ["TEXT", ["$date"], "DATE", "DateTime", "inferred", "temporal_content_tags"],
    ["UNKNOWN", ["$text", "$numeric"], "DOUBLE", "Double", "inferred", "numeric_content_tags"],
    ["UNKNOWN", ["$text", "$date"], "TEXT", "Text", "known", "text_only_content_tags"],
    ["VENDOR_DECIMAL", ["$numeric"], "TEXT", "Text", "unknown", "unrecognized_source_type"],
    ["VENDOR_TEXT", ["$text"], "TEXT", "Text", "unknown", "unrecognized_source_type"],
  ])(
    "%s with tags %j preserves precedence and physical output",
    (raw, tags, canonicalType, physicalPowerBIType, status, reason) => {
      expect(mapQvdSourceType(raw, tags)).toMatchObject({
        canonicalType,
        physicalPowerBIType,
        status,
        reason,
      });
    },
  );

  it("builds bounded diagnostics while retaining the authoritative total", () => {
    const unknown = mapQvdSourceType("VENDOR_BINARY");
    const diagnostics = buildSourceTypeDiagnostics([
      { field: "A", mapping: unknown },
      { field: "B", mapping: unknown },
      { field: "Known", mapping: mapQvdSourceType("TEXT") },
    ], 1);
    expect(diagnostics).toEqual({
      unknownCount: 2,
      entries: [{
        field: "A",
        rawSourceType: "VENDOR_BINARY",
        reason: "unrecognized_source_type",
        physicalFallback: "Text",
        requiresManualReview: true,
      }],
      truncated: true,
    });
  });

  it("builds report mappings with canonical legacy type and raw provenance", () => {
    const artifacts = buildSourceTypeReportArtifacts([{
      sourceField: "Opaque",
      targetField: "Opaque",
      mapping: mapQvdSourceType("VENDOR_BINARY"),
    }]);
    expect(artifacts.unknownWarningCount).toBe(1);
    expect(artifacts.dataTypeMapping[0]).toMatchObject({
      sourceType: "TEXT",
      targetType: "Text",
      sourceTypeMapping: {
        rawSourceType: "VENDOR_BINARY",
        status: "unknown",
      },
    });
    expect(artifacts.sourceTypeDiagnostics.unknownCount).toBe(1);
  });
});

describe("parseQVDFile — <Tags> integration boundary through the real XML parser", () => {
  it("handles single-<String>, multi-<String>, and absent Tags blocks", async () => {
    const result = await parseQVDFile(
      qvdBuffer(`
        <QvdFieldHeader>
          <FieldName>AlphaCode</FieldName>
          <NumberFormat><Type>REAL</Type><nDec>0</nDec></NumberFormat>
          <Tags><String>$key</String><String>$text</String><String>$ascii</String></Tags>
        </QvdFieldHeader>
        <QvdFieldHeader>
          <FieldName>LoadDate</FieldName>
          <NumberFormat><Type>UNKNOWN</Type></NumberFormat>
          <Tags><String>$date</String><String>$numeric</String><String>$integer</String></Tags>
        </QvdFieldHeader>
        <QvdFieldHeader>
          <FieldName>SoloTag</FieldName>
          <NumberFormat><Type>REAL</Type></NumberFormat>
          <Tags><String>$text</String></Tags>
        </QvdFieldHeader>
        <QvdFieldHeader>
          <FieldName>NoTags</FieldName>
          <NumberFormat><Type>REAL</Type></NumberFormat>
        </QvdFieldHeader>`),
      "qvd",
    );
    expect(result.tableName).toBe("TagBoundary");
    expect(result.recordCount).toBe(3);
    const types = Object.fromEntries(result.fields.map((f) => [f.name, f.type]));
    expect(types).toEqual({
      AlphaCode: "TEXT", // REAL format, text-only content → the country-code fix
      LoadDate: "DATE", // temporal tag beats numeric upgrade under General format
      SoloTag: "TEXT", // single <String> node (parser yields a scalar, not array)
      NoTags: "DOUBLE", // absent Tags → legacy format-only mapping
    });
    expect(result.fields.find((field) => field.name === "LoadDate")?.sourceTypeMapping)
      .toMatchObject({
        rawSourceType: "UNKNOWN",
        canonicalType: "DATE",
        physicalPowerBIType: "DateTime",
        status: "inferred",
        reason: "temporal_content_tags",
      });
  });
});
