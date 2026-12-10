import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { __resetDbProviderCacheForTests } from "../db/provider";
import { ensureSqliteReady, __resetSqliteBootForTests } from "../db/sqliteBoot";
import { returnAll } from "../db/sqlCompat";

/**
 * Task #390 — job_qvd_index end-to-end against a REAL sqlite database:
 * every conversion_report write path in server/storage/jobs.ts must stamp
 * the derived index in the same transaction, and the rewritten
 * findJobsStoringQvds / findJobsAffectedByRegistryEntry must return
 * exactly what the legacy full-history report rescan returned. The
 * backfill (boot hook + scripts/backfill-qvd-index.ts) is exercised
 * through the same core those entry points call.
 *
 * The legacy scans were behavior-locked by server/storage/jobsRequeue.test.ts
 * (mocked Kysely, deleted with this suite); the parity cases below carry
 * those contracts onto the real engine: newest completed producer wins,
 * completed/completed_unverified only, active statuses excluded from the
 * impact scan, bare-.qvd uploads match by source filename, casing
 * round-trips.
 */
let tmp: string;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-sqlite-qvdindex-it-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady(); // applies 0001_initial.sql + 0002_job_qvd_index.sql
}, 60_000);

afterAll(async () => {
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  process.env.DB_PROVIDER = "mssql"; // restore the suite-wide pin
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  rmSync(tmp, { recursive: true, force: true });
});

async function barrelDb() {
  const { db } = await import("../db");
  return db;
}

async function getStorage() {
  const { storage } = await import("./index");
  return storage;
}

function makeReport(opts: { loadScript?: string | null; placeholder?: number }): unknown {
  return {
    summary: {
      totalFields: 1,
      convertedFields: 1,
      warningsCount: 0,
      errorsCount: 0,
      recordsProcessed: 1,
    },
    ...(opts.loadScript === undefined || opts.loadScript === null
      ? {}
      : {
          qvdMetadata: {
            tableName: "T",
            creator: "it",
            creationTime: "2026-01-01",
            recordCount: 1,
            fieldCount: 1,
            loadScript: opts.loadScript,
          },
        }),
    ...(opts.placeholder === undefined
      ? {}
      : { mFidelity: { counts: { placeholder: opts.placeholder } } }),
  };
}

/** Create via storage (stamps the index), then move to a terminal state with a report. */
async function seedJob(opts: {
  name: string;
  status?: string;
  loadScript?: string | null;
  placeholder?: number;
  completedAt?: Date | null;
  sourceFileName?: string;
}): Promise<string> {
  const storage = await getStorage();
  const job = await storage.createConversionJob({
    name: opts.name,
    status: "pending",
    priority: "normal",
    progress: 0,
    sourceFileName: opts.sourceFileName ?? `${opts.name}.qvf`,
    sourceFileSize: 10,
    sourceFileType: "qvf",
    sourceFilePath: `/it/${opts.name}`,
    submittedBy: "it-suite",
  } as any);
  await storage.updateConversionJob(job.id, {
    ...(opts.status ? { status: opts.status as any } : {}),
    completedAt: opts.completedAt === undefined ? new Date() : opts.completedAt,
    conversionReport: makeReport({
      loadScript: opts.loadScript,
      placeholder: opts.placeholder,
    }) as any,
  });
  return job.id;
}

async function indexRows(jobId: string) {
  const db = await barrelDb();
  return await db
    .selectFrom("job_qvd_index")
    .select(["relation", "basename", "basename_lower", "ord", "placeholder_count"])
    .where("job_id", "=", jobId)
    .orderBy("relation")
    .orderBy("ord")
    .execute();
}

