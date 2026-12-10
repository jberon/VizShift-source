/**
 * Pure-QVD conversion honesty (#311/#312).
 *
 * A bare .qvd upload has no load script, so historically the emitter
 * machinery never ran for it — the PBIX got a silent empty Table.FromRows
 * shell, the QVD Source Registry was never consulted, and the report
 * claimed zero warnings. These tests lock the fix: a synthesized
 * `<Table>: LOAD * FROM [file] (qvd);` statement flows through the SAME
 * emitter path as app files, so a registry mapping binds real upstream M
 * and the fallback is the DISCLOSED `qvd_requires_upstream_conversion`
 * placeholder — never a silent shell.
 */
import { describe, it, expect, vi } from "vitest";
import JSZip from "jszip";
import {
  synthesizeQvdStatement,
  buildPartitionM,
  analyzeStatementsFidelity,
  analyzeLoadScriptFidelity,
  generatePBIXFile,
} from "./conversion";
import {
  createParameterRegistry,
  type QvdRegistryLookup,
  type QvdRegistryHit,
} from "./services/powerQueryEmitter";

vi.mock("./index", () => ({ log: vi.fn() }));

const FIELDS = [
  { targetField: "EncounterID", targetType: "int64" },
  { targetField: "AdmitDate", targetType: "dateTime" },
];

const sqlServerLookup: QvdRegistryLookup = (qvdPath) =>
  qvdPath.toLowerCase().includes("encounter_facts")
    ? ({
        upstreamKind: "sql_server",
        upstreamConfig: {
          server: "sqlprod01.example.org",
          database: "ClinicalDW",
          schema: "dbo",
          table: "EncounterFacts",
        },
      } as QvdRegistryHit)
    : null;

describe("synthesizeQvdStatement", () => {
  it("produces a parseable selectAll QVD statement that discloses its synthetic origin", () => {
    const stmt = synthesizeQvdStatement("EncounterFacts", "encounter_facts.qvd");
    expect(stmt.tableName).toBe("EncounterFacts");
    expect(stmt.source.kind).toBe("qvd");
    expect(stmt.source.filePath).toBe("encounter_facts.qvd");
    expect(stmt.source.raw).toContain("(qvd)");
    expect(stmt.fields).toEqual([]);
    expect(stmt.selectAll).toBe(true);
    expect(stmt.isParseable).toBe(true);
    expect(stmt.rawScript).toContain("LOAD * FROM [encounter_facts.qvd] (qvd)");
    expect(stmt.rawScript).toContain("synthesized");
  });
});

describe("buildPartitionM — pure-QVD synthetic path", () => {
  it("emits the DISCLOSED placeholder (not the silent Table.FromRows shell) when no registry mapping exists", () => {
    const stmt = synthesizeQvdStatement("EncounterFacts", "encounter_facts.qvd");
    const out = buildPartitionM(
      "EncounterFacts",
      FIELDS,
      undefined,
      createParameterRegistry(),
      undefined,
      undefined,
      stmt,
    );
    expect(out.fidelity).toBe("placeholder");
    expect(out.reason).toBe("qvd_requires_upstream_conversion");
    // The honest comment travels INSIDE the emitted M.
    expect(out.m).toContain("no native QVD reader");
    expect(out.m).not.toContain("Table.FromRows");
    // Bound to a file-path parameter the analyst can re-point.
    expect(out.parametersUsed.length).toBeGreaterThan(0);
  });

  it("emits REAL connector-bound M when the QVD Source Registry maps the file", () => {
    const stmt = synthesizeQvdStatement("EncounterFacts", "encounter_facts.qvd");
    const out = buildPartitionM(
      "EncounterFacts",
      FIELDS,
      undefined,
      createParameterRegistry(),
      sqlServerLookup,
      undefined,
      stmt,
    );
    expect(out.fidelity).toBe("real");
    expect(out.reason).toBe("qvd_registry_sql_server");
    expect(out.m).toContain("Sql.Database");
    expect(out.m).toContain("ClinicalDW");
    expect(out.m).not.toContain("Table.FromRows");
  });

  it("keeps the legacy typed shell when there is no script AND no synthetic statement (seed/empty-report edge)", () => {
    const out = buildPartitionM(
      "SeedTable",
      FIELDS,
      undefined,
      createParameterRegistry(),
    );
    expect(out.fidelity).toBe("placeholder");
    expect(out.reason).toBe("no_load_script_supplied");
    expect(out.m).toContain("Table.FromRows");
  });
});

