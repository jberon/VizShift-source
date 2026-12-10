/**
 * Task #553 (draft #23) — `replaceDataMappingsForJob` is the crash-safe,
 * idempotent mapping write the worker uses mid-conversion.
 *
 * The mapping write happens in the `converting` phase, long before the
 * atomic completion transaction — so a worker crash + requeue re-runs it.
 * The legacy append (`createDataMappings`) duplicated every field mapping
 * on each retry. This suite proves, against a REAL scratch SQLite database
 * (real migrations, real transactions, no mocks):
 *   1. re-running the replace is idempotent (no duplicate rows),
 *   2. it heals duplicates a legacy append already left behind,
 *   3. delete+insert is atomic (a failed insert rolls the delete back),
 *   4. the lease guard writes NOTHING for a worker that lost the job.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { __resetDbProviderCacheForTests } from "../db/provider";
import { ensureSqliteReady, __resetSqliteBootForTests } from "../db/sqliteBoot";

let tmp: string;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-sqlite-datamaps-it-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady();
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

async function getStorage() {
  const { storage } = await import("./index");
  return storage;
}

async function seedJob(name: string, workerId?: string): Promise<string> {
  const storage = await getStorage();
  const job = await storage.createConversionJob({
    name,
    status: "pending",
    priority: "normal",
    progress: 0,
    sourceFileName: `${name}.qvd`,
    sourceFileSize: 10,
    sourceFileType: "qvd",
    sourceFilePath: `/it/${name}`,
    submittedBy: "it-suite",
  } as any);
  if (workerId) {
    await storage.updateConversionJob(job.id, { workerId } as any);
  }
  return job.id;
}

function mapping(jobId: string, field: string) {
  return {
    jobId,
    sourceField: field,
    sourceType: "TEXT",
    targetField: field.replace(/[^a-zA-Z0-9_]/g, "_"),
    targetType: "Text",
    transformation: null,
    warning: null,
  };
}

describe("replaceDataMappingsForJob (real sqlite)", () => {
  it("is idempotent across crash/requeue re-runs — no duplicate rows", async () => {
    const storage = await getStorage();
    const jobId = await seedJob("replace-idempotent");
    const fields = ["Alpha", "Beta", "Gamma"];
    const build = () => fields.map((f) => mapping(jobId, f));

    const first = await storage.replaceDataMappingsForJob(jobId, build());
    expect(first).not.toBeNull();
    expect(first!).toHaveLength(3);

    // Simulate the requeued attempt re-running the same phase.
    const second = await storage.replaceDataMappingsForJob(jobId, build());
    expect(second).not.toBeNull();

    const rows = await storage.getDataMappings(jobId);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.sourceField).sort()).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  it("heals duplicates a legacy append already left behind", async () => {
    const storage = await getStorage();
    const jobId = await seedJob("replace-heals-legacy");
    const build = () => ["A", "B"].map((f) => mapping(jobId, f));

    // Legacy behavior: two crash-retries appended the same set twice.
    await storage.createDataMappings(build());
    await storage.createDataMappings(build());
    expect(await storage.getDataMappings(jobId)).toHaveLength(4);

    await storage.replaceDataMappingsForJob(jobId, build());
    const rows = await storage.getDataMappings(jobId);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.sourceField).sort()).toEqual(["A", "B"]);
  });

  it("is atomic — a failing insert rolls the delete back to the previous set", async () => {
    const storage = await getStorage();
    const jobId = await seedJob("replace-atomic");
    await storage.replaceDataMappingsForJob(jobId, [
      mapping(jobId, "Keep1"),
      mapping(jobId, "Keep2"),
    ]);

    // Second row violates the data_mappings→conversion_jobs FK, so the
    // insert fails AFTER the delete ran inside the same transaction.
    await expect(
      storage.replaceDataMappingsForJob(jobId, [
        mapping(jobId, "New1"),
        mapping(randomUUID(), "OrphanRow"),
      ]),
    ).rejects.toThrow();

    const rows = await storage.getDataMappings(jobId);
    expect(rows.map((r) => r.sourceField).sort()).toEqual(["Keep1", "Keep2"]);
  });

  it("writes NOTHING and returns null when the caller no longer holds the lease", async () => {
    const storage = await getStorage();
    const jobId = await seedJob("replace-lease-guard", "w-current");
    await storage.replaceDataMappingsForJob(jobId, [mapping(jobId, "Original")], {
      ownerWorkerId: "w-current",
    });

    // A zombie attempt from a reaped worker must not touch the rows.
    const result = await storage.replaceDataMappingsForJob(
      jobId,
      [mapping(jobId, "ZombieWrite")],
      { ownerWorkerId: "w-stale" },
    );
    expect(result).toBeNull();

    const rows = await storage.getDataMappings(jobId);
    expect(rows).toHaveLength(1);
    expect(rows[0].sourceField).toBe("Original");
  });

  it("rejects an old generation even when the restarted process reused the same worker id", async () => {
    const storage = await getStorage();
    const jobId = await seedJob("replace-generation-guard", "w-reused");
    await storage.updateConversionJob(jobId, { attemptGeneration: 5 } as any);
    await storage.replaceDataMappingsForJob(jobId, [mapping(jobId, "Original")], {
      ownerWorkerId: "w-reused",
      expectedGeneration: 5,
    });

    await storage.updateConversionJob(jobId, { attemptGeneration: 6 } as any);
    const stale = await storage.replaceDataMappingsForJob(
      jobId,
      [mapping(jobId, "ZombieWrite")],
      { ownerWorkerId: "w-reused", expectedGeneration: 5 },
    );

    expect(stale).toBeNull();
    const rows = await storage.getDataMappings(jobId);
    expect(rows).toHaveLength(1);
    expect(rows[0].sourceField).toBe("Original");
  });

  it("current lease holder passes the guard; empty replacement clears the set", async () => {
    const storage = await getStorage();
    const jobId = await seedJob("replace-owner-ok", "w-mine");
    const written = await storage.replaceDataMappingsForJob(
      jobId,
      [mapping(jobId, "Mine")],
      { ownerWorkerId: "w-mine" },
    );
    expect(written).not.toBeNull();
    expect(written!).toHaveLength(1);

    const cleared = await storage.replaceDataMappingsForJob(jobId, [], {
      ownerWorkerId: "w-mine",
    });
    expect(cleared).toEqual([]);
    expect(await storage.getDataMappings(jobId)).toHaveLength(0);
  });
});

describe("conversion attempt transaction fences (real sqlite)", () => {
  it("lets a current attempt update conversionReport inside the outer fence transaction", async () => {
    const storage = await getStorage();
    const jobId = await seedJob("derived-report-transaction", "w-report");
    await storage.updateConversionJob(jobId, {
      attemptGeneration: 6,
      status: "converting",
    } as any);

    const report = JSON.stringify({ generation: 6, status: "current" });
    const updated = await storage.runConversionAttemptMutation({
      jobId,
      workerId: "w-report",
      expectedGeneration: 6,
      mutate: (s) => s.updateOwnedJob(
        jobId,
        "w-report",
        { conversionReport: report, progress: 75 },
        6,
      ),
    });

    expect(updated?.conversionReport).toBe(report);
    expect((await storage.getConversionJob(jobId))?.conversionReport).toBe(report);
  });

  it("does not invoke a derived mutation for a stale same-worker generation", async () => {
    const storage = await getStorage();
    const jobId = await seedJob("derived-generation-guard", "w-reused");
    await storage.updateConversionJob(jobId, {
      attemptGeneration: 8,
      status: "converting",
    } as any);

    let invoked = false;
    const stale = await storage.runConversionAttemptMutation({
      jobId,
      workerId: "w-reused",
      expectedGeneration: 7,
      mutate: async (s) => {
        invoked = true;
        return s.createDataSource({
          name: "must-not-exist",
          type: "database",
        } as any);
      },
    });

    expect(stale).toBeNull();
    expect(invoked).toBe(false);
    expect((await storage.getDataSources()).some((d) => d.name === "must-not-exist")).toBe(false);
  });

  it("does not let an old completed generation reset a downstream sidecar row", async () => {
    const storage = await getStorage();
    const jobId = await seedJob("completed-generation-guard");
    await storage.updateConversionJob(jobId, {
      attemptGeneration: 12,
      status: "completed",
    } as any);
    await storage.enqueuePbixPostprocessJob({
      jobId,
      outputFilePath: "/output/original.pbix",
      outputFileName: "original.pbix",
    });

    let invoked = false;
    const stale = await storage.runCompletedConversionMutation({
      jobId,
      expectedGeneration: 11,
      mutate: async (s) => {
        invoked = true;
        return s.enqueuePbixPostprocessJob({
          jobId,
          outputFilePath: "/output/stale.pbix",
          outputFileName: "stale.pbix",
        });
      },
    });

    expect(stale).toBeNull();
    expect(invoked).toBe(false);
    const sidecar = await storage.getPbixPostprocessJobByConversionId(jobId);
    expect(sidecar?.outputFileName).toBe("original.pbix");
  });

  it("allows baseline publication only for the current terminal generation", async () => {
    const storage = await getStorage();
    const jobId = await seedJob("baseline-generation-guard");
    await storage.updateConversionJob(jobId, {
      attemptGeneration: 4,
      status: "completed_unverified",
    } as any);

    const published = await storage.runCompletedConversionMutation({
      jobId,
      expectedGeneration: 4,
      mutate: (s) =>
        s.upsertVisualBaseline({
          jobId,
          sheetId: "sheet-1",
          sheetName: "Sheet 1",
          imageObjectKey: "/objects/uploads/current",
          width: 100,
          height: 50,
          source: "qlik_rest",
        }),
    });
    expect(published).not.toBeNull();

    const stale = await storage.runCompletedConversionMutation({
      jobId,
      expectedGeneration: 3,
      mutate: (s) =>
        s.upsertVisualBaseline({
          jobId,
          sheetId: "sheet-1",
          sheetName: "Stale",
          imageObjectKey: "/objects/uploads/stale",
          width: 1,
          height: 1,
          source: "qlik_rest",
        }),
    });
    expect(stale).toBeNull();
    const rows = await storage.listVisualBaselinesForJob(jobId);
    expect(rows).toHaveLength(1);
    expect(rows[0].imageObjectKey).toBe("/objects/uploads/current");
  });
});
