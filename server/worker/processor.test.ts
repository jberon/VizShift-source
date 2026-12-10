import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../storage", () => {
  const storage: any = {
    getConversionJob: vi.fn(),
    updateConversionJob: vi.fn(),
    updateOwnedJob: vi.fn(),
    heartbeatJob: vi.fn(),
    createAuditLog: vi.fn(),
    createDataMappings: vi.fn(),
    replaceDataMappingsForJob: vi.fn(async (_jobId: any, m: any) => m ?? []),
    getDataMappings: vi.fn(async () => []),
    getExpressionsByJob: vi.fn(async () => []),
    completeConversionJobWithSuite: vi.fn(async (args: any) => ({
      job: { id: args.jobId },
      deletedAutoRules: 0,
      createdAutoRules: args.autoRules?.length ?? 0,
    })),
  };
  storage.runConversionAttemptMutation = vi.fn(async (args: any) => {
    const result = await args.mutate(storage);
    for (const audit of args.buildAudits?.(result) ?? []) {
      await storage.createAuditLog(audit);
    }
    return result;
  });
  storage.runCompletedConversionMutation = vi.fn(async (args: any) => {
    const result = await args.mutate(storage);
    for (const audit of args.buildAudits?.(result) ?? []) {
      await storage.createAuditLog(audit);
    }
    return result;
  });
  storage.updateOwnedJobWithAudit = vi.fn(async (args: any) => {
    const updated = await storage.updateOwnedJob(
      args.jobId,
      args.workerId,
      args.updates,
      args.expectedGeneration,
    );
    if (updated) await storage.createAuditLog(args.audit);
    return updated;
  });
  return { storage };
});
vi.mock("../conversion", () => ({
  parseQVDFile: vi.fn(async () => ({
    tableName: "t", creator: "c", creationTime: "2026-01-01",
    recordCount: 10, fieldCount: 2,
    fields: [{
      name: "a",
      type: "TEXT",
      offset: 0,
      length: 0,
      sourceTypeMapping: {
        rawSourceType: "TEXT",
        canonicalType: "TEXT",
        physicalPowerBIType: "Text",
        status: "known",
        reason: "explicit_text_display_type",
      },
    }],
    expressions: [],
  })),
  // Task #131 — worker now calls generatePBIXFile as a mandatory
  // round-trip validation gate before completion. Default mock
  // returns an empty buffer (validation passes); individual tests
  // can `mockRejectedValueOnce` to exercise the fail-closed path.
  generatePBIXFile: vi.fn(async () => Buffer.alloc(0)),
  analyzeLoadScriptFidelity: vi.fn(() => null),
  linkDiscoveredDataSourcesToJob: vi.fn(async () => undefined),
  // Task #294 — the processor both throws and instanceof-checks
  // QvdParseError for the bounded-head `header_too_large` path; mirror
  // the real class shape (reason + message).
  QvdParseError: class QvdParseError extends Error {
    constructor(public reason: string, message: string) {
      super(message);
      this.name = "QvdParseError";
    }
  },
}));
vi.mock("../expressionTranslator", () => ({
  translateQlikToDAX: vi.fn(() => ({ translated: "", confidence: "high", warnings: [], type: "measure" })),
  extractReasonKeys: vi.fn(() => []),
  MANUAL_REVIEW_REASON_KEYS: new Set(["set_p_e_function", "set_alternate_state", "set_algebra", "set_wildcard"]),
}));
vi.mock("../storage-adapter", () => {
  // Task #294: ONE shared adapter instance — the processor now calls
  // getStorageAdapter() twice per storage-backed load (envelope probe in
  // planSourceLoad + the actual read in loadSourceBuffer), so tests must
  // assert against a stable object rather than mock.results[N].
  const sharedAdapter = {
    readObject: vi.fn(async () => Buffer.from("hello")),
    readObjectStream: vi.fn(),
    putBuffer: vi.fn(async () => ({ objectPath: "/objects/uploads/generated-pbix" })),
    deleteObject: vi.fn(async () => undefined),
    // Default: unencrypted legacy blob (no envelope sidecar).
    getEnvelopeMetadata: vi.fn(async () => null),
  };
  return { getStorageAdapter: vi.fn(() => sharedAdapter) };
});
vi.mock("../index", () => ({ log: vi.fn() }));
vi.mock("../services/qvdRegistryLookup", () => ({
  buildQvdLookup: vi.fn(async () => () => undefined),
}));
vi.mock("../services/qvdMaterializedRegistry", () => ({
  buildMaterializedQvdLookup: vi.fn(async () => null),
}));
vi.mock("../services/qvdProvenance", () => ({
  enrichQvdPlaceholderGuidance: vi.fn(async () => 0),
}));

import { Readable } from "node:stream";
import { ConversionLeaseLostError, runConversion, planSourceLoad } from "./processor";
import { workerConfig } from "../config";
import { storage } from "../storage";
import { getStorageAdapter } from "../storage-adapter";

/** The single shared adapter instance built by the storage-adapter mock. */
const sharedAdapter = (getStorageAdapter as any)() as {
  readObject: ReturnType<typeof vi.fn>;
  readObjectStream: ReturnType<typeof vi.fn>;
  getEnvelopeMetadata: ReturnType<typeof vi.fn>;
};

