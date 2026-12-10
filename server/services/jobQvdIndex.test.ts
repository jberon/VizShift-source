/**
 * Task #390 — pure-function tests for computeJobQvdIndexRows, the single
 * source of truth for what lands in job_qvd_index. Each case mirrors a
 * behavior the legacy full-history scans in jobsRequeue.ts relied on, so
 * the indexed queries stay contract-identical to the rescan they replaced.
 */
import { describe, it, expect } from "vitest";
import {
  computeJobQvdIndexRows,
  parseReportForIndex,
  MAX_INDEXED_BASENAME_LENGTH,
} from "./jobQvdIndex";

function report(opts: {
  loadScript?: string | null;
  placeholder?: number;
  mangleFidelity?: boolean;
  /** Task #400 — mFidelity.tables rows feeding the per-basename counts. */
  fidelityTables?: Array<Record<string, unknown>>;
}): unknown {
  const mFidelity =
    opts.mangleFidelity || opts.placeholder !== undefined || opts.fidelityTables !== undefined
      ? {
          mFidelity: {
            ...(opts.fidelityTables !== undefined ? { tables: opts.fidelityTables } : {}),
            counts: {
              placeholder: opts.mangleFidelity ? "not-a-number" : (opts.placeholder ?? 0),
            },
          },
        }
      : {};
  return {
    summary: {
      totalFields: 1,
      convertedFields: 1,
      warningsCount: 0,
      errorsCount: 0,
      recordsProcessed: 1,
    },
    ...(opts.loadScript === undefined
      ? {}
      : {
          qvdMetadata: {
            tableName: "T",
            creator: "c",
            creationTime: "2026-01-01",
            recordCount: 1,
            fieldCount: 1,
            ...(opts.loadScript === null ? {} : { loadScript: opts.loadScript }),
          },
        }),
    ...mFidelity,
  };
}

describe("parseReportForIndex", () => {
  it("accepts objects, JSON strings, and rejects garbage", () => {
    expect(parseReportForIndex(null)).toBeNull();
    expect(parseReportForIndex(undefined)).toBeNull();
    expect(parseReportForIndex("{not json")).toBeNull();
    expect(parseReportForIndex(42)).toBeNull();
    expect(parseReportForIndex({ summary: {} })).toEqual({ summary: {} });
    expect(parseReportForIndex('{"summary":{}}')).toEqual({ summary: {} });
  });
});

