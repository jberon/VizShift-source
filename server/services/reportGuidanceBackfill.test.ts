/**
 * Task #389 — provenance/guidance backfill over stored conversion reports.
 *
 * Locks the task contract:
 *   * legacy in-app reports (mFidelity without provenance) get re-analyzed
 *     with `in_app_load` and producer-aware guidance;
 *   * legacy pure-QVD reports (no mFidelity block at all) get the
 *     synthesized-statement analysis with `standalone_upload` and the stored
 *     header creator driving `produced_by_app`;
 *   * idempotent — a second run updates nothing;
 *   * active jobs are never touched (including a status flip between scan
 *     and write);
 *   * dry runs write neither reports nor per-job audit rows nor registry
 *     suggestions;
 *   * every update is audited, plus one run-summary row per invocation.
 */
import { describe, it, expect } from "vitest";
import type { ConversionJob, ConversionReport, InsertAuditLog } from "@shared/schema";
import {
  classifyReportForBackfill,
  runReportGuidanceBackfill,
  type ReportGuidanceBackfillStorage,
} from "./reportGuidanceBackfill";
import type { QvdProducerHit } from "./qvdProvenance";

const IN_APP_SCRIPT = `Sales:\nLOAD * FROM [lib://Data/Sales.qvd] (qvd);`;

function makeReport(overrides: Partial<ConversionReport> = {}): ConversionReport {
  return {
    summary: {
      totalFields: 10,
      convertedFields: 10,
      warningsCount: 2,
      errorsCount: 0,
      recordsProcessed: 1234,
    },
    qvdMetadata: {
      tableName: "Sales",
      creator: "Unknown",
      creationTime: "2025-01-01T00:00:00Z",
      recordCount: 1234,
      fieldCount: 10,
    },
    dataTypeMapping: [],
    ...overrides,
  } as ConversionReport;
}

/** Legacy (pre-#388) mFidelity block: tables carry NO provenance. */
function legacyMFidelity(): NonNullable<ConversionReport["mFidelity"]> {
  return {
    tables: [
      {
        tableName: "Sales",
        fidelity: "placeholder",
        sourceKind: "qvd",
        reason: "qvd_requires_upstream_conversion",
      },
    ],
    dataSources: [
      { name: "Manual review: Sales", type: "other", kind: "qvd", requiresManualCompletion: true },
    ],
    counts: { real: 0, placeholder: 1, manualReview: 0 },
  };
}

let jobSeq = 0;
function makeJob(overrides: Partial<ConversionJob>): ConversionJob {
  jobSeq++;
  return {
    id: overrides.id ?? `job-${jobSeq}`,
    name: `Job ${jobSeq}`,
    status: "completed",
    priority: "normal",
    progress: 100,
    sourceFileName: "app.qvf",
    sourceFileSize: 1000,
    sourceFileType: "qvf",
    sourceFilePath: "/tmp/app.qvf",
    fieldCount: 10,
    recordCount: 1234,
    conversionReport: null,
    createdAt: new Date("2025-01-01T00:00:00Z"),
    updatedAt: new Date("2025-01-01T00:00:00Z"),
    ...overrides,
  } as unknown as ConversionJob;
}

interface FakeStorage extends ReportGuidanceBackfillStorage {
  jobs: ConversionJob[];
  updates: Array<{ id: string; report: ConversionReport }>;
  audits: InsertAuditLog[];
  suggestionInserts: number;
}

function fakeStorage(
  jobs: ConversionJob[],
  opts: {
    pending?: Array<{ filenamePattern: string; confidence?: string | null }>;
    producers?: QvdProducerHit[];
    updateThrowsFor?: Set<string>;
    getConversionJobOverride?: (id: string) => ConversionJob | undefined;
  } = {},
): FakeStorage {
  const store: FakeStorage = {
    jobs,
    updates: [],
    audits: [],
    suggestionInserts: 0,
    async getConversionJobs({ limit, offset } = {}) {
      const start = offset ?? 0;
      return jobs.slice(start, limit != null ? start + limit : undefined);
    },
    async getConversionJob(id) {
      if (opts.getConversionJobOverride) return opts.getConversionJobOverride(id);
      return jobs.find((j) => j.id === id);
    },
    async updateConversionJob(id, updates) {
      if (opts.updateThrowsFor?.has(id)) throw new Error("boom");
      const job = jobs.find((j) => j.id === id);
      if (!job) return undefined;
      Object.assign(job, updates);
      store.updates.push({ id, report: updates.conversionReport as ConversionReport });
      return job;
    },
    async createAuditLog(entry) {
      store.audits.push(entry);
      return entry;
    },
    async listQvdRegistrySuggestions() {
      return opts.pending ?? [];
    },
    async findJobsStoringQvds() {
      return opts.producers ?? [];
    },
    async bulkInsertQvdRegistrySuggestions(candidates) {
      store.suggestionInserts++;
      return candidates;
    },
  };
  return store;
}

