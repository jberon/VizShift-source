import { describe, it, expect } from "vitest";
import { parseCsv, templateCsv, buildImportPlan, CSV_HEADERS } from "./csvImport";
import type { QvdRegistryEntry } from "@shared/schema";

function entry(id: string, pattern: string): QvdRegistryEntry {
  return {
    id,
    filenamePattern: pattern,
    upstreamKind: "sql_server",
    upstreamConfig: { server: "old", database: "old", table: "old" },
    notes: null,
    createdBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe("parseCsv", () => {
  it("parses a simple grid", () => {
    expect(parseCsv("a,b,c\n1,2,3\n")).toEqual([["a", "b", "c"], ["1", "2", "3"]]);
  });
  it("handles quoted fields with commas + escaped quotes", () => {
    expect(parseCsv('a,b\n"x,y","he said ""hi"""\n')).toEqual([
      ["a", "b"],
      ["x,y", 'he said "hi"'],
    ]);
  });
  it("strips a leading BOM", () => {
    expect(parseCsv("\uFEFFa,b\n1,2\n")).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("tolerates CRLF + missing trailing newline", () => {
    expect(parseCsv("a,b\r\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("drops fully-blank trailing rows", () => {
    expect(parseCsv("a,b\n1,2\n\n")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("templateCsv", () => {
  it("starts with the canonical header line", () => {
    expect(templateCsv().split("\n")[0]).toBe(CSV_HEADERS.join(","));
  });
});

describe("buildImportPlan", () => {
  const csv = (rows: string[][]) =>
    rows.map((r) => r.map((c) => (c.includes(",") ? `"${c}"` : c)).join(",")).join("\n") + "\n";

  it("classifies create vs update by case-insensitive pattern", () => {
    const text = csv([
      [...CSV_HEADERS],
      ["Sales_*.qvd", "sql_server", "wh", "EDW", "dbo", "fact", "", "", "", "", ""],
      ["NEW_*.qvd", "sql_server", "wh", "EDW", "dbo", "newfact", "", "", "", "", ""],
    ]);
    const plan = buildImportPlan(text, [entry("e1", "sales_*.qvd")]);
    expect(plan.create).toHaveLength(1);
    expect(plan.update).toHaveLength(1);
    expect(plan.update[0].existingId).toBe("e1");
    expect(plan.skip).toHaveLength(0);
  });

  it("rejects rows that fail Zod or per-kind config validation", () => {
    const text = csv([
      [...CSV_HEADERS],
      ["", "sql_server", "", "", "", "", "", "", "", "", ""], // missing pattern
      ["sub/foo.qvd", "sql_server", "wh", "EDW", "dbo", "f", "", "", "", "", ""], // path sep
      ["good.qvd", "sql_server", "", "", "", "", "", "", "", "", ""], // missing server
    ]);
    const plan = buildImportPlan(text, []);
    expect(plan.create).toHaveLength(0);
    expect(plan.skip).toHaveLength(3);
    expect(plan.skip.map((s) => s.reason)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/filename_pattern is required/),
        expect.stringMatching(/basename/i),
        expect.stringMatching(/server/i),
      ]),
    );
  });

  it("flags in-file duplicates by case-insensitive pattern", () => {
    const text = csv([
      [...CSV_HEADERS],
      ["dup.qvd", "sql_server", "wh", "EDW", "dbo", "f", "", "", "", "", ""],
      ["DUP.qvd", "sql_server", "wh", "EDW", "dbo", "f", "", "", "", "", ""],
    ]);
    const plan = buildImportPlan(text, []);
    expect(plan.create).toHaveLength(1);
    expect(plan.skip).toHaveLength(1);
    expect(plan.skip[0].reason).toMatch(/Duplicate of row 2/);
  });

  it("requires the filename_pattern column", () => {
    const text = "upstream_kind\nsql_server\n";
    const plan = buildImportPlan(text, []);
    expect(plan.skip).toHaveLength(1);
    expect(plan.skip[0].reason).toMatch(/Missing required column 'filename_pattern'/);
  });

  it("returns an empty-skip when CSV is empty", () => {
    const plan = buildImportPlan("", []);
    expect(plan.skip[0].reason).toMatch(/empty/i);
  });

  it("supports oracle (tnsName + table) and odbc (dsn + query)", () => {
    const text = csv([
      [...CSV_HEADERS],
      ["ora.qvd", "oracle", "", "", "", "ORDERS", "", "", "", "PROD_TNS", ""],
      ["odb.qvd", "odbc", "", "", "", "", "SELECT 1", "DSN1", "", "", ""],
    ]);
    const plan = buildImportPlan(text, []);
    expect(plan.create).toHaveLength(2);
    expect(plan.skip).toHaveLength(0);
  });

  it("ignores extra columns and is column-order tolerant", () => {
    const header = ["upstream_kind", "filename_pattern", "server", "database", "table", "extra_col"];
    const text =
      header.join(",") + "\n" + ["sql_server", "x.qvd", "wh", "db", "t", "ignored"].join(",") + "\n";
    const plan = buildImportPlan(text, []);
    expect(plan.create).toHaveLength(1);
    expect(plan.create[0].payload.filenamePattern).toBe("x.qvd");
  });
});