describe("migration + write-path stamping (sqlite)", () => {
  it("0002 migration created the table and its indexes", async () => {
    const { rawSqliteHandle } = await import("../db.sqlite");
    const raw = rawSqliteHandle();
    const table = raw
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='job_qvd_index'")
      .get();
    expect(table).toBeTruthy();
    const idx = raw
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='job_qvd_index'")
      .all()
      .map((r: any) => r.name)
      .sort();
    expect(idx).toContain("job_qvd_index_lookup_idx");
    expect(idx).toContain("job_qvd_index_job_idx");
  });

  it("updateConversionJob stamps refs+stores; re-stamp replaces; null report clears", async () => {
    const id = await seedJob({
      name: "stamp-basic",
      status: "completed",
      loadScript: [
        "LOAD * FROM [lib://qvd/InputOne.qvd] (qvd);",
        "STORE T INTO [out/OutputOne.qvd] (qvd);",
      ].join("\n"),
      placeholder: 2,
    });
    let rows = await indexRows(id);
    expect(rows).toEqual([
      { relation: "ref", basename: "InputOne.qvd", basename_lower: "inputone.qvd", ord: 0, placeholder_count: 2 },
      { relation: "ref", basename: "OutputOne.qvd", basename_lower: "outputone.qvd", ord: 1, placeholder_count: 2 },
      { relation: "store", basename: "OutputOne.qvd", basename_lower: "outputone.qvd", ord: 0, placeholder_count: 2 },
    ]);

    const storage = await getStorage();
    await storage.updateConversionJob(id, {
      conversionReport: makeReport({
        loadScript: "LOAD * FROM [Replacement.qvd] (qvd);",
        placeholder: 0,
      }) as any,
    });
    rows = await indexRows(id);
    expect(rows).toEqual([
      { relation: "ref", basename: "Replacement.qvd", basename_lower: "replacement.qvd", ord: 0, placeholder_count: 0 },
    ]);

    await storage.updateConversionJob(id, { conversionReport: null as any });
    expect(await indexRows(id)).toEqual([]);
  });

  it("completeConversionJobWithSuite stamps inside its transaction", async () => {
    const storage = await getStorage();
    const job = await storage.createConversionJob({
      name: "stamp-complete-suite",
      status: "pending",
      priority: "normal",
      progress: 0,
      sourceFileName: "suite.qvf",
      sourceFileSize: 10,
      sourceFileType: "qvf",
      sourceFilePath: "/it/suite",
      submittedBy: "it-suite",
    } as any);
    const result = await storage.completeConversionJobWithSuite({
      jobId: job.id,
      workerId: null,
      updates: {
        status: "completed" as any,
        completedAt: new Date(),
        conversionReport: makeReport({
          loadScript: "STORE S INTO [SuiteOut.qvd] (qvd);",
          placeholder: 1,
        }) as any,
      },
      autoRules: [],
      audits: [],
    });
    expect(result?.job.id).toBe(job.id);
    const rows = await indexRows(job.id);
    expect(rows.map((r) => `${r.relation}:${r.basename}`)).toEqual([
      "ref:SuiteOut.qvd",
      "store:SuiteOut.qvd",
    ]);
  });

  it("updateOwnedJob stamps only when the lease matches", async () => {
    const storage = await getStorage();
    const db = await barrelDb();
    const job = await storage.createConversionJob({
      name: "stamp-owned",
      status: "pending",
      priority: "normal",
      progress: 0,
      sourceFileName: "owned.qvf",
      sourceFileSize: 10,
      sourceFileType: "qvf",
      sourceFilePath: "/it/owned",
      submittedBy: "it-suite",
    } as any);
    await db
      .updateTable("conversion_jobs")
      .set({ worker_id: "w-1", status: "generating" } as any)
      .where("id", "=", job.id)
      .execute();

    const wrongWorker = await storage.updateOwnedJob(job.id, "w-2", {
      conversionReport: makeReport({ loadScript: "STORE X INTO [Lost.qvd] (qvd);" }) as any,
    });
    expect(wrongWorker).toBeUndefined();
    expect(await indexRows(job.id)).toEqual([]);

    const owned = await storage.updateOwnedJob(job.id, "w-1", {
      conversionReport: makeReport({
        loadScript: "STORE X INTO [OwnedOut.qvd] (qvd);",
        placeholder: 0,
      }) as any,
    });
    expect(owned?.id).toBe(job.id);
    const rows = await indexRows(job.id);
    expect(rows.map((r) => `${r.relation}:${r.basename}`)).toEqual([
      "ref:OwnedOut.qvd",
      "store:OwnedOut.qvd",
    ]);
  });

  it("deleting a job cascades its index rows", async () => {
    const id = await seedJob({
      name: "stamp-cascade",
      status: "completed",
      loadScript: "LOAD * FROM [CascadeMe.qvd] (qvd);",
      placeholder: 0,
    });
    expect((await indexRows(id)).length).toBeGreaterThan(0);
    const storage = await getStorage();
    await storage.deleteConversionJob(id);
    expect(await indexRows(id)).toEqual([]);
  });
});

