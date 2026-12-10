import { describe, expect, it } from "vitest";
import {
  extractQvdBasenames,
  extractQvdReferences,
  loadScriptMatchesPattern,
  MAX_CAPTURED_DIR_LENGTH,
  MAX_DIRS_PER_BASENAME,
} from "./qvdReferenceExtractor";

describe("qvdReferenceExtractor / extractQvdBasenames", () => {
  it("extracts LOAD-FROM basenames from bracketed paths", () => {
    const script = `Sales:
LOAD * FROM [lib://Data/Sales_2024.qvd] (qvd);`;
    expect(extractQvdBasenames(script)).toEqual(["Sales_2024.qvd"]);
  });

  it("extracts STORE-INTO basenames", () => {
    const script = `STORE Sales INTO [C:\\Data\\Sales_archive.qvd] (qvd);`;
    expect(extractQvdBasenames(script)).toEqual(["Sales_archive.qvd"]);
  });

  it("handles single, double quoted, and unquoted forms", () => {
    const script = `
LOAD * FROM 'Foo.qvd' (qvd);
LOAD * FROM "Bar.qvd" (qvd);
LOAD * FROM Baz.qvd (qvd);
`;
    expect(extractQvdBasenames(script).sort()).toEqual([
      "Bar.qvd",
      "Baz.qvd",
      "Foo.qvd",
    ]);
  });

  it("dedupes case-insensitively", () => {
    const script = `LOAD * FROM [a/Sales.qvd]; LOAD * FROM [b/SALES.QVD];`;
    expect(extractQvdBasenames(script)).toEqual(["Sales.qvd"]);
  });

  it("skips commented references", () => {
    const script = `
// LOAD * FROM [Old.qvd] (qvd);
/* LOAD * FROM [Older.qvd]; */
LOAD * FROM [Real.qvd] (qvd);
`;
    expect(extractQvdBasenames(script)).toEqual(["Real.qvd"]);
  });

  it("returns empty for null / blank input", () => {
    expect(extractQvdBasenames(null)).toEqual([]);
    expect(extractQvdBasenames("")).toEqual([]);
    expect(extractQvdBasenames("  \n  ")).toEqual([]);
  });
});

// Task #412 — directory capture for collision evidence.
describe("qvdReferenceExtractor / extractQvdReferences", () => {
  it("carries the directory part of each reference", () => {
    const refs = extractQvdReferences("LOAD * FROM [lib://Data/Sub/Sales.qvd] (qvd);");
    expect(refs).toEqual([{ basename: "Sales.qvd", dirPaths: ["lib://Data/Sub"] }]);
  });

  it("accumulates distinct dirs across repeats, deduped case/slash-insensitively", () => {
    const script = [
      "LOAD * FROM [a/Sales.qvd] (qvd);",
      "LOAD * FROM [A\\Sales.qvd] (qvd);", // same folder, other spelling
      "LOAD * FROM [lib://B/data/Sales.qvd] (qvd);",
    ].join("\n");
    expect(extractQvdReferences(script)).toEqual([
      { basename: "Sales.qvd", dirPaths: ["a", "lib://B/data"] },
    ]);
  });

  it("returns empty dirPaths for bare and root-only references", () => {
    const script = "LOAD * FROM Bare.qvd (qvd);\nLOAD * FROM [/Root.qvd] (qvd);";
    expect(extractQvdReferences(script)).toEqual([
      { basename: "Bare.qvd", dirPaths: [] },
      { basename: "Root.qvd", dirPaths: [] },
    ]);
  });

  it("caps captured dirs per basename", () => {
    const script = Array.from(
      { length: MAX_DIRS_PER_BASENAME + 2 },
      (_, i) => `LOAD * FROM [dir${i}/Sales.qvd] (qvd);`,
    ).join("\n");
    const refs = extractQvdReferences(script);
    expect(refs[0].dirPaths).toHaveLength(MAX_DIRS_PER_BASENAME);
    expect(refs[0].dirPaths[0]).toBe("dir0");
  });

  it("drops directories longer than the capture budget instead of truncating", () => {
    const longDir = "x".repeat(MAX_CAPTURED_DIR_LENGTH + 1);
    const refs = extractQvdReferences(`LOAD * FROM [${longDir}/Sales.qvd] (qvd);`);
    expect(refs).toEqual([{ basename: "Sales.qvd", dirPaths: [] }]);
  });

  it("stays in lockstep with extractQvdBasenames (projection contract)", () => {
    const script = `
LOAD * FROM [a/Sales.qvd] (qvd);
// LOAD * FROM [c/Commented.qvd];
STORE S INTO 'out/Archive.qvd' (qvd);
LOAD * FROM Plain.qvd (qvd);
`;
    expect(extractQvdReferences(script).map((r) => r.basename)).toEqual(
      extractQvdBasenames(script),
    );
  });
});

describe("loadScriptMatchesPattern", () => {
  it("matches wildcard pattern against any extracted basename", () => {
    const script = `LOAD * FROM [Sales_2024.qvd]; LOAD * FROM [Other.qvd];`;
    const r = loadScriptMatchesPattern(script, "Sales_*.qvd");
    expect(r.matched).toBe(true);
    expect(r.basenames).toEqual(["Sales_2024.qvd"]);
  });

  it("returns matched=false when no basename matches", () => {
    const script = `LOAD * FROM [Other.qvd];`;
    const r = loadScriptMatchesPattern(script, "Sales_*.qvd");
    expect(r.matched).toBe(false);
    expect(r.basenames).toEqual([]);
  });

  it("returns matched=false on blank script", () => {
    expect(loadScriptMatchesPattern(null, "*.qvd")).toEqual({
      matched: false,
      basenames: [],
    });
  });
});