describe("computeJobQvdIndexRows", () => {
  it("returns no rows for a missing or unparseable report", () => {
    expect(
      computeJobQvdIndexRows({ conversionReport: null, sourceFileName: "a.qvd" }),
    ).toEqual([]);
    expect(
      computeJobQvdIndexRows({ conversionReport: "{broken", sourceFileName: "a.qvd" }),
    ).toEqual([]);
  });

  it("indexes refs (every QVD touched) and stores (STORE INTO targets) from the script", () => {
    const script = [
      "Sales:",
      "LOAD * FROM [lib://qvd/SalesData.qvd] (qvd);",
      "Dim:",
      "LOAD * FROM 'dims/Regions.qvd' (qvd);",
      "STORE Sales INTO [out/Monthly Sales.qvd] (qvd);",
    ].join("\n");
    const rows = computeJobQvdIndexRows({
      conversionReport: report({ loadScript: script, placeholder: 2 }),
      sourceFileName: "app.qvf",
    });
    const refs = rows.filter((r) => r.relation === "ref");
    const stores = rows.filter((r) => r.relation === "store");
    // Refs in extraction order, original case, including the STORE target.
    expect(refs.map((r) => r.basename)).toEqual([
      "SalesData.qvd",
      "Regions.qvd",
      "Monthly Sales.qvd",
    ]);
    expect(refs.map((r) => r.ord)).toEqual([0, 1, 2]);
    expect(stores.map((s) => s.basename)).toEqual(["Monthly Sales.qvd"]);
    expect(stores[0].ord).toBe(0);
    // Lookup keys lowercased; placeholder denormalized onto every row.
    expect(refs.map((r) => r.basenameLower)).toEqual([
      "salesdata.qvd",
      "regions.qvd",
      "monthly sales.qvd",
    ]);
    for (const r of rows) expect(r.placeholderCount).toBe(2);
  });

  it("stamps placeholderCount 0 when mFidelity is absent or malformed", () => {
    const script = "LOAD * FROM [A.qvd] (qvd);";
    const noFidelity = computeJobQvdIndexRows({
      conversionReport: report({ loadScript: script }),
      sourceFileName: null,
    });
    expect(noFidelity[0].placeholderCount).toBe(0);
    const mangled = computeJobQvdIndexRows({
      conversionReport: report({ loadScript: script, mangleFidelity: true }),
      sourceFileName: null,
    });
    expect(mangled[0].placeholderCount).toBe(0);
  });

  it("ignores commented-out references (extractor parity)", () => {
    const script = [
      "// LOAD * FROM [CommentedLine.qvd] (qvd);",
      "/* LOAD * FROM [CommentedBlock.qvd] (qvd); */",
      "LOAD * FROM [Real.qvd] (qvd);",
    ].join("\n");
    const rows = computeJobQvdIndexRows({
      conversionReport: report({ loadScript: script, placeholder: 1 }),
      sourceFileName: null,
    });
    expect(rows.map((r) => r.basename)).toEqual(["Real.qvd"]);
  });

  it("de-duplicates case-insensitively, first casing wins, per relation", () => {
    const script = [
      "LOAD * FROM [Sales.qvd] (qvd);",
      "LOAD * FROM [SALES.QVD] (qvd);",
      "STORE T1 INTO [Out.qvd] (qvd);",
      "STORE T2 INTO [OUT.QVD] (qvd);",
    ].join("\n");
    const rows = computeJobQvdIndexRows({
      conversionReport: report({ loadScript: script, placeholder: 1 }),
      sourceFileName: null,
    });
    const refs = rows.filter((r) => r.relation === "ref").map((r) => r.basename);
    const stores = rows.filter((r) => r.relation === "store").map((r) => r.basename);
    expect(refs).toEqual(["Sales.qvd", "Out.qvd"]);
    expect(stores).toEqual(["Out.qvd"]);
  });

  it("falls back to the uploaded file's basename as a ref for scriptless .qvd uploads", () => {
    // Task #412: when qvdMetadata exists (helper stamps tableName "T"), the
    // fallback row also carries that header table name as collision evidence.
    const cases: Array<[unknown, string | null]> = [
      [report({ placeholder: 3 }), null], // no qvdMetadata at all
      [report({ loadScript: null, placeholder: 3 }), "T"], // metadata without script
      [report({ loadScript: "   \n  ", placeholder: 3 }), "T"], // blank script
    ];
    for (const [conversionReport, expectedTableName] of cases) {
      const rows = computeJobQvdIndexRows({
        conversionReport,
        sourceFileName: "uploads/2026/CustomerMaster.QVD",
      });
      expect(rows).toEqual([
        {
          relation: "ref",
          basename: "CustomerMaster.QVD",
          basenameLower: "customermaster.qvd",
          ord: 0,
          placeholderCount: 3,
          qvdTableCount: 0,
          qvdRealCount: 0,
          qvdPlaceholderCount: 0,
          dirPaths: [],
          contentSha256: null,
          qvdTableName: expectedTableName,
        },
      ]);
    }
  });

  it("emits nothing for scriptless non-.qvd sources, and never a store row from the fallback", () => {
    const rows = computeJobQvdIndexRows({
      conversionReport: report({ placeholder: 3 }),
      sourceFileName: "app.qvf",
    });
    expect(rows).toEqual([]);
    const qvdRows = computeJobQvdIndexRows({
      conversionReport: report({ placeholder: 3 }),
      sourceFileName: "bare.qvd",
    });
    expect(qvdRows.every((r) => r.relation === "ref")).toBe(true);
  });

  it("does not use the source-file fallback when a script is present", () => {
    const rows = computeJobQvdIndexRows({
      conversionReport: report({ loadScript: "LOAD * FROM [Other.qvd] (qvd);", placeholder: 1 }),
      sourceFileName: "Self.qvd",
    });
    expect(rows.filter((r) => r.relation === "ref").map((r) => r.basename)).toEqual([
      "Other.qvd",
    ]);
  });

  it("skips basenames longer than the index-key budget", () => {
    const huge = "x".repeat(MAX_INDEXED_BASENAME_LENGTH) + ".qvd"; // 454 chars
    const script = `LOAD * FROM [${huge}] (qvd);\nLOAD * FROM [ok.qvd] (qvd);`;
    const rows = computeJobQvdIndexRows({
      conversionReport: report({ loadScript: script, placeholder: 1 }),
      sourceFileName: null,
    });
    expect(rows.map((r) => r.basename)).toEqual(["ok.qvd"]);
  });

  // Task #400 — per-basename fidelity attribution (vs job-level placeholderCount).
  describe("per-basename fidelity counts", () => {
    const script = [
      "LOAD * FROM [Sales.qvd] (qvd);",
      "LOAD * FROM [Regions.qvd] (qvd);",
      "STORE T INTO [Sales.qvd] (qvd);",
    ].join("\n");

    it("attributes mFidelity tables to their basename case-insensitively; store rows share the tally", () => {
      const rows = computeJobQvdIndexRows({
        conversionReport: report({
          loadScript: script,
          placeholder: 3, // job-level total: includes a non-qvd placeholder too
          fidelityTables: [
            { tableName: "S1", fidelity: "placeholder", sourceKind: "qvd", qvdBasename: "SALES.QVD" },
            { tableName: "S2", fidelity: "placeholder", sourceKind: "qvd", qvdBasename: "sales.qvd" },
            { tableName: "S3", fidelity: "real", sourceKind: "qvd", qvdBasename: "Sales.qvd" },
            { tableName: "R1", fidelity: "manual_review", sourceKind: "qvd", qvdBasename: "Regions.qvd" },
            { tableName: "X", fidelity: "placeholder", sourceKind: "sql_server" }, // no qvdBasename
          ],
        }),
        sourceFileName: null,
      });
      const byKey = new Map(rows.map((r) => [`${r.relation}:${r.basenameLower}`, r]));
      expect(byKey.get("ref:sales.qvd")).toMatchObject({
        qvdTableCount: 3,
        qvdRealCount: 1,
        qvdPlaceholderCount: 2,
        placeholderCount: 3, // job-level total untouched
      });
      expect(byKey.get("ref:regions.qvd")).toMatchObject({
        qvdTableCount: 1,
        qvdRealCount: 0,
        qvdPlaceholderCount: 0, // manual_review is neither real nor placeholder
      });
      expect(byKey.get("store:sales.qvd")).toMatchObject({
        qvdTableCount: 3,
        qvdPlaceholderCount: 2,
      });
    });

    it("attributes counts to the scriptless bare-upload fallback row", () => {
      const rows = computeJobQvdIndexRows({
        conversionReport: report({
          placeholder: 1,
          fidelityTables: [
            { tableName: "T", fidelity: "placeholder", sourceKind: "qvd", qvdBasename: "CustomerMaster.qvd" },
          ],
        }),
        sourceFileName: "uploads/CustomerMaster.QVD",
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        relation: "ref",
        basenameLower: "customermaster.qvd",
        qvdTableCount: 1,
        qvdPlaceholderCount: 1,
      });
    });

    it("tolerates junk table shapes without failing the write", () => {
      const rows = computeJobQvdIndexRows({
        conversionReport: report({
          loadScript: "LOAD * FROM [Ok.qvd] (qvd);",
          placeholder: 0,
          fidelityTables: [
            { qvdBasename: 42, fidelity: "placeholder" }, // non-string basename
            { qvdBasename: "   ", fidelity: "placeholder" }, // blank
            null as unknown as Record<string, unknown>, // null row
            { qvdBasename: "Ok.qvd", fidelity: "weird" }, // unknown fidelity → table only
          ],
        }),
        sourceFileName: null,
      });
      expect(rows[0]).toMatchObject({
        basenameLower: "ok.qvd",
        qvdTableCount: 1,
        qvdRealCount: 0,
        qvdPlaceholderCount: 0,
      });
    });

    it("counts tables for basenames the script never mentions only when a ref row exists", () => {
      // A fidelity row whose basename has NO index row simply doesn't surface —
      // the rollup universe is the ref rows, never the fidelity list alone.
      const rows = computeJobQvdIndexRows({
        conversionReport: report({
          loadScript: "LOAD * FROM [Present.qvd] (qvd);",
          placeholder: 1,
          fidelityTables: [
            { tableName: "G", fidelity: "placeholder", sourceKind: "qvd", qvdBasename: "Ghost.qvd" },
          ],
        }),
        sourceFileName: null,
      });
      expect(rows.map((r) => r.basenameLower)).toEqual(["present.qvd"]);
      expect(rows[0].qvdTableCount).toBe(0);
    });

    // DELIBERATELY-LEGACY FIXTURES (Task #406): the pre-#388 report shape —
    // qvd-kind rows with NO qvdBasename — no longer occurs on any live seed
    // path (modern conversions always stamp it, and the demo sample apps are
    // locked to the stamped shape by sampleQlikApps.test.ts). These fixtures
    // are the intentional, sole remaining exercise of the single-file
    // fallback, kept for installs whose persisted reports predate #388.
    describe("legacy reports without qvdBasename (single-file fallback)", () => {
      it("folds unattributed qvd-kind rows into the job's ONLY referenced file", () => {
        // Pre-#388 report shape: qvd rows carry no qvdBasename at all.
        const rows = computeJobQvdIndexRows({
          conversionReport: report({
            loadScript: "LOAD * FROM [lib://data/CardiologyEncounters.qvd] (qvd);",
            placeholder: 1,
            fidelityTables: [
              { tableName: "Inline", fidelity: "real", sourceKind: "inline" },
              { tableName: "Enc", fidelity: "placeholder", sourceKind: "qvd" },
            ],
          }),
          sourceFileName: null,
        });
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          basenameLower: "cardiologyencounters.qvd",
          qvdTableCount: 1, // the inline row never counts
          qvdRealCount: 0,
          qvdPlaceholderCount: 1,
        });
      });

      it("accepts the qvd_file kind spelling; other kinds never count", () => {
        const rows = computeJobQvdIndexRows({
          conversionReport: report({
            loadScript: "LOAD * FROM [One.qvd] (qvd);",
            placeholder: 2,
            fidelityTables: [
              { tableName: "A", fidelity: "real", sourceKind: "qvd_file" },
              { tableName: "B", fidelity: "placeholder", sourceKind: "sql_server" },
            ],
          }),
          sourceFileName: null,
        });
        expect(rows[0]).toMatchObject({
          basenameLower: "one.qvd",
          qvdTableCount: 1,
          qvdRealCount: 1,
          qvdPlaceholderCount: 0,
        });
      });

      it("leaves counts at 0 when two or more files are referenced (never guesses)", () => {
        const rows = computeJobQvdIndexRows({
          conversionReport: report({
            loadScript: "LOAD * FROM [A.qvd] (qvd);\nLOAD * FROM [B.qvd] (qvd);",
            placeholder: 2,
            fidelityTables: [
              { tableName: "T1", fidelity: "placeholder", sourceKind: "qvd" },
              { tableName: "T2", fidelity: "placeholder", sourceKind: "qvd" },
            ],
          }),
          sourceFileName: null,
        });
        for (const r of rows) {
          expect(r.qvdTableCount).toBe(0);
          expect(r.qvdPlaceholderCount).toBe(0);
        }
      });

      it("never folds into a file the script only WRITES (store-only target)", () => {
        // A script whose only indexed file is a STORE target: the fallback
        // must not claim the unattributed LOAD row belongs to it — mapping
        // that file in the registry would not unlock the table.
        const rows = computeJobQvdIndexRows({
          conversionReport: report({
            loadScript: "STORE T INTO [Output.qvd] (qvd);",
            placeholder: 1,
            fidelityTables: [
              { tableName: "T", fidelity: "placeholder", sourceKind: "qvd" },
            ],
          }),
          sourceFileName: null,
        });
        const store = rows.find((r) => r.relation === "store");
        expect(store).toMatchObject({
          basenameLower: "output.qvd",
          qvdTableCount: 0,
          qvdPlaceholderCount: 0,
        });
        // The touched-universe ref row exists but stays unclaimed too.
        const ref = rows.find((r) => r.relation === "ref");
        expect(ref?.qvdTableCount ?? 0).toBe(0);
      });

      it("still folds for the self-feed pattern (STORE and LOAD of the same file)", () => {
        const rows = computeJobQvdIndexRows({
          conversionReport: report({
            loadScript: "STORE T INTO [Cache.qvd] (qvd);\nLOAD * FROM [Cache.qvd] (qvd);",
            placeholder: 1,
            fidelityTables: [
              { tableName: "T", fidelity: "placeholder", sourceKind: "qvd" },
            ],
          }),
          sourceFileName: null,
        });
        const ref = rows.find((r) => r.relation === "ref");
        expect(ref).toMatchObject({
          basenameLower: "cache.qvd",
          qvdTableCount: 1,
          qvdPlaceholderCount: 1,
        });
      });

      it("attributes unattributed rows to the scriptless bare-upload fallback file", () => {
        const rows = computeJobQvdIndexRows({
          conversionReport: report({
            placeholder: 1,
            fidelityTables: [
              { tableName: "T", fidelity: "placeholder", sourceKind: "qvd" },
            ],
          }),
          sourceFileName: "uploads/CustomerMaster.QVD",
        });
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          basenameLower: "customermaster.qvd",
          qvdTableCount: 1,
          qvdPlaceholderCount: 1,
        });
      });

      it("sums the fallback on top of explicitly attributed rows for the same file", () => {
        const rows = computeJobQvdIndexRows({
          conversionReport: report({
            loadScript: "LOAD * FROM [Sales.qvd] (qvd);",
            placeholder: 1,
            fidelityTables: [
              { tableName: "S1", fidelity: "real", sourceKind: "qvd", qvdBasename: "Sales.qvd" },
              { tableName: "S2", fidelity: "placeholder", sourceKind: "qvd" }, // legacy row
            ],
          }),
          sourceFileName: null,
        });
        expect(rows[0]).toMatchObject({
          basenameLower: "sales.qvd",
          qvdTableCount: 2,
          qvdRealCount: 1,
          qvdPlaceholderCount: 1,
        });
      });
    });
  });

  // Task #412 — collision evidence riding the index rows.
  describe("collision evidence capture", () => {
    it("attaches script directories to ref rows and store dirs to store rows", () => {
      const script = [
        "LOAD * FROM [lib://finance/Sales.qvd] (qvd);",
        "LOAD * FROM [lib://marketing/Sales.qvd] (qvd);",
        "STORE T INTO [out/Result.qvd] (qvd);",
      ].join("\n");
      const rows = computeJobQvdIndexRows({
        conversionReport: report({ loadScript: script, placeholder: 0 }),
        sourceFileName: null,
      });
      const sales = rows.find((r) => r.relation === "ref" && r.basenameLower === "sales.qvd")!;
      expect(sales.dirPaths).toEqual(["lib://finance", "lib://marketing"]);
      // Content facts never ride script rows — the job's source hash is the
      // APP file, not any one QVD.
      expect(sales.contentSha256).toBeNull();
      expect(sales.qvdTableName).toBeNull();
      const store = rows.find((r) => r.relation === "store")!;
      expect(store.basename).toBe("Result.qvd");
      expect(store.dirPaths).toEqual(["out"]);
    });

    it("stamps content facts on the scriptless upload fallback row", () => {
      const base = report({ placeholder: 0 }) as Record<string, unknown>;
      const conversionReport = {
        ...base,
        qvdMetadata: { tableName: "Customers", sourceSha256: "A".repeat(64) },
      };
      const rows = computeJobQvdIndexRows({
        conversionReport,
        sourceFileName: "uploads/CustomerMaster.qvd",
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        relation: "ref",
        contentSha256: "a".repeat(64), // normalized to lowercase
        qvdTableName: "Customers",
        dirPaths: [], // the upload's storage path is not script evidence
      });
    });

    it("refuses malformed hashes and the 'Unknown' parser fallback name", () => {
      const base = report({ placeholder: 0 }) as Record<string, unknown>;
      const conversionReport = {
        ...base,
        qvdMetadata: { tableName: "unKNOWN", sourceSha256: "zz".repeat(32) },
      };
      const rows = computeJobQvdIndexRows({
        conversionReport,
        sourceFileName: "uploads/CustomerMaster.qvd",
      });
      expect(rows[0]).toMatchObject({ contentSha256: null, qvdTableName: null });
    });

    it("never attaches content facts when a load script exists", () => {
      const base = report({
        loadScript: "LOAD * FROM [Other.qvd] (qvd);",
        placeholder: 0,
      }) as { qvdMetadata: Record<string, unknown> };
      base.qvdMetadata.sourceSha256 = "b".repeat(64);
      const rows = computeJobQvdIndexRows({
        conversionReport: base,
        sourceFileName: "Self.qvd",
      });
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.contentSha256).toBeNull();
        expect(row.qvdTableName).toBeNull();
      }
    });
  });

  it("accepts the stored JSON string form (backfill path)", () => {
    const rows = computeJobQvdIndexRows({
      conversionReport: JSON.stringify(
        report({ loadScript: "STORE S INTO [Out.qvd] (qvd);", placeholder: 1 }),
      ),
      sourceFileName: null,
    });
    expect(rows.map((r) => `${r.relation}:${r.basename}`).sort()).toEqual([
      "ref:Out.qvd",
      "store:Out.qvd",
    ]);
  });
});