describe("Task #304 — planSourceLoad unknown-size admission cost", () => {
  const FLOOR = workerConfig.unknownSizeFullReadCostBytes;

  it("charges the floor ×2 for an unknown-size ENCRYPTED object blob (was 0)", async () => {
    sharedAdapter.getEnvelopeMetadata.mockResolvedValueOnce({ alg: "aes-256-gcm" });
    const plan = await planSourceLoad({
      id: "j1", sourceFilePath: "/objects/uploads/a.qvf", sourceFileSize: null, sourceFileType: "qvf",
    } as any);
    expect(plan).toEqual({ cost: FLOOR * 2, mode: "full" });
  });

  it("charges the floor for an unknown-size unencrypted non-QVD object blob", async () => {
    // default getEnvelopeMetadata mock → null (unencrypted)
    const plan = await planSourceLoad({
      id: "j2", sourceFilePath: "/objects/uploads/b.qvw", sourceFileSize: 0, sourceFileType: "qvw",
    } as any);
    expect(plan).toEqual({ cost: FLOOR, mode: "full" });
  });

  it("stats the exact size for an unknown-size local-disk path", async () => {
    const { writeFileSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const p = join(tmpdir(), `plan_src_${process.pid}.qvf`);
    writeFileSync(p, Buffer.alloc(1234));
    try {
      const plan = await planSourceLoad({
        id: "j3", sourceFilePath: p, sourceFileSize: null, sourceFileType: "qvf",
      } as any);
      expect(plan).toEqual({ cost: 1234, mode: "full" });
    } finally {
      rmSync(p, { force: true });
    }
  });

  it("falls back to the floor when the local-disk stat fails", async () => {
    const plan = await planSourceLoad({
      id: "j4", sourceFilePath: "/definitely/not/a/file.qvf", sourceFileSize: 0, sourceFileType: "qvf",
    } as any);
    expect(plan).toEqual({ cost: FLOOR, mode: "full" });
  });

  it("keeps known-size behavior unchanged (encrypted 2×, bounded-head floor for size-0 QVD)", async () => {
    sharedAdapter.getEnvelopeMetadata.mockResolvedValueOnce({ alg: "aes-256-gcm" });
    const enc = await planSourceLoad({
      id: "j5", sourceFilePath: "/objects/uploads/c.qvf", sourceFileSize: 100, sourceFileType: "qvf",
    } as any);
    expect(enc).toEqual({ cost: 200, mode: "full" });

    const qvd = await planSourceLoad({
      id: "j6", sourceFilePath: "/objects/uploads/d.qvd", sourceFileSize: 0, sourceFileType: "qvd",
    } as any);
    expect(qvd).toEqual({ cost: workerConfig.qvdHeaderMaxBytes, mode: "bounded-head" });
  });
});

describe("runConversion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (storage.getConversionJob as any).mockResolvedValue({
      id: "job-1", name: "n", sourceFilePath: "/objects/uploads/00000000-0000-0000-0000-000000000000",
      attemptGeneration: 9,
    });
    (storage.updateOwnedJob as any).mockResolvedValue({ id: "job-1" });
    (storage.heartbeatJob as any).mockResolvedValue(true);
  });

  it("loads buffer from storage adapter when no buffer is passed", async () => {
    await runConversion("job-1", null);
    expect(sharedAdapter.readObject).toHaveBeenCalledWith("/objects/uploads/00000000-0000-0000-0000-000000000000");
  });

  it("transitions job through parsing -> converting -> generating -> completed", async () => {
    await runConversion("job-1", Buffer.from("data"));
    // Phases parsing/converting/generating go through unguarded path in
    // inline mode (no workerId). Completion is now atomic via
    // `completeConversionJobWithSuite` per Task #14.
    const calls = (storage.updateConversionJob as any).mock.calls.map((c: any[]) => c[1]?.status).filter(Boolean);
    expect(calls).toEqual(["parsing", "converting", "generating"]);
    expect(storage.completeConversionJobWithSuite).toHaveBeenCalledTimes(1);
    const arg = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    expect(arg.updates.status).toBe("completed");
  });

  it("logs audit events for started + completed (atomic completion path)", async () => {
    await runConversion("job-1", Buffer.from("data"));
    // `conversion_started` still goes through createAuditLog (pre-tx).
    const startedActions = (storage.createAuditLog as any).mock.calls.map((c: any[]) => c[0].action);
    expect(startedActions).toContain("conversion_started");
    // `conversion_completed` + `validation_suite_generated` are now bundled
    // into the atomic completion call's `audits[]` so they commit with
    // status=completed in a single SQL Server transaction.
    const completionAudits =
      (storage.completeConversionJobWithSuite as any).mock.calls[0][0].audits.map(
        (a: any) => a.action,
      );
    expect(completionAudits).toEqual(["conversion_completed", "validation_suite_generated"]);
  });

  it("emits a measure-derived aggregation rule per generated measure on first completion (Task #14 baseline)", async () => {
    // Inject two parsed Qlik expressions so the worker translates them
    // and threads the resulting in-memory Expression rows into the
    // generator. This guards the validator's blocking finding: the
    // baseline auto-suite at completion time MUST include one
    // aggregation rule per generated measure (not only mapping/fact-
    // table rules). Asserting against the in-memory call argument means
    // the test does not depend on getExpressionsByJob being populated.
    const { parseQVDFile } = await import("../conversion");
    const { translateQlikToDAX } = await import("../expressionTranslator");
    (parseQVDFile as any).mockResolvedValueOnce({
      tableName: "Sales", creator: "c", creationTime: "2026-01-01",
      recordCount: 10, fieldCount: 1,
      fields: [{ name: "Region", type: "TEXT", offset: 0, length: 0 }],
      expressions: [
        { name: "TotalSales", expression: "Sum(Sales)" },
        { name: "AvgPrice", expression: "Avg(Price)" },
      ],
    });
    (translateQlikToDAX as any)
      .mockReturnValueOnce({ translated: "SUM(Sales[Amount])", confidence: "high", warnings: [], type: "measure" })
      .mockReturnValueOnce({ translated: "AVERAGE(Sales[Price])", confidence: "high", warnings: [], type: "measure" });

    await runConversion("job-1", Buffer.from("data"));

    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    const measureAggs = args.autoRules.filter(
      (r: any) => r.validationType === "aggregation"
        && (r.fieldName === "TotalSales" || r.fieldName === "AvgPrice"),
    );
    expect(measureAggs).toHaveLength(2);
    expect(measureAggs.find((r: any) => r.fieldName === "TotalSales")?.aggregationFunction).toBe("SUM");
    expect(measureAggs.find((r: any) => r.fieldName === "AvgPrice")?.aggregationFunction).toBe("AVG");
    expect(measureAggs.every((r: any) => r.source === "auto")).toBe(true);
  });

  it("aborts cleanly when atomic-completion guard fails (admin won the race)", async () => {
    (storage.completeConversionJobWithSuite as any).mockResolvedValueOnce(null);
    await expect(
      runConversion("job-1", Buffer.from("data"), {
        ipAddress: "w", userAgent: "wa", workerId: "worker-A",
        attemptGeneration: 9,
      }),
    ).rejects.toBeInstanceOf(ConversionLeaseLostError);
    // No "conversion_completed" / "validation_suite_generated" must leak as
    // separate audit rows when the atomic call returns null.
    const actions = (storage.createAuditLog as any).mock.calls.map((c: any[]) => c[0].action);
    expect(actions).not.toContain("conversion_completed");
    expect(actions).not.toContain("validation_suite_generated");
  });

  it("does NOT flip job to terminal 'failed' when atomic-completion transaction throws (T004 best-effort)", async () => {
    (storage.completeConversionJobWithSuite as any).mockRejectedValueOnce(
      new Error("deadlock: transaction (Process ID 53) was deadlocked"),
    );
    await runConversion("job-1", Buffer.from("data"), {
      ipAddress: "w", userAgent: "wa", workerId: "worker-A",
    });
    // No phaseUpdate(failed) — neither updateOwnedJob nor updateConversionJob
    // may have been called with status: "failed".
    const ownedFailed = (storage.updateOwnedJob as any).mock.calls.find(
      (c: any[]) => c[0]?.status === "failed",
    );
    const unownedFailed = (storage.updateConversionJob as any).mock.calls.find(
      (c: any[]) => c[1]?.status === "failed",
    );
    expect(ownedFailed).toBeUndefined();
    expect(unownedFailed).toBeUndefined();
    // No conversion_failed audit either — just the warn log; the reaper
    // requeues on lease expiry.
    const actions = (storage.createAuditLog as any).mock.calls.map((c: any[]) => c[0].action);
    expect(actions).not.toContain("conversion_failed");
    expect(actions).not.toContain("conversion_completed");
    expect(actions).not.toContain("validation_suite_generated");
  });

  it("marks job failed when parseQVDFile throws", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockRejectedValueOnce(new Error("bad qvd"));
    await runConversion("job-1", Buffer.from("data"));
    const failedCall = (storage.updateConversionJob as any).mock.calls.find(
      (c: any[]) => c[1]?.status === "failed",
    );
    expect(failedCall).toBeDefined();
    expect(failedCall[1].errorMessage).toBe("bad qvd");
  });

  // Task #131 — fail-closed worker validation gate. A throw from
  // generatePBIXFile that carries the `pbixValidationIssues` marker
  // (real round-trip failure under PBIX_RT_ENFORCE=enforce, the
  // production default) MUST flip the job to `failed` with a
  // conversion_failed audit row, and MUST NOT reach the
  // completeConversionJobWithSuite atomic completion helper.
  it("Task #131 — marks job failed and skips completion when generatePBIXFile throws pbixValidationIssues", async () => {
    const conv = await import("../conversion");
    const validationErr = Object.assign(
      new Error("PBIX round-trip validation failed: 2 issue(s)"),
      {
        pbixValidationIssues: [
          { severity: "error", code: "roundtrip_RT_PARTS_MISSING", message: "missing /Report/Layout" },
        ],
      },
    );
    (conv.generatePBIXFile as any).mockRejectedValueOnce(validationErr);
    await runConversion("job-1", Buffer.from("data"));
    // No completed row written.
    expect(storage.completeConversionJobWithSuite).not.toHaveBeenCalled();
    // Job marked failed via the outer-catch updateConversionJob path
    // with terminalReason='error'.
    const failedCall = (storage.updateConversionJob as any).mock.calls.find(
      (c: any[]) => c[1]?.status === "failed",
    );
    expect(failedCall).toBeDefined();
    expect(failedCall[1].errorMessage).toContain("PBIX round-trip validation failed");
    expect(failedCall[1].terminalReason).toBe("error");
    // conversion_failed audit row written, conversion_completed is NOT.
    const actions = (storage.createAuditLog as any).mock.calls.map((c: any[]) => c[0].action);
    expect(actions).toContain("conversion_failed");
    expect(actions).not.toContain("conversion_completed");
  });

  it("Task #57 — always stamps conversionReport.relationships when loadScript exists (even when zero detected)", async () => {
    // Single-table load script: detector returns zero relationships
    // (need 2+ tables to find any). Worker must still attach the
    // empty `relationships` block so the UI renders "no relationships
    // detected" instead of the misleading "no load script" empty state.
    const { parseQVDFile } = await import("../conversion");
    (parseQVDFile as any).mockResolvedValueOnce({
      tableName: "Sales", creator: "c", creationTime: "2026-01-01",
      recordCount: 10, fieldCount: 1,
      fields: [{ name: "Amount", type: "REAL", offset: 0, length: 0 }],
      expressions: [],
      loadScript: "Sales:\nLOAD Amount FROM [lib://Files/sales.csv] (txt, embedded labels);",
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    const rep = args.updates.conversionReport;
    expect(rep.relationships).toBeDefined();
    expect(rep.relationships.detected).toEqual([]);
    expect(rep.relationships.flagged).toEqual([]);
    expect(rep.relationships.counts).toEqual({ detected: 0, flagged: 0, requiresManualReview: 0 });
  });

  it("increments summary warnings once for load-script parser review evidence", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "Sales",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "Amount", type: "REAL", offset: 0, length: 0 }],
      expressions: [],
      loadScript: "Sales: LOAD Date(Floor(x)), Amount FROM sales.csv;",
    });
    (conv.analyzeLoadScriptFidelity as any).mockReturnValueOnce({
      tables: [{ tableName: "Sales", fidelity: "manual_review", sourceKind: "csv" }],
      dataSources: [],
      counts: { real: 0, placeholder: 0, manualReview: 1 },
      parserDiagnostics: [{ code: "expression_without_alias", message: "Alias required", tableName: "Sales" }],
      requiresManualReview: true,
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    expect(args.updates.conversionReport.summary.warningsCount).toBe(1);
  });

  it("Task #57 — stamps detected relationships when load script has a multi-table key match", async () => {
    const { parseQVDFile } = await import("../conversion");
    (parseQVDFile as any).mockResolvedValueOnce({
      tableName: "Sales", creator: "c", creationTime: "2026-01-01",
      recordCount: 10, fieldCount: 2,
      fields: [{ name: "Customer_ID", type: "INTEGER", offset: 0, length: 0 }],
      expressions: [],
      loadScript: `
Customers:
LOAD Customer_ID, Region FROM [lib://Files/customers.csv] (txt, embedded labels);
Sales:
LOAD Customer_ID, Amount FROM [lib://Files/sales.csv] (txt, embedded labels);
`,
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    const rep = args.updates.conversionReport;
    expect(rep.relationships.detected.length).toBeGreaterThan(0);
    expect(rep.relationships.detected[0].rule).toBe("key_naming_convention");
    expect(rep.relationships.counts.requiresManualReview).toBe(0);
  });

  it("stamps no false mapping edge and preserves relationship review evidence", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "MapA",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "K", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: `MapA: MAPPING LOAD K, V INLINE [K,V
1,x];
B: LOAD K FROM b.qvd;`,
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    const relationships = args.updates.conversionReport.relationships;
    expect(relationships.detected).toEqual([]);
    expect(relationships.counts.requiresManualReview).toBeGreaterThan(0);
    expect(relationships.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "semantic_load_unsupported", table: "MapA" }),
    ]));
  });

  it("stamps SQL projection diagnostics as relationship review evidence", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "A",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "CustomerKey", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: "LIB CONNECT TO 'Orders REST'; A: SQL SELECT SUM(x), x + y, z + v, customer_id CustomerKey FROM JSON (wrap on) \"root\"; B: LOAD CustomerKey, y, z FROM b.qvd;",
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    const relationships = args.updates.conversionReport.relationships;
    expect(relationships.counts.requiresManualReview).toBeGreaterThan(0);
    expect(relationships.detected.map((edge: any) => edge.fromColumn)).toEqual(["CustomerKey"]);
    expect(relationships.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", table: "A" }),
    ]));
  });

  it("does not stamp a fabricated COLLATE relationship and requires review", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "A",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "AOnly", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: `A: SQL SELECT name COLLATE Latin1_General_CI_AS, AOnly FROM SA;
B: SQL SELECT Latin1_General_CI_AS, BOnly FROM SB;
LIB CONNECT TO 'Orders REST';
R: SQL SELECT label COLLATE Rest_Collation, ROnly FROM JSON (wrap on) "root";
S: LOAD Rest_Collation, SOnly FROM s.qvd;`,
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    const relationships = args.updates.conversionReport.relationships;
    expect(relationships.detected).toEqual([]);
    expect(relationships.counts.requiresManualReview).toBeGreaterThan(0);
    expect(relationships.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "expression_without_alias", table: "A" }),
      expect.objectContaining({ code: "expression_without_alias", table: "R" }),
    ]));
  });

  it("stamps case-sensitive Qlik identity collisions as review evidence", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "A",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "K", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: "A: LOAD K FROM a.qvd; a: LOAD K, LowerOnly FROM b.qvd;",
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    const relationships = args.updates.conversionReport.relationships;
    expect(relationships.detected).toEqual([]);
    expect(relationships.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "powerbi_table_name_collision" }),
    ]));
  });

  it("reports case-variant automatic concatenation without a false table collision", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "A",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "K", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: "A: LOAD K FROM a.qvd; a: LOAD K FROM b.qvd;",
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    const relationships = args.updates.conversionReport.relationships;
    expect(relationships.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "automatic_concatenate_ambiguity", table: "a" }),
    ]));
    expect(relationships.diagnostics.some((item: any) => item.code === "powerbi_table_name_collision")).toBe(false);
  });

  it("preserves exact Unicode relationship endpoints at the report boundary", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "C",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "Ｋ", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: `
        A: LOAD [Ｋ], AOnly FROM a.qvd;
        B: LOAD K, BOnly FROM b.qvd;
        C: LOAD [Ｋ], COnly FROM c.qvd;
      `,
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    const relationships = args.updates.conversionReport.relationships;
    expect(relationships.detected).toEqual([
      expect.objectContaining({
        fromTable: "A",
        toTable: "C",
        fromColumn: "Ｋ",
        toColumn: "Ｋ",
      }),
    ]);
    expect(relationships.detected.some((edge: any) =>
      edge.fromColumn === "K" || edge.toColumn === "K"
    )).toBe(false);
  });

  it.each(["Ｔ", "é", "é"])(
    "reports V through exact bare Unicode CONCATENATE target %s",
    async (target) => {
      const conv = await import("../conversion");
      (conv.parseQVDFile as any).mockResolvedValueOnce({
        tableName: "C",
        creator: "c",
        creationTime: "2026-01-01",
        recordCount: 1,
        fieldCount: 1,
        fields: [{ name: "V", type: "TEXT", offset: 0, length: 0 }],
        expressions: [],
        loadScript: `
          ${target}: LOAD K FROM a.qvd;
          CONCATENATE (${target}) LOAD V FROM b.qvd;
          C: LOAD V, COnly FROM c.qvd;
        `,
      });
      await runConversion("job-1", Buffer.from("data"));
      const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
      const detected = args.updates.conversionReport.relationships.detected;
      expect(detected).toHaveLength(1);
      expect(detected[0]).toMatchObject({ fromColumn: "V", toColumn: "V" });
      expect(new Set([detected[0].fromTable, detected[0].toTable])).toEqual(
        new Set([target, "C"]),
      );
    },
  );

  it("persists unmatched LOAD-bearing review evidence", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "A",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "K", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: "ODD PREFIX LOAD K FROM a.qvd;",
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    const relationships = args.updates.conversionReport.relationships;
    expect(relationships.detected).toEqual([]);
    expect(relationships.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "unparsed_load_bearing_statement" }),
    ]));
  });

  it("preserves consecutive URI statement boundaries and Unicode keyword-tail fields", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "C",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "K", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: `
        A: LOAD éFROM, K FROM lib://Files/a.qvd; B: LOAD é, BOnly FROM http://host/b.csv;
        C: LOAD K, COnly FROM https://host/c.csv; // real comment
      `,
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    const relationships = args.updates.conversionReport.relationships;
    expect(relationships.detected).toEqual([
      expect.objectContaining({ fromTable: "A", toTable: "C", fromColumn: "K", toColumn: "K" }),
    ]);
    expect(relationships.detected.some((edge: any) =>
      edge.fromColumn === "é" || edge.toColumn === "é"
    )).toBe(false);
    expect(relationships.diagnostics ?? []).toEqual([]);
  });

  it("persists unresolved Unicode SQL-source review evidence without label substitution", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "DifferentLabel",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "K", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: `
        EmptyBinding: SQL SELECT K FROM dbo.[];
        MultipartBinding: SQL SELECT K FROM OtherDb.dbo.éFROM;
      `,
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    expect(args.updates.conversionReport.relationships.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "sql_source_identifier_unsupported", table: "EmptyBinding" }),
      expect.objectContaining({ code: "sql_source_identifier_unsupported", table: "MultipartBinding" }),
    ]));
    expect(args.updates.conversionReport.relationships.detected).toEqual([]);
  });

  it("retains all Unicode qualified SQL-source statement labels in the worker report", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "T0",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "K", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: `
        T0: SQL SELECT K, U0 FROM dbo.FROMé;
        T1: SQL SELECT K, U1 FROM dbo.FROM𐐀;
        T2: SQL SELECT K, U2 FROM dbo.FROḾ;
        T3: SQL SELECT K, U3 FROM dbo.éFROM;
        T4: SQL SELECT K, U4 FROM dbo.[éFROM];
      `,
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    const relationships = args.updates.conversionReport.relationships;
    expect(relationships.detected).toEqual([]);
    expect(relationships.flagged).toEqual([
      expect.objectContaining({
        field: "K",
        tables: ["T0", "T1", "T2", "T3", "T4"],
        requiresManualReview: true,
      }),
    ]);
    expect(relationships.diagnostics ?? []).toEqual([]);
  });

  it("keeps case-distinct labels exact when the requested uppercase binding is rejected", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "A",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "K", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: `
        a: SQL SELECT K, LowerOnly FROM dbo.LowerSource;
        A: SQL SELECT K FROM dbo.[];
      `,
    });
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    const relationships = args.updates.conversionReport.relationships;
    expect(relationships.detected).toEqual([]);
    expect(relationships.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: "sql_source_identifier_unsupported",
        table: "A",
      }),
    ]));
    expect(relationships.diagnostics.some((item: any) =>
      item.code === "sql_source_identifier_unsupported" && item.table === "a"
    )).toBe(false);
  });

  it("persists missing partition-binding review evidence and increments warnings", async () => {
    const conv = await import("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "Missing",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "K", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: "Other: SQL SELECT K FROM dbo.Other;",
    });
    (conv.analyzeLoadScriptFidelity as any).mockReturnValueOnce({
      tables: [{ tableName: "Other", fidelity: "real", sourceKind: "sql_server" }],
      dataSources: [],
      counts: { real: 1, placeholder: 0, manualReview: 0 },
      requiresManualReview: true,
      parserDiagnostics: [{
        code: "partition_binding_missing",
        message: 'Expected output partition "Missing" has no exact load-statement binding',
        tableName: "Missing",
      }],
    });
    await runConversion("job-1", Buffer.from("data"));
    expect(conv.analyzeLoadScriptFidelity).toHaveBeenCalledWith(
      expect.any(String),
      expect.anything(),
      undefined,
      ["Missing"],
    );
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    expect(args.updates.conversionReport.mFidelity.parserDiagnostics).toEqual([
      expect.objectContaining({ code: "partition_binding_missing", tableName: "Missing" }),
    ]);
    expect(args.updates.conversionReport.summary.warningsCount).toBeGreaterThan(0);
  });

  it("persists real fidelity only after a computed SQL projection is natively emitted", async () => {
    const conv = await import("../conversion");
    const actual = await vi.importActual<typeof import("../conversion")>("../conversion");
    const script = `
      LIB CONNECT TO 'OurSqlServer';
      T: SQL SELECT CASE WHEN K = 1 THEN 'one' ELSE 'other' END CaseValue,
        COALESCE(K, 0) Coalesced, K
      FROM dbo.SourceTable;
    `;
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "T",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 3,
      fields: [
        { name: "CaseValue", type: "TEXT", offset: 0, length: 0 },
        { name: "Coalesced", type: "TEXT", offset: 0, length: 0 },
        { name: "K", type: "TEXT", offset: 0, length: 0 },
      ],
      expressions: [],
      loadScript: script,
    });
    (conv.analyzeLoadScriptFidelity as any).mockImplementationOnce(
      actual.analyzeLoadScriptFidelity,
    );
    await runConversion("job-1", Buffer.from("data"));
    const args = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
    expect(args.updates.conversionReport.mFidelity.tables).toEqual([
      expect.objectContaining({ tableName: "T", fidelity: "real" }),
    ]);
    expect(args.updates.conversionReport.mFidelity.parserDiagnostics ?? []).toEqual([]);
  });

  it("persists connector-specific review evidence when native execution is unverified", async () => {
    const conv = await import("../conversion");
    const actual = await vi.importActual<typeof import("../conversion")>("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "T",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "Total", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: "LIB CONNECT TO 'PostgresProd'; T: SQL SELECT SUM(K) AS Total FROM T;",
    });
    (conv.analyzeLoadScriptFidelity as any).mockImplementationOnce(
      actual.analyzeLoadScriptFidelity,
    );
    await runConversion("job-1", Buffer.from("data"));
    const report = (storage.completeConversionJobWithSuite as any).mock.calls[0][0]
      .updates.conversionReport;
    expect(report.mFidelity.tables).toEqual([
      expect.objectContaining({
        tableName: "T",
        fidelity: "placeholder",
        reason: "sql_connector_native_execution_unverified:postgres",
      }),
    ]);
    expect(report.summary.warningsCount).toBeGreaterThan(0);
  });

  it("persists nested preceding review evidence and warning severity", async () => {
    const conv = await import("../conversion");
    const actual = await vi.importActual<typeof import("../conversion")>("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "Final",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "Final", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: `
        Final:
        LOAD Added AS Final
        LOAD K + 1 AS Added
        LOAD K FROM [lib://X/input.csv] (txt, embedded labels);
      `,
    });
    (conv.analyzeLoadScriptFidelity as any).mockImplementationOnce(
      actual.analyzeLoadScriptFidelity,
    );
    await runConversion("job-1", Buffer.from("data"));
    const report = (storage.completeConversionJobWithSuite as any).mock.calls[0][0]
      .updates.conversionReport;
    expect(report.mFidelity.tables).toEqual([
      expect.objectContaining({
        tableName: "Final",
        fidelity: "placeholder",
        reason: expect.stringContaining("nested_preceding_load_unsupported"),
      }),
    ]);
    expect(report.summary.warningsCount).toBeGreaterThan(0);
  });

  it("persists implicit-concatenation fidelity warnings even when other summaries are clean", async () => {
    const conv = await import("../conversion");
    const actual = await vi.importActual<typeof import("../conversion")>("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "B",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "K", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: `
        A: LOAD K FROM [lib://X/a.csv] (txt, embedded labels);
        B: LOAD K FROM [lib://X/b.csv] (txt, embedded labels);
      `,
    });
    (conv.analyzeLoadScriptFidelity as any).mockImplementationOnce(
      actual.analyzeLoadScriptFidelity,
    );
    await runConversion("job-1", Buffer.from("data"));
    const report = (storage.completeConversionJobWithSuite as any).mock.calls[0][0]
      .updates.conversionReport;
    expect(report.mFidelity.tables).toContainEqual(expect.objectContaining({
      tableName: "B",
      fidelity: "placeholder",
      reason: expect.stringContaining("implicit_concatenation_unmaterialized"),
    }));
    expect(report.summary.warningsCount).toBeGreaterThan(0);
  });

  it("persists RESIDENT snapshot-change evidence and warning severity", async () => {
    const conv = await import("../conversion");
    const actual = await vi.importActual<typeof import("../conversion")>("../conversion");
    (conv.parseQVDFile as any).mockResolvedValueOnce({
      tableName: "A",
      creator: "c",
      creationTime: "2026-01-01",
      recordCount: 1,
      fieldCount: 1,
      fields: [{ name: "K", type: "TEXT", offset: 0, length: 0 }],
      expressions: [],
      loadScript: `
        A: LOAD K FROM [lib://Data/a.csv] (txt, embedded labels);
        B: NOCONCATENATE LOAD K AS BK RESIDENT A;
        CONCATENATE (A) LOAD K FROM [lib://Data/later.csv] (txt, embedded labels);
      `,
    });
    (conv.analyzeLoadScriptFidelity as any).mockImplementationOnce(
      actual.analyzeLoadScriptFidelity,
    );
    await runConversion("job-1", Buffer.from("data"));
    const report = (storage.completeConversionJobWithSuite as any).mock.calls[0][0]
      .updates.conversionReport;
    expect(report.mFidelity.tables).toContainEqual(expect.objectContaining({
      tableName: "B",
      fidelity: "placeholder",
      reason: "resident_snapshot_changed_after_read",
    }));
    expect(report.mFidelity.requiresManualReview).toBe(true);
    expect(report.summary.warningsCount).toBeGreaterThan(0);
  });

  it("returns early if job not found", async () => {
    (storage.getConversionJob as any).mockResolvedValueOnce(null);
    await runConversion("missing", Buffer.from("data"));
    expect(storage.updateConversionJob).not.toHaveBeenCalled();
  });

  describe("ownership-guarded phase writes (workerId mode, Sprint #8)", () => {
    it("uses updateOwnedJob (not updateConversionJob) when workerId is supplied", async () => {
      (storage.updateOwnedJob as any).mockResolvedValue({ id: "job-1" });
      await runConversion("job-1", Buffer.from("data"), {
        ipAddress: "w", userAgent: "wa", workerId: "worker-A",
        attemptGeneration: 9,
      });
      // All four phase transitions go through the guarded helper.
      expect(storage.updateOwnedJob).toHaveBeenCalled();
      const guardedCalls = (storage.updateOwnedJob as any).mock.calls;
      // Three guarded phase writes: parsing → converting → generating.
      // Completion is no longer a separate updateOwnedJob — it's bundled
      // into the atomic completeConversionJobWithSuite call (Task #14).
      expect(guardedCalls.length).toBeGreaterThanOrEqual(3);
      // Each call must pass the same workerId so the WHERE clause matches.
      for (const c of guardedCalls) expect(c[1]).toBe("worker-A");
      // The unguarded path must NOT be used in worker mode.
      expect(storage.updateConversionJob).not.toHaveBeenCalled();
      // Atomic completion is invoked with the worker's id so the in-trx
      // ownership guard (`WHERE worker_id=?`) can run.
      const callArg = (storage.completeConversionJobWithSuite as any).mock.calls[0][0];
      expect(callArg.workerId).toBe("worker-A");
    });

    it("aborts cleanly when ownership is lost mid-conversion (admin force-requeue)", async () => {
      // First phase write succeeds; second one (post-parse) returns undefined,
      // signalling lost ownership. Subsequent writes must NOT be issued and
      // no audit_completed must be logged.
      (storage.updateOwnedJob as any)
        .mockResolvedValueOnce({ id: "job-1" }) // parsing
        .mockResolvedValueOnce(undefined);      // converting (lost ownership)
      await expect(
        runConversion("job-1", Buffer.from("data"), {
          ipAddress: "w", userAgent: "wa", workerId: "worker-A",
          attemptGeneration: 9,
        }),
      ).rejects.toBeInstanceOf(ConversionLeaseLostError);
      // We should have stopped after the second phase failed the guard.
      expect((storage.updateOwnedJob as any).mock.calls.length).toBe(2);
      const completed = (storage.createAuditLog as any).mock.calls.find(
        (c: any[]) => c[0].action === "conversion_completed",
      );
      expect(completed).toBeUndefined();
      expect(storage.completeConversionJobWithSuite).not.toHaveBeenCalled();
    });

    it("does not invoke QVD provenance enrichment after its attempt fence is stale", async () => {
      const conv = await import("../conversion");
      const provenance = await import("../services/qvdProvenance");
      (conv.parseQVDFile as any).mockResolvedValueOnce({
        tableName: "Sales",
        creator: "c",
        creationTime: "2026-01-01",
        recordCount: 1,
        fieldCount: 1,
        fields: [{ name: "Amount", type: "REAL", offset: 0, length: 0 }],
        expressions: [],
        loadScript: "Sales: LOAD Amount FROM [lib://Data/sales.qvd] (qvd);",
      });
      (conv.analyzeLoadScriptFidelity as any).mockReturnValueOnce({
        tables: [{
          tableName: "Sales",
          fidelity: "placeholder",
          sourceKind: "qvd",
          qvdBasename: "sales.qvd",
        }],
        counts: { real: 0, placeholder: 1, unsupported: 0 },
        warnings: [],
      });
      (storage.runConversionAttemptMutation as any)
        .mockImplementationOnce(async (args: any) => args.mutate(storage))
        .mockResolvedValueOnce(null);

      await expect(
        runConversion("job-1", Buffer.from("data"), {
          workerId: "worker-A",
          attemptGeneration: 9,
        }),
      ).rejects.toBeInstanceOf(ConversionLeaseLostError);
      expect(provenance.enrichQvdPlaceholderGuidance).not.toHaveBeenCalled();
    });

    it("does NOT write conversion_failed audit when failure write is rejected by ownership guard", async () => {
      // Force a failure in the parse phase, then have the guard reject the
      // failure write too — the worker must stay silent rather than emit a
      // misleading "conversion_failed" audit row.
      const conv = await import("../conversion");
      (conv.parseQVDFile as any).mockRejectedValueOnce(new Error("bad qvd"));
      (storage.updateOwnedJob as any)
        .mockResolvedValueOnce({ id: "job-1" }) // parsing succeeds
        .mockResolvedValueOnce(undefined);      // failure write rejected
      await expect(
        runConversion("job-1", Buffer.from("data"), {
          ipAddress: "w", userAgent: "wa", workerId: "worker-A",
          attemptGeneration: 9,
        }),
      ).rejects.toBeInstanceOf(ConversionLeaseLostError);
      const failed = (storage.createAuditLog as any).mock.calls.find(
        (c: any[]) => c[0].action === "conversion_failed",
      );
      expect(failed).toBeUndefined();
    });

    it("starts a heartbeat that fires storage.heartbeatJob during a slow phase", async () => {
      // Slow the second phase write so the heartbeat timer (10ms) gets a
      // chance to fire before runConversion completes.
      let resolveSecond!: (v: unknown) => void;
      const slow = new Promise((r) => { resolveSecond = r; });
      (storage.updateOwnedJob as any)
        .mockResolvedValueOnce({ id: "job-1" })       // parsing
        .mockImplementationOnce(async () => {          // converting (slow)
          await slow;
          return { id: "job-1" };
        })
        .mockResolvedValue({ id: "job-1" });           // remaining phases
      (storage.heartbeatJob as any).mockResolvedValue(true);

      const promise = runConversion("job-1", Buffer.from("data"), {
        ipAddress: "w", userAgent: "wa", workerId: "worker-A", heartbeatIntervalMs: 10,
      });
      // Real timers — give the interval a few ticks to fire.
      await new Promise((r) => setTimeout(r, 35));
      resolveSecond(undefined);
      await promise;

      expect(storage.heartbeatJob).toHaveBeenCalled();
      const call = (storage.heartbeatJob as any).mock.calls[0];
      expect(call[0]).toBe("job-1");
      expect(call[1]).toBe("worker-A");
      expect(call[2]).toBe(9);
    });

    it("aborts after sustained heartbeat errors", async () => {
      let resolveSecond!: (v: unknown) => void;
      const slow = new Promise((r) => { resolveSecond = r; });
      (storage.updateOwnedJob as any)
        .mockResolvedValueOnce({ id: "job-1" })
        .mockImplementationOnce(async () => {
          await slow;
          return { id: "job-1" };
        });
      (storage.heartbeatJob as any).mockRejectedValue(new Error("database unavailable"));

      const attempt = runConversion("job-1", Buffer.from("data"), {
        ipAddress: "w",
        userAgent: "wa",
        workerId: "worker-A",
        attemptGeneration: 9,
        heartbeatIntervalMs: 5,
        heartbeatFailureLimit: 2,
        watchdogMs: 10_000,
      });
      await expect(attempt).rejects.toBeInstanceOf(ConversionLeaseLostError);
      expect(storage.heartbeatJob).toHaveBeenCalledTimes(2);
    });
  });

  describe("loadSourceBuffer fallback", () => {
    it("falls back to an empty buffer when the storage adapter throws, then fails the job honestly (no mock schema)", async () => {
      sharedAdapter.readObject.mockRejectedValueOnce(new Error("S3 down"));
      const conv = await import("../conversion");
      // The real parseQVDFile now THROWS on an unreadable/empty buffer instead
      // of fabricating a mock schema. loadSourceBuffer still falls through to
      // Buffer.alloc(0), so the job must fail honestly rather than complete
      // with invented data (patient-safety honesty policy).
      (conv.parseQVDFile as any).mockRejectedValueOnce(
        new Error("Unable to parse Qlik source: no QVD table header was found and no QVF sheets could be extracted."),
      );
      // No buffer passed → loadSourceBuffer is invoked and falls through to
      // Buffer.alloc(0); parseQVDFile is then called with the empty buffer.
      await runConversion("job-1", null);
      expect(conv.parseQVDFile).toHaveBeenCalled();
      // Inline mode (no workerId) → phase writes go through updateConversionJob.
      const failedCall = (storage.updateConversionJob as any).mock.calls.find(
        (c: any[]) => c[1]?.status === "failed",
      );
      expect(failedCall).toBeDefined();
      // Never completed with fabricated data.
      expect(storage.completeConversionJobWithSuite).not.toHaveBeenCalled();
    });

    it("ignores non-/objects/ paths (legacy in-memory mode) without calling the adapter", async () => {
      (storage.getConversionJob as any).mockResolvedValueOnce({
        id: "job-2", name: "n", sourceFilePath: "/tmp/legacy.qvd",
      });
      await runConversion("job-2", null);
      expect(sharedAdapter.readObject).not.toHaveBeenCalled();
      expect(sharedAdapter.readObjectStream).not.toHaveBeenCalled();
    });
  });

  describe("Task #294 — bounded QVD header read", () => {
    const qvdJob = {
      id: "job-1", name: "n",
      sourceFilePath: "/objects/uploads/00000000-0000-0000-0000-000000000000",
      sourceFileType: "qvd", sourceFileSize: 50 * 1024 * 1024,
    };

    it("streams only the header of an unencrypted QVD instead of buffering the whole blob", async () => {
      (storage.getConversionJob as any).mockResolvedValueOnce(qvdJob);
      const header = Buffer.from("<QvdTableHeader><TableName>T</TableName></QvdTableHeader>");
      sharedAdapter.readObjectStream.mockResolvedValueOnce(
        Readable.from([Buffer.concat([header, Buffer.alloc(4096, 0xab)])]),
      );
      await runConversion("job-1", null);
      // Streamed, never full-buffered.
      expect(sharedAdapter.readObjectStream).toHaveBeenCalledWith(qvdJob.sourceFilePath);
      expect(sharedAdapter.readObject).not.toHaveBeenCalled();
      // parseQVDFile received the head trimmed exactly at the terminator.
      const conv = await import("../conversion");
      const parsed = (conv.parseQVDFile as any).mock.calls[0][0] as Buffer;
      expect(parsed.toString("utf-8")).toBe(header.toString("utf-8"));
    });

    it("fails honestly with header_too_large when no terminator appears within the bound", async () => {
      (storage.getConversionJob as any).mockResolvedValueOnce(qvdJob);
      // 17 MB of terminator-less filler > the 16 MB QVD_HEADER_MAX_BYTES default.
      const filler = Buffer.alloc(1024 * 1024, 0x00);
      sharedAdapter.readObjectStream.mockResolvedValueOnce(
        Readable.from((function* () {
          for (let i = 0; i < 17; i++) yield filler;
        })()),
      );
      await runConversion("job-1", null);
      const failedCall = (storage.updateConversionJob as any).mock.calls.find(
        (c: any[]) => c[1]?.status === "failed",
      );
      expect(failedCall).toBeDefined();
      expect(failedCall[1].errorMessage).toContain("QVD_HEADER_MAX_BYTES");
      // Never completed, never silently truncated into a parse attempt.
      expect(storage.completeConversionJobWithSuite).not.toHaveBeenCalled();
      const conv = await import("../conversion");
      expect(conv.parseQVDFile).not.toHaveBeenCalled();
    });

    it("uses the full readObject path for envelope-encrypted QVDs (streaming would leak fds)", async () => {
      (storage.getConversionJob as any).mockResolvedValueOnce(qvdJob);
      sharedAdapter.getEnvelopeMetadata.mockResolvedValueOnce({ kekVersion: "v1" });
      await runConversion("job-1", null);
      expect(sharedAdapter.readObject).toHaveBeenCalledWith(qvdJob.sourceFilePath);
      expect(sharedAdapter.readObjectStream).not.toHaveBeenCalled();
    });
  });
});