describe("findJobsStoringQvds — indexed producer lookup parity", () => {
  const T1 = new Date("2026-02-01T10:00:00Z");
  const T2 = new Date("2026-02-02T10:00:00Z");
  const T3 = new Date("2026-02-03T10:00:00Z");
  let producerOld = "";
  let producerNew = "";
  let producerUnverified = "";
  const NEW_SCRIPT = [
    "STORE Sales INTO [warehouse/ProdShared.qvd] (qvd);",
    "STORE Extra INTO 'monthly/ProdExtra.qvd' (qvd);",
  ].join("\n");

  beforeAll(async () => {
    producerOld = await seedJob({
      name: "producer-old",
      status: "completed",
      loadScript: "STORE Sales INTO [old/PRODSHARED.QVD] (qvd);",
      placeholder: 0,
      completedAt: T1,
    });
    producerNew = await seedJob({
      name: "producer-new",
      status: "completed",
      loadScript: NEW_SCRIPT,
      placeholder: 0,
      completedAt: T2,
    });
    producerUnverified = await seedJob({
      name: "producer-unverified",
      status: "completed_unverified",
      loadScript: "STORE Solo INTO [ProdSolo.qvd] (qvd);",
      placeholder: 0,
      completedAt: T3,
    });
    await seedJob({
      name: "producer-failed",
      status: "failed",
      loadScript: "STORE F INTO [ProdFailedOnly.qvd] (qvd);",
      placeholder: 0,
      completedAt: T3,
    });
    await seedJob({
      name: "producer-nulldate",
      status: "completed",
      loadScript: "STORE Sales INTO [null/ProdShared.qvd] (qvd);",
      placeholder: 0,
      completedAt: null,
    });
  });

  it("newest completed producer wins; caller casing echoed; loadScript from the winner's report", async () => {
    const storage = await getStorage();
    const hits = await storage.findJobsStoringQvds(["PRODSHARED.qvd"]);
    expect(hits).toHaveLength(1);
    expect(hits[0].jobId).toBe(producerNew);
    expect(hits[0].jobName).toBe("producer-new");
    expect(hits[0].basename).toBe("PRODSHARED.qvd"); // caller's casing, not the stored one
    expect(hits[0].loadScript).toBe(NEW_SCRIPT);
    expect(hits[0].completedAt?.toISOString()).toBe(T2.toISOString());
  });

  it("excludeJobId falls back to the next-newest producer", async () => {
    const storage = await getStorage();
    const hits = await storage.findJobsStoringQvds(["ProdShared.qvd"], {
      excludeJobId: producerNew,
    });
    expect(hits).toHaveLength(1);
    expect(hits[0].jobId).toBe(producerOld);
  });

  it("completed_unverified qualifies as a producer; failed never does", async () => {
    const storage = await getStorage();
    const solo = await storage.findJobsStoringQvds(["ProdSolo.qvd"]);
    expect(solo.map((h) => h.jobId)).toEqual([producerUnverified]);
    expect(await storage.findJobsStoringQvds(["ProdFailedOnly.qvd"])).toEqual([]);
  });

  it("multi-basename lookups return newest-job-first, blank inputs skipped", async () => {
    const storage = await getStorage();
    const hits = await storage.findJobsStoringQvds([
      "ProdExtra.qvd",
      "  ",
      "ProdSolo.qvd",
      "ProdNeverStored.qvd",
    ]);
    expect(hits.map((h) => `${h.basename}@${h.jobName}`)).toEqual([
      "ProdSolo.qvd@producer-unverified", // T3
      "ProdExtra.qvd@producer-new", // T2
    ]);
    expect(await storage.findJobsStoringQvds([])).toEqual([]);
  });
});