describe("computeJobQvdIndexRows — reviewer-added refs (Task #449)", () => {
  it("appends confirmed manual refs after scan rows; dupes of scanned names are no-ops", () => {
    const rows = computeJobQvdIndexRows({
      conversionReport: report({
        loadScript: "LOAD A FROM [lib://X/Scanned.qvd] (qvd);",
        placeholder: 0,
      }),
      sourceFileName: null,
      manualRefs: [
        { basename: "Missed.qvd", dirPaths: ["lib://Extracts"] },
        // Same basename as the scanned row (case-insensitive): must NOT
        // produce a second row or overwrite the scan's dir evidence.
        { basename: "SCANNED.qvd", dirPaths: ["lib://Elsewhere"] },
      ],
    });
    const refs = rows.filter((r) => r.relation === "ref");
    expect(refs.map((r) => r.basename)).toEqual(["Scanned.qvd", "Missed.qvd"]);
    expect(refs[0].dirPaths).toEqual(["lib://X"]);
    expect(refs[1].dirPaths).toEqual(["lib://Extracts"]);
  });

  it("ignores manualRefs when the job has no load script", () => {
    const rows = computeJobQvdIndexRows({
      conversionReport: report({ placeholder: 0 }),
      sourceFileName: null,
      manualRefs: [{ basename: "Missed.qvd", dirPaths: [] }],
    });
    expect(rows).toEqual([]);
  });
});
