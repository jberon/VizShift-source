/**
 * Task #395 — job_qvd_index end-to-end against a REAL SQL Server.
 *
 * MSSQL twin of `jobQvdIndex.integration.test.ts` (the sqlite parity
 * suite): same write-path stamping contracts, same producer-lookup and
 * impact-scan parity fixtures, same backfill semantics — but exercised
 * on the enterprise engine where a distinct class of bugs lives (DDL
 * details, TOP translation, OUTPUT clauses, UNIQUEIDENTIFIER casing,
 * transaction semantics under tedious). Fixture names are TAG-scoped so
 * exact-result assertions hold on a shared test database.
 *
 * GATED by `RUN_MSSQL_INTEGRATION=1`. CI brings up an MSSQL service
 * container in `.github/workflows/ci.yml` and sets the gate; the dev
 * sandbox (no container) auto-skips. Locally: run against a dedicated
 * `vizshift_test` DB with `--fileParallelism=false`.
 *
 * Holds the shared `qs_test_serializer` applock for the full duration to
 * serialize against the other gated suites touching `conversion_jobs`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { db } from "../db.mssql";
import { storage } from "./index";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";
// Lowercase tag: registry filename patterns are matched case-insensitively,
// and a lowercase tag keeps the pattern literals readable.
const TAG = `qvdix${process.pid}${Date.now().toString(36)}`;
const insertedJobIds: string[] = [];

const lc = (s: string) => s.toLowerCase();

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
  const job = await storage.createConversionJob({
    name: `${TAG}_${opts.name}`,
    status: "pending",
    priority: "normal",
    progress: 0,
    sourceFileName: opts.sourceFileName ?? `${TAG}_${opts.name}.qvf`,
    sourceFileSize: 10,
    sourceFileType: "qvf",
    sourceFilePath: `/it/${TAG}_${opts.name}`,
    submittedBy: `${TAG}-suite`,
  } as any);
  insertedJobIds.push(job.id);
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
  return await db
    .selectFrom("job_qvd_index")
    .select(["relation", "basename", "basename_lower", "ord", "placeholder_count"])
    .where("job_id", "=", jobId)
    .orderBy("relation")
    .orderBy("ord")
    .execute();
}

async function cleanupInsertedJobs() {
  for (let i = 0; i < insertedJobIds.length; i += 200) {
    const chunk = insertedJobIds.slice(i, i + 200);
    await db.deleteFrom("conversion_jobs").where("id", "in", chunk).execute();
  }
}

describe.skipIf(!GATED)("job_qvd_index (real SQL Server)", () => {
  let lockHeld = false;

  beforeAll(async () => {
    await sql.raw(
      "EXEC sp_getapplock @Resource='qs_test_serializer', @LockMode='Exclusive', @LockOwner='Session', @LockTimeout=60000",
    ).execute(db);
    lockHeld = true;
  }, 70_000);

  afterAll(async () => {
    await cleanupInsertedJobs();
    if (lockHeld) {
      // Best-effort release: pooled connection may differ from the acquirer.
      await sql
        .raw("EXEC sp_releaseapplock @Resource='qs_test_serializer', @LockOwner='Session'")
        .execute(db)
        .catch((err: unknown) => {
          if (!String((err as Error)?.message ?? err).includes("not currently held")) throw err;
        });
    }
  }, 60_000);

  describe("write-path stamping", () => {
    it("createConversionJob with a report present stamps in the same transaction", async () => {
      const job = await storage.createConversionJob({
        name: `${TAG}_create-with-report`,
        status: "completed",
        priority: "normal",
        progress: 100,
        sourceFileName: `${TAG}_cwr.qvf`,
        sourceFileSize: 10,
        sourceFileType: "qvf",
        sourceFilePath: `/it/${TAG}_cwr`,
        submittedBy: `${TAG}-suite`,
        conversionReport: makeReport({
          loadScript: `STORE C INTO [${TAG}_CreateOut.qvd] (qvd);`,
          placeholder: 3,
        }),
      } as any);
      insertedJobIds.push(job.id);
      const rows = await indexRows(job.id);
      expect(rows.map((r) => `${r.relation}:${r.basename}:${r.placeholder_count}`)).toEqual([
        `ref:${TAG}_CreateOut.qvd:3`,
        `store:${TAG}_CreateOut.qvd:3`,
      ]);
    });

    it("updateConversionJob stamps refs+stores; re-stamp replaces; null report clears", async () => {
      const id = await seedJob({
        name: "stamp-basic",
        status: "completed",
        loadScript: [
          `LOAD * FROM [lib://qvd/${TAG}_InputOne.qvd] (qvd);`,
          `STORE T INTO [out/${TAG}_OutputOne.qvd] (qvd);`,
        ].join("\n"),
        placeholder: 2,
      });
      let rows = await indexRows(id);
      expect(rows).toEqual([
        { relation: "ref", basename: `${TAG}_InputOne.qvd`, basename_lower: lc(`${TAG}_InputOne.qvd`), ord: 0, placeholder_count: 2 },
        { relation: "ref", basename: `${TAG}_OutputOne.qvd`, basename_lower: lc(`${TAG}_OutputOne.qvd`), ord: 1, placeholder_count: 2 },
        { relation: "store", basename: `${TAG}_OutputOne.qvd`, basename_lower: lc(`${TAG}_OutputOne.qvd`), ord: 0, placeholder_count: 2 },
      ]);

      await storage.updateConversionJob(id, {
        conversionReport: makeReport({
          loadScript: `LOAD * FROM [${TAG}_Replacement.qvd] (qvd);`,
          placeholder: 0,
        }) as any,
      });
      rows = await indexRows(id);
      expect(rows).toEqual([
        { relation: "ref", basename: `${TAG}_Replacement.qvd`, basename_lower: lc(`${TAG}_Replacement.qvd`), ord: 0, placeholder_count: 0 },
      ]);

      await storage.updateConversionJob(id, { conversionReport: null as any });
      expect(await indexRows(id)).toEqual([]);
    });

    it("completeConversionJobWithSuite stamps inside its transaction", async () => {
      const job = await storage.createConversionJob({
        name: `${TAG}_stamp-complete-suite`,
        status: "pending",
        priority: "normal",
        progress: 0,
        sourceFileName: `${TAG}_suite.qvf`,
        sourceFileSize: 10,
        sourceFileType: "qvf",
        sourceFilePath: `/it/${TAG}_suite`,
        submittedBy: `${TAG}-suite`,
      } as any);
      insertedJobIds.push(job.id);
      const result = await storage.completeConversionJobWithSuite({
        jobId: job.id,
        workerId: null,
        updates: {
          status: "completed" as any,
          completedAt: new Date(),
          conversionReport: makeReport({
            loadScript: `STORE S INTO [${TAG}_SuiteOut.qvd] (qvd);`,
            placeholder: 1,
          }) as any,
        },
        autoRules: [],
        audits: [],
      });
      expect(result?.job.id.toLowerCase()).toBe(job.id.toLowerCase());
      const rows = await indexRows(job.id);
      expect(rows.map((r) => `${r.relation}:${r.basename}`)).toEqual([
        `ref:${TAG}_SuiteOut.qvd`,
        `store:${TAG}_SuiteOut.qvd`,
      ]);
    });

    it("updateOwnedJob stamps only when the lease matches", async () => {
      const job = await storage.createConversionJob({
        name: `${TAG}_stamp-owned`,
        status: "pending",
        priority: "normal",
        progress: 0,
        sourceFileName: `${TAG}_owned.qvf`,
        sourceFileSize: 10,
        sourceFileType: "qvf",
        sourceFilePath: `/it/${TAG}_owned`,
        submittedBy: `${TAG}-suite`,
      } as any);
      insertedJobIds.push(job.id);
      await db
        .updateTable("conversion_jobs")
        .set({ worker_id: `${TAG}-w-1`, status: "generating" } as any)
        .where("id", "=", job.id)
        .execute();

      const wrongWorker = await storage.updateOwnedJob(job.id, `${TAG}-w-2`, {
        conversionReport: makeReport({ loadScript: `STORE X INTO [${TAG}_Lost.qvd] (qvd);` }) as any,
      });
      expect(wrongWorker).toBeUndefined();
      expect(await indexRows(job.id)).toEqual([]);

      const owned = await storage.updateOwnedJob(job.id, `${TAG}-w-1`, {
        conversionReport: makeReport({
          loadScript: `STORE X INTO [${TAG}_OwnedOut.qvd] (qvd);`,
          placeholder: 0,
        }) as any,
      });
      expect(owned?.id.toLowerCase()).toBe(job.id.toLowerCase());
      const rows = await indexRows(job.id);
      expect(rows.map((r) => `${r.relation}:${r.basename}`)).toEqual([
        `ref:${TAG}_OwnedOut.qvd`,
        `store:${TAG}_OwnedOut.qvd`,
      ]);
    });

    it("deleting a job cascades its index rows (FK ON DELETE CASCADE)", async () => {
      const id = await seedJob({
        name: "stamp-cascade",
        status: "completed",
        loadScript: `LOAD * FROM [${TAG}_CascadeMe.qvd] (qvd);`,
        placeholder: 0,
      });
      expect((await indexRows(id)).length).toBeGreaterThan(0);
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
      `STORE Sales INTO [warehouse/${TAG}_ProdShared.qvd] (qvd);`,
      `STORE Extra INTO 'monthly/${TAG}_ProdExtra.qvd' (qvd);`,
    ].join("\n");

    beforeAll(async () => {
      producerOld = await seedJob({
        name: "producer-old",
        status: "completed",
        loadScript: `STORE Sales INTO [old/${TAG}_PRODSHARED.QVD] (qvd);`,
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
        loadScript: `STORE Solo INTO [${TAG}_ProdSolo.qvd] (qvd);`,
        placeholder: 0,
        completedAt: T3,
      });
      await seedJob({
        name: "producer-failed",
        status: "failed",
        loadScript: `STORE F INTO [${TAG}_ProdFailedOnly.qvd] (qvd);`,
        placeholder: 0,
        completedAt: T3,
      });
      await seedJob({
        name: "producer-nulldate",
        status: "completed",
        loadScript: `STORE Sales INTO [null/${TAG}_ProdShared.qvd] (qvd);`,
        placeholder: 0,
        completedAt: null,
      });
    }, 60_000);

    it("newest completed producer wins; caller casing echoed; loadScript from the winner's report", async () => {
      const hits = await storage.findJobsStoringQvds([`${TAG}_PRODSHARED.qvd`]);
      expect(hits).toHaveLength(1);
      expect(hits[0].jobId.toLowerCase()).toBe(producerNew.toLowerCase());
      expect(hits[0].jobName).toBe(`${TAG}_producer-new`);
      expect(hits[0].basename).toBe(`${TAG}_PRODSHARED.qvd`); // caller's casing, not the stored one
      expect(hits[0].loadScript).toBe(NEW_SCRIPT);
      expect(hits[0].completedAt?.toISOString()).toBe(T2.toISOString());
    });

    it("excludeJobId falls back to the next-newest producer", async () => {
      const hits = await storage.findJobsStoringQvds([`${TAG}_ProdShared.qvd`], {
        excludeJobId: producerNew,
      });
      expect(hits).toHaveLength(1);
      expect(hits[0].jobId.toLowerCase()).toBe(producerOld.toLowerCase());
    });

    it("completed_unverified qualifies as a producer; failed never does", async () => {
      const solo = await storage.findJobsStoringQvds([`${TAG}_ProdSolo.qvd`]);
      expect(solo.map((h) => h.jobId.toLowerCase())).toEqual([producerUnverified.toLowerCase()]);
      expect(await storage.findJobsStoringQvds([`${TAG}_ProdFailedOnly.qvd`])).toEqual([]);
    });

    it("multi-basename lookups return newest-job-first, blank inputs skipped", async () => {
      const hits = await storage.findJobsStoringQvds([
        `${TAG}_ProdExtra.qvd`,
        "  ",
        `${TAG}_ProdSolo.qvd`,
        `${TAG}_ProdNeverStored.qvd`,
      ]);
      expect(hits.map((h) => `${h.basename}@${h.jobName}`)).toEqual([
        `${TAG}_ProdSolo.qvd@${TAG}_producer-unverified`, // T3
        `${TAG}_ProdExtra.qvd@${TAG}_producer-new`, // T2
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
          `LOAD * FROM [${TAG}_FactSales 2026.qvd] (qvd);`,
          `LOAD * FROM [${TAG}_DimRegion.qvd] (qvd);`,
        ].join("\n"),
        placeholder: 2,
        completedAt: T2,
      });
      jobB = await seedJob({
        name: "affected-failed",
        status: "failed",
        loadScript: `LOAD * FROM [${TAG}_factsales archive.qvd] (qvd);`,
        placeholder: 1,
        completedAt: T1,
      });
      // Placeholder-free → never affected.
      await seedJob({
        name: "affected-zero-placeholder",
        status: "completed",
        loadScript: `LOAD * FROM [${TAG}_FactSales Zero.qvd] (qvd);`,
        placeholder: 0,
        completedAt: T2,
      });
      // Still pending (active) → excluded even though it matches.
      await seedJob({
        name: "affected-still-pending",
        loadScript: `LOAD * FROM [${TAG}_FactSales Pending.qvd] (qvd);`,
        placeholder: 5,
        completedAt: null,
      });
      // Bare .qvd upload: no script; matches via source filename fallback.
      jobE = await seedJob({
        name: "affected-bare-upload",
        status: "completed",
        placeholder: 1,
        completedAt: T3,
        sourceFileName: `${TAG}_FactSales Bare.qvd`,
      });
    }, 60_000);

    it("matches placeholder-carrying terminal jobs newest-first with original-casing matchedQvds", async () => {
      const affected = await storage.findJobsAffectedByRegistryEntry({
        filenamePattern: `${TAG}_factsales*.qvd`,
      });
      expect(affected.map((a) => a.jobId.toLowerCase())).toEqual(
        [jobE, jobA, jobB].map((id) => id.toLowerCase()),
      );
      const byId = new Map(affected.map((a) => [a.jobId.toLowerCase(), a]));
      expect(byId.get(jobA.toLowerCase())).toMatchObject({
        jobName: `${TAG}_affected-completed`,
        status: "completed",
        matchedQvds: [`${TAG}_FactSales 2026.qvd`], // DimRegion doesn't match the pattern
        placeholderCount: 2,
        submittedBy: `${TAG}-suite`,
      });
      expect(byId.get(jobA.toLowerCase())?.completedAt?.toISOString()).toBe(T2.toISOString());
      expect(byId.get(jobB.toLowerCase())).toMatchObject({
        status: "failed",
        matchedQvds: [`${TAG}_factsales archive.qvd`],
        placeholderCount: 1,
      });
      expect(byId.get(jobE.toLowerCase())).toMatchObject({
        matchedQvds: [`${TAG}_FactSales Bare.qvd`], // source-filename fallback row
        placeholderCount: 1,
      });
    });

    it("preserves script extraction order in matchedQvds (not alphabetical)", async () => {
      const id = await seedJob({
        name: "affected-order",
        status: "completed",
        loadScript: [
          `LOAD * FROM [${TAG}_ZZZ Alpha.qvd] (qvd);`,
          `LOAD * FROM [${TAG}_AAA Beta.qvd] (qvd);`,
        ].join("\n"),
        placeholder: 1,
        completedAt: T3,
      });
      // Single-star suffix glob covering both basenames, scoped by TAG.
      const affected = await storage.findJobsAffectedByRegistryEntry({
        filenamePattern: `${TAG}_*a.qvd`,
      });
      const mine = affected.find((a) => a.jobId.toLowerCase() === id.toLowerCase());
      expect(mine?.matchedQvds).toEqual([`${TAG}_ZZZ Alpha.qvd`, `${TAG}_AAA Beta.qvd`]);
    });

    it("returns [] when nothing matches the pattern", async () => {
      expect(
        await storage.findJobsAffectedByRegistryEntry({
          filenamePattern: `${TAG}_no-such-file-*.qvd`,
        }),
      ).toEqual([]);
    });
  });

  describe("backfill for pre-index history", () => {
    let legacyProducer = "";
    let legacyBare = "";

    /** Raw insert — simulates rows written before job_qvd_index existed. */
    async function rawLegacyJob(opts: {
      name: string;
      status: string;
      report: unknown | string | null;
      sourceFileName?: string;
      completedAt?: Date | null;
    }): Promise<string> {
      const id = randomUUID();
      insertedJobIds.push(id);
      await db
        .insertInto("conversion_jobs")
        .values({
          id,
          name: `${TAG}_${opts.name}`,
          status: opts.status,
          source_file_name: opts.sourceFileName ?? `${TAG}_${opts.name}.qvf`,
          source_file_size: 10,
          source_file_type: "qvf",
          source_file_path: `/legacy/${TAG}_${opts.name}`,
          submitted_by: `${TAG}-legacy`,
          completed_at:
            opts.completedAt === undefined ? new Date("2025-12-01T00:00:00Z") : opts.completedAt,
          conversion_report:
            opts.report == null
              ? null
              : typeof opts.report === "string"
                ? opts.report
                : JSON.stringify(opts.report),
        } as any)
        .execute();
      return id;
    }

    beforeAll(async () => {
      // Reset the completion marker so the non-force path actually runs;
      // an earlier install-wide backfill may have set it on this DB.
      const { JOB_QVD_INDEX_BACKFILL_MARKER_KEY } = await import("./jobQvdIndexSync");
      await db
        .deleteFrom("app_settings")
        .where("key", "=", JOB_QVD_INDEX_BACKFILL_MARKER_KEY)
        .execute();

      legacyProducer = await rawLegacyJob({
        name: "legacy-producer",
        status: "completed",
        report: makeReport({
          loadScript: `STORE L INTO [${TAG}_LegacyOut.qvd] (qvd);`,
          placeholder: 0,
        }),
      });
      legacyBare = await rawLegacyJob({
        name: "legacy-bare",
        status: "completed",
        report: makeReport({ placeholder: 4 }),
        sourceFileName: `${TAG}_LegacyBare.qvd`,
      });
      // The ISJSON CHECK constraint means truly unparseable JSON can't
      // exist in a real DB — junk SHAPE can.
      await rawLegacyJob({
        name: "legacy-junk-shape",
        status: "completed",
        report: '{"not":"a conversion report"}',
      });
      await rawLegacyJob({ name: "legacy-reportless", status: "failed", report: null });
    }, 60_000);

    it("legacy jobs are invisible to the indexed lookups until backfilled", async () => {
      expect(await storage.findJobsStoringQvds([`${TAG}_LegacyOut.qvd`])).toEqual([]);
      expect(
        await storage.findJobsAffectedByRegistryEntry({
          filenamePattern: `${TAG}_legacybare*.qvd`,
        }),
      ).toEqual([]);
    });

    it(
      "backfill indexes legacy reports, sets the marker, and is skipped on re-run",
      async () => {
        const { backfillJobQvdIndex, JOB_QVD_INDEX_BACKFILL_MARKER_KEY } = await import(
          "./jobQvdIndexSync"
        );
        // Small pageSize exercises keyset pagination in SQL Server's own
        // UNIQUEIDENTIFIER order (byte-group order, not JS string order —
        // completeness is the invariant, not the visit sequence).
        const first = await backfillJobQvdIndex(db as any, { pageSize: 3, log: () => {} });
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

        const producers = await storage.findJobsStoringQvds([`${TAG}_LegacyOut.qvd`]);
        expect(producers.map((p) => p.jobId.toLowerCase())).toEqual([
          legacyProducer.toLowerCase(),
        ]);
        const affected = await storage.findJobsAffectedByRegistryEntry({
          filenamePattern: `${TAG}_legacybare*.qvd`,
        });
        expect(affected.map((a) => a.jobId.toLowerCase())).toEqual([legacyBare.toLowerCase()]);
        // Junk-shaped report → indexed as zero rows, but never fails the run.
        const second = await backfillJobQvdIndex(db as any, { log: () => {} });
        expect(second.skipped).toBe(true);
      },
      120_000,
    );

    it(
      "force re-run is idempotent (no duplicate rows) and re-stamps already-indexed jobs",
      async () => {
        const { backfillJobQvdIndex } = await import("./jobQvdIndexSync");
        const before = await indexRows(legacyProducer);
        const forced = await backfillJobQvdIndex(db as any, { force: true, log: () => {} });
        expect(forced.skipped).toBe(false);
        expect(forced.failedJobs).toBe(0);
        const after = await indexRows(legacyProducer);
        expect(after).toEqual(before);
        expect(after.map((r) => `${r.relation}:${r.basename}`)).toEqual([
          `ref:${TAG}_LegacyOut.qvd`,
          `store:${TAG}_LegacyOut.qvd`,
        ]);
      },
      120_000,
    );
  });
});