describe("analyzeStatementsFidelity — pure-QVD report stamping", () => {
  it("discloses a placeholder table + manual-completion data source with no registry mapping", () => {
    const stmt = synthesizeQvdStatement("EncounterFacts", "encounter_facts.qvd");
    const summary = analyzeStatementsFidelity([stmt]);
    expect(summary.counts).toEqual({ real: 0, placeholder: 1, manualReview: 0 });
    expect(summary.tables).toHaveLength(1);
    expect(summary.tables[0].tableName).toBe("EncounterFacts");
    expect(summary.tables[0].fidelity).toBe("placeholder");
    expect(summary.tables[0].reason).toBe("qvd_requires_upstream_conversion");
    expect(summary.tables[0].sourceKind).toMatch(/qvd/);
    expect(summary.dataSources).toHaveLength(1);
    expect(summary.dataSources[0].requiresManualCompletion).toBe(true);
  });

  it("reports a REAL source when the registry maps the QVD", () => {
    const stmt = synthesizeQvdStatement("EncounterFacts", "encounter_facts.qvd");
    const summary = analyzeStatementsFidelity([stmt], sqlServerLookup);
    expect(summary.counts).toEqual({ real: 1, placeholder: 0, manualReview: 0 });
    expect(summary.tables[0].fidelity).toBe("real");
  });

  it("analyzeLoadScriptFidelity still returns the empty summary for a missing script (refactor regression)", () => {
    expect(analyzeLoadScriptFidelity(undefined)).toEqual({
      tables: [],
      dataSources: [],
      counts: { real: 0, placeholder: 0, manualReview: 0 },
    });
    expect(analyzeLoadScriptFidelity("   ")).toEqual({
      tables: [],
      dataSources: [],
      counts: { real: 0, placeholder: 0, manualReview: 0 },
    });
  });
});

describe("whitespace-only persisted load script (report/PBIX parity — architect regression)", () => {
  // The worker stamps pure-QVD mFidelity whenever the script is BLANK
  // (trim-empty), but generatePBIXFile once gated the synthetic statement on
  // truthiness alone — a legacy report row persisting "   " would disclose a
  // placeholder in the report while the regenerated PBIX silently fell back
  // to the legacy Table.FromRows shell. These tests pin the two surfaces to
  // the same trim-aware predicate.
  const mkPureQvdJob = (loadScript?: string) =>
    ({
      id: "pq-ws-job",
      name: "EncounterFacts",
      status: "completed" as const,
      userId: "u",
      sourceFileName: "encounter_facts.qvd",
      sourceFile: "encounter_facts.qvd",
      sourceType: "qvd" as const,
      targetFormat: "pbix" as const,
      conversionReport: {
        qvdMetadata: {
          tableName: "EncounterFacts",
          expressions: [],
          ...(loadScript !== undefined ? { loadScript } : {}),
        },
        dataTypeMapping: [
          {
            targetField: "EncounterID",
            targetType: "Int64",
            sourceField: "EncounterID",
            sourceType: "INTEGER",
          },
          {
            targetField: "AdmitDate",
            targetType: "DateTime",
            sourceField: "AdmitDate",
            sourceType: "TIMESTAMP",
          },
        ],
      },
      createdAt: new Date(),
      updatedAt: new Date(),
      progress: 100,
      errorMessage: null,
      targetFile: null,
    }) as unknown as Parameters<typeof generatePBIXFile>[0];

  async function partitionExpression(buf: Buffer): Promise<string> {
    const zip = await JSZip.loadAsync(buf);
    const dms = JSON.parse(await zip.file("DataModelSchema")!.async("string")) as {
      model: {
        tables: Array<{
          name: string;
          partitions: Array<{ source: { expression: string | string[] } }>;
        }>;
      };
    };
    const table = dms.model.tables.find((t) => t.name === "EncounterFacts");
    expect(table).toBeDefined();
    const expr = table!.partitions[0].source.expression;
    return Array.isArray(expr) ? expr.join("\n") : expr;
  }

  it('a "   " script still takes the synthetic path: disclosed placeholder, never the silent shell', async () => {
    const buf = await generatePBIXFile(mkPureQvdJob("   "));
    const m = await partitionExpression(buf);
    expect(m).toMatch(/no native QVD reader/i);
    expect(m).not.toContain("Table.FromRows");
  });

  it('a "   " script still binds registry-mapped upstream M on regeneration', async () => {
    const buf = await generatePBIXFile(mkPureQvdJob("   "), undefined, sqlServerLookup);
    const m = await partitionExpression(buf);
    expect(m).toContain("Sql.Database");
    expect(m).not.toContain("Table.FromRows");
    expect(m).not.toMatch(/no native QVD reader/i);
  });

  it("a genuinely absent script behaves identically (baseline)", async () => {
    const buf = await generatePBIXFile(mkPureQvdJob(undefined));
    const m = await partitionExpression(buf);
    expect(m).toMatch(/no native QVD reader/i);
    expect(m).not.toContain("Table.FromRows");
  });

  it("a REAL script is untouched by the synthetic gate (app-path regression)", async () => {
    const job = mkPureQvdJob(
      "EncounterFacts:\nLOAD EncounterID, AdmitDate FROM [lib://Files/enc.csv] (txt, embedded labels);",
    );
    const buf = await generatePBIXFile(job);
    const m = await partitionExpression(buf);
    expect(m).toContain("Csv.Document");
    expect(m).not.toMatch(/no native QVD reader/i);
  });
});