const run = (storage: FakeStorage, extra: Partial<Parameters<typeof runReportGuidanceBackfill>[0]> = {}) =>
  runReportGuidanceBackfill({ storage, lookups: {}, log: () => {}, ...extra });

describe("classifyReportForBackfill", () => {
  it("classifies missing reports and non-analyzable sources as ineligible", () => {
    expect(classifyReportForBackfill(makeJob({ conversionReport: null }))).toEqual({ kind: "no_report" });
    // QVW/QVF without a stored load script: the worker would emit no block either.
    expect(
      classifyReportForBackfill(makeJob({ conversionReport: makeReport() })),
    ).toEqual({ kind: "no_analyzable_source" });
    // .qvd file but zero parsed fields — mirrors the worker's fieldCount gate.
    expect(
      classifyReportForBackfill(
        makeJob({
          sourceFileName: "empty.qvd",
          fieldCount: 0,
          conversionReport: makeReport({
            qvdMetadata: { ...makeReport().qvdMetadata!, fieldCount: 0 },
          }),
        }),
      ),
    ).toEqual({ kind: "no_analyzable_source" });
  });

  it("flags legacy reports (no provenance) per arrival path", () => {
    const inApp = makeJob({
      conversionReport: makeReport({
        qvdMetadata: { ...makeReport().qvdMetadata!, loadScript: IN_APP_SCRIPT },
        mFidelity: legacyMFidelity(),
      }),
    });
    expect(classifyReportForBackfill(inApp)).toEqual({ kind: "needs_backfill", origin: "in_app_load" });

    const standalone = makeJob({
      sourceFileName: "Orders.qvd",
      conversionReport: makeReport({ mFidelity: legacyMFidelity() }),
    });
    expect(classifyReportForBackfill(standalone)).toEqual({
      kind: "needs_backfill",
      origin: "standalone_upload",
    });

    // Missing mFidelity entirely (pre-#311 pure-QVD / pre-#13 app reports).
    const noBlock = makeJob({
      sourceFileName: "Orders.qvd",
      conversionReport: makeReport(),
    });
    expect(classifyReportForBackfill(noBlock)).toEqual({
      kind: "needs_backfill",
      origin: "standalone_upload",
    });
  });

  it("treats provenance-stamped and zero-table reports as up to date", () => {
    const m = legacyMFidelity();
    m.tables[0].provenance = "in_app_load";
    const stamped = makeJob({
      conversionReport: makeReport({
        qvdMetadata: { ...makeReport().qvdMetadata!, loadScript: IN_APP_SCRIPT },
        mFidelity: m,
      }),
    });
    expect(classifyReportForBackfill(stamped)).toEqual({ kind: "up_to_date" });

    const empty = makeJob({
      conversionReport: makeReport({
        qvdMetadata: { ...makeReport().qvdMetadata!, loadScript: IN_APP_SCRIPT },
        mFidelity: { tables: [], dataSources: [], counts: { real: 0, placeholder: 0, manualReview: 0 } },
      }),
    });
    expect(classifyReportForBackfill(empty)).toEqual({ kind: "up_to_date" });

    // A PARTIALLY stamped block still needs the backfill.
    const mixed = legacyMFidelity();
    mixed.tables.push({
      tableName: "Other",
      fidelity: "placeholder",
      sourceKind: "qvd",
      provenance: "in_app_load",
    });
    const partial = makeJob({
      conversionReport: makeReport({
        qvdMetadata: { ...makeReport().qvdMetadata!, loadScript: IN_APP_SCRIPT },
        mFidelity: mixed,
      }),
    });
    expect(classifyReportForBackfill(partial)).toEqual({ kind: "needs_backfill", origin: "in_app_load" });
  });
});