describe("findJobsAffectedByRegistryEntry — indexed impact scan parity", () => {
  const T1 = new Date("2026-03-01T10:00:00Z");
  const T2 = new Date("2026-03-02T10:00:00Z");
  const T3 = new Date("2026-03-03T10:00:00Z");
  let jobA = "";
  let jobB = "";
  let jobE = "";

  beforeAll(async () => {
    jobA = await seedJob({
      name: "affected-completed",
      status: "completed",
      loadScript: [
        "LOAD * FROM [FactSales 2026.qvd] (qvd);",
        "LOAD * FROM [DimRegion.qvd] (qvd);",
      ].join("\n"),
      placeholder: 2,
      completedAt: T2,
    });
    jobB = await seedJob({
      name: "affected-failed",
      status: "failed",
      loadScript: "LOAD * FROM [factsales archive.qvd] (qvd);",
      placeholder: 1,
      completedAt: T1,
    });
    // Placeholder-free → never affected.
    await seedJob({
      name: "affected-zero-placeholder",
      status: "completed",
      loadScript: "LOAD * FROM [FactSales Zero.qvd] (qvd);",
      placeholder: 0,
      completedAt: T2,
    });
    // Still pending (active) → excluded even though it matches.
    await seedJob({
      name: "affected-still-pending",
      loadScript: "LOAD * FROM [FactSales Pending.qvd] (qvd);",
      placeholder: 5,
      completedAt: null,
    });
    // Bare .qvd upload: no script; matches via source filename fallback.
    jobE = await seedJob({
      name: "affected-bare-upload",
      status: "completed",
      placeholder: 1,
      completedAt: T3,
      sourceFileName: "FactSales Bare.qvd",
    });
  });

  it("matches placeholder-carrying terminal jobs newest-first with original-casing matchedQvds", async () => {
    const storage = await getStorage();
    const affected = await storage.findJobsAffectedByRegistryEntry({
      filenamePattern: "factsales*.qvd",
    });
    expect(affected.map((a) => a.jobId)).toEqual([jobE, jobA, jobB]);
    const byId = new Map(affected.map((a) => [a.jobId, a]));
    expect(byId.get(jobA)).toMatchObject({
      jobName: "affected-completed",
      status: "completed",
      matchedQvds: ["FactSales 2026.qvd"], // DimRegion doesn't match the pattern
      placeholderCount: 2,
      submittedBy: "it-suite",
    });
    expect(byId.get(jobA)?.completedAt?.toISOString()).toBe(T2.toISOString());
    expect(byId.get(jobB)).toMatchObject({
      status: "failed",
      matchedQvds: ["factsales archive.qvd"],
      placeholderCount: 1,
    });
    expect(byId.get(jobE)).toMatchObject({
      matchedQvds: ["FactSales Bare.qvd"], // source-filename fallback row
      placeholderCount: 1,
    });
  });

  it("a dir-pinned entry skips jobs whose evidence contradicts the pin, keeps evidence-free jobs (Task #417)", async () => {
    // Three jobs sharing one basename that no other fixture matches:
    //   finance dir evidence → compatible with the pin → kept
    //   marketing dir evidence → contradicts the pin → skipped
    //   bare upload, no dir/hash evidence → kept (never silently dropped)
    const jobFin = await seedJob({
      name: "pin-keep-matching-dir",
      status: "completed",
      loadScript: "LOAD * FROM [lib://finance/data/PinnedSales.qvd] (qvd);",
      placeholder: 1,
      completedAt: T3,
    });
    const jobMkt = await seedJob({
      name: "pin-skip-contradicted",
      status: "completed",
      loadScript: "LOAD * FROM [lib://marketing/data/PinnedSales.qvd] (qvd);",
      placeholder: 1,
      completedAt: T2,
    });
    const jobBare = await seedJob({
      name: "pin-keep-no-evidence",
      status: "completed",
      placeholder: 1,
      completedAt: T1,
      sourceFileName: "PinnedSales.qvd",
    });
    const storage = await getStorage();

    const pinned = await storage.findJobsAffectedByRegistryEntry({
      filenamePattern: "PinnedSales.qvd",
      sourceDirPath: "finance/data",
    });
    expect(pinned.map((a) => a.jobId)).toEqual([jobFin, jobBare]);

    // Unpinned entry: legacy behavior — all three match.
    const unpinned = await storage.findJobsAffectedByRegistryEntry({
      filenamePattern: "PinnedSales.qvd",
    });
    expect(unpinned.map((a) => a.jobId)).toEqual([jobFin, jobMkt, jobBare]);
  });

  it("preserves script extraction order in matchedQvds (not alphabetical)", async () => {
    const id = await seedJob({
      name: "affected-order",
      status: "completed",
      loadScript: [
        "LOAD * FROM [ZZZ Alpha.qvd] (qvd);",
        "LOAD * FROM [AAA Beta.qvd] (qvd);",
      ].join("\n"),
      placeholder: 1,
      completedAt: T3,
    });
    const storage = await getStorage();
    // matchPattern is a single-star glob — "*a.qvd" (suffix match) covers
    // both basenames while staying clear of other fixtures in this suite.
    const affected = await storage.findJobsAffectedByRegistryEntry({
      filenamePattern: "*a.qvd",
    });
    const mine = affected.find((a) => a.jobId === id);
    expect(mine?.matchedQvds).toEqual(["ZZZ Alpha.qvd", "AAA Beta.qvd"]);
  });

  it("returns [] when nothing matches the pattern", async () => {
    const storage = await getStorage();
    expect(
      await storage.findJobsAffectedByRegistryEntry({ filenamePattern: "no-such-file-*.qvd" }),
    ).toEqual([]);
  });
});