describe("Task #388 — provenance stamping + standalone/in-app parity", () => {
  const SCRIPT = `EncounterFacts:\nLOAD * FROM [lib://QVDs/encounter_facts.qvd] (qvd);`;

  it("stamps standalone_upload provenance + qvdBasename on the synthetic path", () => {
    const stmt = synthesizeQvdStatement("EncounterFacts", "encounter_facts.qvd");
    const summary = analyzeStatementsFidelity([stmt], undefined, undefined, {
      provenance: "standalone_upload",
    });
    expect(summary.tables[0].provenance).toBe("standalone_upload");
    expect(summary.tables[0].qvdBasename).toBe("encounter_facts.qvd");
  });

  it("stamps in_app_load provenance on script-derived statements", () => {
    const summary = analyzeLoadScriptFidelity(SCRIPT);
    expect(summary.tables.length).toBeGreaterThan(0);
    for (const t of summary.tables) {
      expect(t.provenance).toBe("in_app_load");
    }
  });

  it("leaves provenance absent when the caller does not declare one (older callers)", () => {
    const stmt = synthesizeQvdStatement("T", "t.qvd");
    const summary = analyzeStatementsFidelity([stmt]);
    expect(summary.tables[0].provenance).toBeUndefined();
  });

  it("parity: the same QVD lands identically standalone vs in-app apart from provenance", () => {
    const standalone = analyzeStatementsFidelity(
      [synthesizeQvdStatement("EncounterFacts", "encounter_facts.qvd")],
      undefined,
      undefined,
      { provenance: "standalone_upload" },
    ).tables[0];
    const embedded = analyzeLoadScriptFidelity(SCRIPT).tables[0];
    expect(embedded).toBeDefined();
    expect(standalone.fidelity).toBe(embedded.fidelity);
    expect(standalone.reason).toBe(embedded.reason);
    expect(standalone.qvdBasename).toBe(embedded.qvdBasename);
    expect(standalone.provenance).toBe("standalone_upload");
    expect(embedded.provenance).toBe("in_app_load");
  });

  it("parity: a registry mapping binds REAL upstream on both paths", () => {
    const standalone = analyzeStatementsFidelity(
      [synthesizeQvdStatement("EncounterFacts", "encounter_facts.qvd")],
      sqlServerLookup,
      undefined,
      { provenance: "standalone_upload" },
    ).tables[0];
    const embedded = analyzeLoadScriptFidelity(SCRIPT, sqlServerLookup).tables[0];
    expect(standalone.fidelity).toBe("real");
    expect(embedded.fidelity).toBe("real");
  });
});