describe("runReportGuidanceBackfill", () => {
  it("backfills a legacy in-app report: in_app_load provenance + pending-suggestion guidance, preserving the rest of the report", async () => {
    const job = makeJob({
      id: "in-app",
      conversionReport: makeReport({
        qvdMetadata: { ...makeReport().qvdMetadata!, loadScript: IN_APP_SCRIPT },
        mFidelity: legacyMFidelity(),
      }),
    });
    const storage = fakeStorage([job], {
      pending: [{ filenamePattern: "Sales.qvd", confidence: "high" }],
    });

    const result = await run(storage, { triggeredBy: "admin-1" });

    expect(result.updated).toBe(1);
    expect(result.guidanceEnriched).toBe(1);
    expect(result.failed).toBe(0);
    expect(storage.updates).toHaveLength(1);

    const report = storage.updates[0].report;
    const tables = report.mFidelity!.tables;
    expect(tables).toHaveLength(1);
    expect(tables[0].tableName).toBe("Sales");
    expect(tables[0].provenance).toBe("in_app_load");
    expect(tables[0].qvdBasename).toBe("Sales.qvd");
    expect(tables[0].fidelity).toBe("placeholder");
    expect(tables[0].guidance).toEqual({ kind: "suggestion_pending", suggestionConfidence: "high" });
    // The rest of the stored report is the original conversion's record.
    expect(report.qvdMetadata?.loadScript).toBe(IN_APP_SCRIPT);
    expect(report.summary.recordsProcessed).toBe(1234);

    // Audited: one per-job row + one run-summary row.
    const perJob = storage.audits.filter(
      (a) => (a.details as { op?: string })?.op === "report_guidance_backfilled",
    );
    expect(perJob).toHaveLength(1);
    expect(perJob[0].jobId).toBe("in-app");
    expect(perJob[0].action).toBe("data_sources_discovered");
    expect(perJob[0].details).toMatchObject({
      origin: "in_app_load",
      tablesAnalyzed: 1,
      placeholder: 1,
      guidanceEnriched: 1,
      triggeredBy: "admin-1",
    });
    const summary = storage.audits.filter(
      (a) => (a.details as { op?: string })?.op === "report_guidance_backfill_summary",
    );
    expect(summary).toHaveLength(1);
    expect(summary[0].details).toMatchObject({ updated: 1, dryRun: false });
  });

  it("backfills a legacy pure-QVD report with standalone_upload + produced_by_app from the stored header creator", async () => {
    const job = makeJob({
      id: "pure-qvd",
      sourceFileName: "Orders.qvd",
      sourceFileType: "qvd",
      conversionReport: makeReport({
        qvdMetadata: {
          tableName: "Orders",
          creator: "OrdersApp.qvw",
          creationTime: "2024-06-01T00:00:00Z",
          recordCount: 42,
          fieldCount: 5,
        },
      }),
    });
    const storage = fakeStorage([job]);

    const result = await run(storage);

    expect(result.updated).toBe(1);
    const tables = storage.updates[0].report.mFidelity!.tables;
    expect(tables).toHaveLength(1);
    expect(tables[0].tableName).toBe("Orders");
    expect(tables[0].provenance).toBe("standalone_upload");
    expect(tables[0].qvdBasename).toBe("Orders.qvd");
    expect(tables[0].guidance).toEqual({ kind: "produced_by_app", producerApp: "OrdersApp.qvw" });
  });

  it("prefers a producer-job fact over the creator stamp on the standalone path", async () => {
    const job = makeJob({
      id: "pure-qvd-producer",
      sourceFileName: "Orders.qvd",
      sourceFileType: "qvd",
      conversionReport: makeReport({
        qvdMetadata: {
          tableName: "Orders",
          creator: "OrdersApp.qvw",
          creationTime: "2024-06-01T00:00:00Z",
          recordCount: 42,
          fieldCount: 5,
        },
      }),
    });
    const storage = fakeStorage([job], {
      producers: [
        { basename: "Orders.qvd", jobId: "producer-1", jobName: "Orders ETL", loadScript: null },
      ],
    });

    await run(storage);

    const tables = storage.updates[0].report.mFidelity!.tables;
    expect(tables[0].guidance).toEqual({
      kind: "produced_by_job",
      producerJobId: "producer-1",
      producerJobName: "Orders ETL",
    });
  });

  it("skips active, report-less, non-analyzable, and already-stamped jobs", async () => {
    const stamped = legacyMFidelity();
    stamped.tables[0].provenance = "in_app_load";
    const jobs = [
      makeJob({
        id: "active",
        status: "converting",
        conversionReport: makeReport({
          qvdMetadata: { ...makeReport().qvdMetadata!, loadScript: IN_APP_SCRIPT },
          mFidelity: legacyMFidelity(),
        }),
      }),
      makeJob({ id: "no-report", conversionReport: null }),
      makeJob({ id: "no-source", conversionReport: makeReport() }),
      makeJob({
        id: "post-388",
        conversionReport: makeReport({
          qvdMetadata: { ...makeReport().qvdMetadata!, loadScript: IN_APP_SCRIPT },
          mFidelity: stamped,
        }),
      }),
    ];
    const storage = fakeStorage(jobs);

    const result = await run(storage);

    expect(result).toMatchObject({
      scanned: 4,
      updated: 0,
      skippedActive: 1,
      skippedIneligible: 2,
      skippedUpToDate: 1,
      failed: 0,
    });
    expect(storage.updates).toHaveLength(0);
    // Only the run-summary audit row.
    expect(storage.audits).toHaveLength(1);
    expect((storage.audits[0].details as { op?: string }).op).toBe(
      "report_guidance_backfill_summary",
    );
  });

  it("is idempotent: a second run over the same estate updates nothing", async () => {
    const jobs = [
      makeJob({
        id: "in-app",
        conversionReport: makeReport({
          qvdMetadata: { ...makeReport().qvdMetadata!, loadScript: IN_APP_SCRIPT },
          mFidelity: legacyMFidelity(),
        }),
      }),
      makeJob({
        id: "pure-qvd",
        sourceFileName: "Orders.qvd",
        conversionReport: makeReport({
          qvdMetadata: {
            tableName: "Orders",
            creator: "Unknown",
            creationTime: "2024-06-01T00:00:00Z",
            recordCount: 42,
            fieldCount: 5,
          },
        }),
      }),
    ];
    const storage = fakeStorage(jobs);

    const first = await run(storage);
    expect(first.updated).toBe(2);

    const second = await run(storage);
    expect(second.updated).toBe(0);
    expect(second.skippedUpToDate).toBe(2);
    expect(storage.updates).toHaveLength(2);
  });

  it("dry run: classifies and counts but writes no reports, no per-job audits, no suggestion inserts", async () => {
    const job = makeJob({
      id: "in-app",
      conversionReport: makeReport({
        qvdMetadata: { ...makeReport().qvdMetadata!, loadScript: IN_APP_SCRIPT },
        mFidelity: legacyMFidelity(),
      }),
    });
    const storage = fakeStorage([job]);

    const result = await run(storage, { dryRun: true });

    expect(result.dryRun).toBe(true);
    expect(result.updated).toBe(1); // would-be update
    expect(storage.updates).toHaveLength(0);
    expect(storage.suggestionInserts).toBe(0);
    expect(job.conversionReport?.mFidelity?.tables[0].provenance).toBeUndefined();
    expect(storage.audits).toHaveLength(1);
    expect(storage.audits[0].details).toMatchObject({
      op: "report_guidance_backfill_summary",
      dryRun: true,
      updated: 1,
    });
  });

  it("honors the limit and reports limitReached so operators re-invoke to drain", async () => {
    const mk = (id: string) =>
      makeJob({
        id,
        conversionReport: makeReport({
          qvdMetadata: { ...makeReport().qvdMetadata!, loadScript: IN_APP_SCRIPT },
          mFidelity: legacyMFidelity(),
        }),
      });
    const storage = fakeStorage([mk("a"), mk("b")]);

    const result = await run(storage, { limit: 1 });
    expect(result.updated).toBe(1);
    expect(result.limitReached).toBe(true);
    expect(storage.updates).toHaveLength(1);

    const drain = await run(storage, { limit: 10 });
    expect(drain.updated).toBe(1);
    expect(drain.limitReached).toBe(false);
  });

  it("counts a per-job failure and keeps processing the rest", async () => {
    const mk = (id: string) =>
      makeJob({
        id,
        conversionReport: makeReport({
          qvdMetadata: { ...makeReport().qvdMetadata!, loadScript: IN_APP_SCRIPT },
          mFidelity: legacyMFidelity(),
        }),
      });
    const storage = fakeStorage([mk("bad"), mk("good")], {
      updateThrowsFor: new Set(["bad"]),
    });

    const result = await run(storage);

    expect(result.failed).toBe(1);
    expect(result.updated).toBe(1);
    expect(storage.updates.map((u) => u.id)).toEqual(["good"]);
  });

  it("re-checks status on the fresh read: a job that went active after the scan is left untouched", async () => {
    const job = makeJob({
      id: "requeued",
      conversionReport: makeReport({
        qvdMetadata: { ...makeReport().qvdMetadata!, loadScript: IN_APP_SCRIPT },
        mFidelity: legacyMFidelity(),
      }),
    });
    const storage = fakeStorage([job], {
      // Scan sees the terminal row; the pre-write re-read sees it requeued.
      getConversionJobOverride: () => ({ ...job, status: "claimed" }) as ConversionJob,
    });

    const result = await run(storage);

    expect(result.updated).toBe(0);
    expect(result.skippedActive).toBe(1);
    expect(storage.updates).toHaveLength(0);
  });
});