describe("backfill for pre-index history", () => {
  let legacyProducer = "";
  let legacyBare = "";

  /** Raw barrel insert — simulates rows written before job_qvd_index existed. */
  async function rawLegacyJob(opts: {
    name: string;
    status: string;
    report: unknown | string | null;
    sourceFileName?: string;
    completedAt?: Date | null;
  }): Promise<string> {
    const db = await barrelDb();
    const row = await db
      .insertInto("conversion_jobs")
      .values({
        name: opts.name,
        status: opts.status,
        source_file_name: opts.sourceFileName ?? `${opts.name}.qvf`,
        source_file_size: 10,
        source_file_type: "qvf",
        source_file_path: `/legacy/${opts.name}`,
        submitted_by: "legacy",
        completed_at: opts.completedAt === undefined ? new Date("2025-12-01T00:00:00Z") : opts.completedAt,
        conversion_report:
          opts.report == null
            ? null
            : typeof opts.report === "string"
              ? opts.report
              : JSON.stringify(opts.report),
      } as any)
      .$call(returnAll)
      .executeTakeFirstOrThrow();
    return (row as any).id as string;
  }

  beforeAll(async () => {
    legacyProducer = await rawLegacyJob({
      name: "legacy-producer",
      status: "completed",
      report: makeReport({
        loadScript: "STORE L INTO [LegacyOut.qvd] (qvd);",
        placeholder: 0,
      }),
    });
    legacyBare = await rawLegacyJob({
      name: "legacy-bare",
      status: "completed",
      report: makeReport({ placeholder: 4 }),
      sourceFileName: "LegacyBare.qvd",
    });
    // NB: a CHECK constraint (ISJSON on mssql, json_valid on sqlite) means
    // truly unparseable JSON can't exist in a real DB — junk SHAPE can.
    await rawLegacyJob({
      name: "legacy-junk-shape",
      status: "completed",
      report: '{"not":"a conversion report"}',
    });
    await rawLegacyJob({ name: "legacy-reportless", status: "failed", report: null });
  });

  it("legacy jobs are invisible to the indexed lookups until backfilled", async () => {
    const storage = await getStorage();
    expect(await storage.findJobsStoringQvds(["LegacyOut.qvd"])).toEqual([]);
    expect(
      await storage.findJobsAffectedByRegistryEntry({ filenamePattern: "legacybare*.qvd" }),
    ).toEqual([]);
  });

  it("backfill indexes legacy reports, sets the marker, and is skipped on re-run", async () => {
    const db = await barrelDb();
    const { backfillJobQvdIndex, JOB_QVD_INDEX_BACKFILL_MARKER_KEY } = await import(
      "./jobQvdIndexSync"
    );
    // Small pageSize exercises keyset pagination across every seeded job.
    const first = await backfillJobQvdIndex(db, { pageSize: 3, log: () => {} });
    expect(first.skipped).toBe(false);
    expect(first.failedJobs).toBe(0);
    expect(first.scanned).toBeGreaterThanOrEqual(3); // all report-carrying jobs, legacy included
    expect(first.indexedRows).toBeGreaterThan(0);

    const marker = await db
      .selectFrom("app_settings")
      .select(["value"])
      .where("key", "=", JOB_QVD_INDEX_BACKFILL_MARKER_KEY)
      .executeTakeFirst();
    expect(marker?.value).toBe("1");

    const storage = await getStorage();
    const producers = await storage.findJobsStoringQvds(["LegacyOut.qvd"]);
    expect(producers.map((p) => p.jobId)).toEqual([legacyProducer]);
    const affected = await storage.findJobsAffectedByRegistryEntry({
      filenamePattern: "legacybare*.qvd",
    });
    expect(affected.map((a) => a.jobId)).toEqual([legacyBare]);
    // Junk-shaped report → indexed as zero rows, but never fails the run.
    const second = await backfillJobQvdIndex(db, { log: () => {} });
    expect(second.skipped).toBe(true);
  });

  it("force re-run is idempotent (no duplicate rows) and re-stamps already-indexed jobs", async () => {
    const db = await barrelDb();
    const { backfillJobQvdIndex } = await import("./jobQvdIndexSync");
    const before = await indexRows(legacyProducer);
    const forced = await backfillJobQvdIndex(db, { force: true, log: () => {} });
    expect(forced.skipped).toBe(false);
    expect(forced.failedJobs).toBe(0);
    const after = await indexRows(legacyProducer);
    expect(after).toEqual(before);
    expect(after.map((r) => `${r.relation}:${r.basename}`)).toEqual([
      "ref:LegacyOut.qvd",
      "store:LegacyOut.qvd",
    ]);
  });

  it("bumping the marker key re-indexes on next boot: a previous-version row never suppresses the run (Task #397)", async () => {
    const db = await barrelDb();
    const { backfillJobQvdIndex, JOB_QVD_INDEX_BACKFILL_MARKER_KEY } = await import(
      "./jobQvdIndexSync"
    );
    // The re-index contract hangs on the VERSIONED key: readMarker only
    // honors the current constant, so after a parser change bumps the
    // suffix, the old version's completion row is inert and boot re-runs
    // the (idempotent) backfill. Simulate the moment right after a bump:
    // completion recorded under the previous version only.
    expect(JOB_QVD_INDEX_BACKFILL_MARKER_KEY).toMatch(/_v\d+$/);
    const previousVersionKey = JOB_QVD_INDEX_BACKFILL_MARKER_KEY.replace(/_v\d+$/, "_v0");
    await db
      .deleteFrom("app_settings")
      .where("key", "=", JOB_QVD_INDEX_BACKFILL_MARKER_KEY)
      .execute();
    await db
      .insertInto("app_settings")
      .values({ key: previousVersionKey, value: "1", updated_by: "system" } as any)
      .execute();
    // Prove the run really re-indexes: wipe one legacy job's rows first,
    // as if they'd been stamped by the old parser and needed replacing.
    await db.deleteFrom("job_qvd_index").where("job_id", "=", legacyProducer).execute();

    const run = await backfillJobQvdIndex(db, { log: () => {} });
    expect(run.skipped).toBe(false);
    expect(run.failedJobs).toBe(0);
    expect((await indexRows(legacyProducer)).map((r) => `${r.relation}:${r.basename}`)).toEqual([
      "ref:LegacyOut.qvd",
      "store:LegacyOut.qvd",
    ]);

    // Completion lands under the CURRENT key; the stale row stays inert
    // (and harmless) under the old one.
    const markers = await db
      .selectFrom("app_settings")
      .select(["key", "value"])
      .where("key", "in", [JOB_QVD_INDEX_BACKFILL_MARKER_KEY, previousVersionKey])
      .execute();
    expect(new Map(markers.map((r: any) => [r.key, r.value]))).toEqual(
      new Map([
        [JOB_QVD_INDEX_BACKFILL_MARKER_KEY, "1"],
        [previousVersionKey, "1"],
      ]),
    );
    // And the fresh current-key marker suppresses the next boot again.
    expect((await backfillJobQvdIndex(db, { log: () => {} })).skipped).toBe(true);
  });
});
