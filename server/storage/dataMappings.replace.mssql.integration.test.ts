/**
 * Task #553 (draft #23) — `replaceDataMappingsForJob` against a REAL
 * SQL Server.
 *
 * MSSQL twin of `dataMappings.replace.integration.test.ts` (the sqlite
 * parity suite). The distinct class of bugs here is lock semantics under
 * READ COMMITTED: the ownership check inside the replacement transaction
 * is a same-value UPDATE on `conversion_jobs` (ownership in its WHERE
 * predicate) whose exclusive row lock must HOLD the job row until commit
 * — otherwise a reaper/admin reassignment can slip between the check and
 * the delete+insert and a stale worker's rows still land (the TOCTOU the
 * sqlite single-writer model can never exhibit). The race contract test below drives that interleaving for
 * real: whatever the timing, the final mapping set must be exactly the
 * old set (guard lost, nothing written) or exactly the new set (replace
 * committed first) — never empty, never a mix.
 *
 * GATED by `RUN_MSSQL_INTEGRATION=1` (CI service container sets it; the
 * dev sandbox auto-skips). Holds the shared `qs_test_serializer` applock
 * to serialize against the other gated suites touching `conversion_jobs`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { db } from "../db.mssql";
import { storage } from "./index";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";
const TAG = `dmrep${process.pid}${Date.now().toString(36)}`;
const insertedJobIds: string[] = [];
let releaseSerializer: (() => void) | undefined;
let serializerTask: Promise<void> | undefined;

async function seedJob(name: string, workerId?: string): Promise<string> {
  const job = await storage.createConversionJob({
    name: `${TAG}_${name}`,
    status: "pending",
    priority: "normal",
    progress: 0,
    sourceFileName: `${TAG}_${name}.qvd`,
    sourceFileSize: 10,
    sourceFileType: "qvd",
    sourceFilePath: `/it/${TAG}_${name}`,
    submittedBy: `${TAG}-suite`,
  } as any);
  insertedJobIds.push(job.id);
  if (workerId) {
    await db
      .updateTable("conversion_jobs")
      .set({ worker_id: workerId })
      .where("id", "=", job.id)
      .execute();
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

async function cleanupInsertedJobs() {
  for (let i = 0; i < insertedJobIds.length; i += 200) {
    const chunk = insertedJobIds.slice(i, i + 200);
    // These tables deliberately use NO ACTION / nullable job references.
    // Remove suite-owned rows before deleting their jobs.
    await db.deleteFrom("metering_events").where("job_id", "in", chunk).execute();
    await db.deleteFrom("lineage_dispatch_outbox").where("job_id", "in", chunk).execute();
    await db.deleteFrom("conversion_jobs").where("id", "in", chunk).execute();
  }
}

async function waitForSqlLockWait(contextHex: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const result = await sql.raw(`
      SELECT r.wait_type
      FROM sys.dm_exec_requests AS r
      INNER JOIN sys.dm_exec_sessions AS s ON s.session_id = r.session_id
      WHERE s.context_info = 0x${contextHex}
        AND r.wait_type LIKE 'LCK_M_%'
    `).execute(db);
    if (result.rows.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Competing SQL Server session did not reach a row-lock wait");
}

describe.skipIf(!GATED)("replaceDataMappingsForJob (real SQL Server)", () => {
  beforeAll(async () => {
    let acquiredResolve!: () => void;
    let acquiredReject!: (error: unknown) => void;
    const acquired = new Promise<void>((resolve, reject) => {
      acquiredResolve = resolve;
      acquiredReject = reject;
    });
    const hold = new Promise<void>((resolve) => {
      releaseSerializer = resolve;
    });
    serializerTask = db.connection().execute(async (connection) => {
      let lockHeld = false;
      try {
        const lockResult = await sql.raw(`
          DECLARE @result int;
          EXEC @result = sp_getapplock
            @Resource='qs_test_serializer',
            @LockMode='Exclusive',
            @LockOwner='Session',
            @LockTimeout=60000;
          SELECT @result AS result;
        `).execute(connection);
        const returnCode = Number((lockResult.rows[0] as any)?.result);
        if (!Number.isFinite(returnCode) || returnCode < 0) {
          throw new Error(
            `Failed to acquire SQL Server test serializer (code=${String(returnCode)})`,
          );
        }
        lockHeld = true;
        acquiredResolve();
        await hold;
      } catch (error) {
        acquiredReject(error);
        throw error;
      } finally {
        if (lockHeld) {
          await sql.raw(
            "EXEC sp_releaseapplock @Resource='qs_test_serializer', @LockOwner='Session'",
          ).execute(connection);
        }
      }
    });
    // The task is awaited in afterAll; attach a handler now so an early
    // connection failure cannot become an unhandled rejection meanwhile.
    void serializerTask.catch(() => {});
    await acquired;
  }, 70_000);

  afterAll(async () => {
    let cleanupError: unknown;
    try {
      await cleanupInsertedJobs();
    } catch (error) {
      cleanupError = error;
    } finally {
      releaseSerializer?.();
      await serializerTask;
    }
    if (cleanupError) throw cleanupError;
  }, 70_000);

  it("is idempotent across re-runs — no duplicate rows", async () => {
    const jobId = await seedJob("idempotent");
    const build = () => ["Alpha", "Beta", "Gamma"].map((f) => mapping(jobId, f));
    await storage.replaceDataMappingsForJob(jobId, build());
    await storage.replaceDataMappingsForJob(jobId, build());
    const rows = await storage.getDataMappings(jobId);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.sourceField).sort()).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  it("writes NOTHING and returns null for a stale lease", async () => {
    const jobId = await seedJob("stale-lease", "w-current");
    await storage.replaceDataMappingsForJob(jobId, [mapping(jobId, "Original")], {
      ownerWorkerId: "w-current",
    });
    const res = await storage.replaceDataMappingsForJob(
      jobId,
      [mapping(jobId, "ZombieWrite")],
      { ownerWorkerId: "w-stale" },
    );
    expect(res).toBeNull();
    const rows = await storage.getDataMappings(jobId);
    expect(rows).toHaveLength(1);
    expect(rows[0].sourceField).toBe("Original");
  });

  it("rejects an old generation when worker_id was reused", async () => {
    const jobId = await seedJob("stale-generation", "w-reused");
    await storage.updateConversionJob(jobId, { attemptGeneration: 8 } as any);
    await storage.replaceDataMappingsForJob(jobId, [mapping(jobId, "Original")], {
      ownerWorkerId: "w-reused",
      expectedGeneration: 8,
    });
    await storage.updateConversionJob(jobId, { attemptGeneration: 9 } as any);

    const res = await storage.replaceDataMappingsForJob(
      jobId,
      [mapping(jobId, "ZombieWrite")],
      { ownerWorkerId: "w-reused", expectedGeneration: 8 },
    );
    expect(res).toBeNull();
    const rows = await storage.getDataMappings(jobId);
    expect(rows).toHaveLength(1);
    expect(rows[0].sourceField).toBe("Original");
  });

  it("is atomic — a failing insert rolls the delete back", async () => {
    const jobId = await seedJob("atomic");
    await storage.replaceDataMappingsForJob(jobId, [
      mapping(jobId, "Keep1"),
      mapping(jobId, "Keep2"),
    ]);
    await expect(
      storage.replaceDataMappingsForJob(jobId, [
        mapping(jobId, "New1"),
        // FK violation (no such job) fails the insert AFTER the delete ran.
        mapping(randomUUID(), "OrphanRow"),
      ]),
    ).rejects.toThrow();
    const rows = await storage.getDataMappings(jobId);
    expect(rows.map((r) => r.sourceField).sort()).toEqual(["Keep1", "Keep2"]);
  });

  it("a concurrent worker_id reassignment never interleaves with a replacement (TOCTOU contract)", async () => {
    const jobId = await seedJob("race", "w-A");
    const SIZE = 30;
    const OLD = Array.from({ length: SIZE }, (_, i) => mapping(jobId, `old_${i}`));
    const NEW = Array.from({ length: SIZE }, (_, i) => mapping(jobId, `new_${i}`));
    const oldFields = OLD.map((m) => m.sourceField).sort();
    const newFields = NEW.map((m) => m.sourceField).sort();

    for (let round = 0; round < 6; round++) {
      // Reset: w-A owns the job and the OLD set is in place.
      await db
        .updateTable("conversion_jobs")
        .set({ worker_id: "w-A" })
        .where("id", "=", jobId)
        .execute();
      await storage.replaceDataMappingsForJob(jobId, OLD, { ownerWorkerId: "w-A" });

      // Race the owned replacement against an ownership steal.
      const [replaceRes] = await Promise.all([
        storage.replaceDataMappingsForJob(jobId, NEW, { ownerWorkerId: "w-A" }),
        db
          .updateTable("conversion_jobs")
          .set({ worker_id: "w-B" })
          .where("id", "=", jobId)
          .execute(),
      ]);

      const fields = (await storage.getDataMappings(jobId))
        .map((r) => r.sourceField)
        .sort();
      // Whatever the interleaving: full old set (guard lost, wrote nothing)
      // or full new set (replacement held the row through commit). A mixed
      // or empty result means the UPDLOCK ownership hold is broken.
      if (replaceRes === null) {
        expect(fields).toEqual(oldFields);
      } else {
        expect(fields).toEqual(newFields);
      }
    }
  }, 60_000);

  it("a reused worker id cannot let the stale generation commit any publication row", async () => {
    const jobId = await seedJob("all-publications-generation", "w-reused-all");
    await storage.updateConversionJob(jobId, {
      attemptGeneration: 41,
      status: "converting",
    } as any);

    let staleInvoked = false;
    const stale = storage.runConversionAttemptMutation({
      jobId,
      workerId: "w-reused-all",
      expectedGeneration: 40,
      mutate: async (s) => {
        staleInvoked = true;
        await s.replaceDataMappingsForJob(jobId, [mapping(jobId, "stale-derived")]);
        await s.enqueuePbixPostprocessJob({
          jobId,
          outputFilePath: `/output/${TAG}-stale.pbix`,
          outputFileName: `${TAG}-stale.pbix`,
        });
        await s.insertLineageOutbox({
          runId: `${TAG}-stale-run`,
          jobId,
          provider: "test",
          payload: { generation: 40 },
        });
        await s.recordMeteringEvent({
          orgId: TAG,
          kind: "conversion_minutes",
          amount: 40,
          jobId,
        });
        return "stale";
      },
      buildAudits: () => [{
        jobId,
        action: "conversion_progress",
        details: { generation: 40 },
        ipAddress: null,
        userAgent: null,
        userId: null,
        username: `${TAG}-stale`,
      }],
    });

    const current = storage.runConversionAttemptMutation({
      jobId,
      workerId: "w-reused-all",
      expectedGeneration: 41,
      mutate: async (s) => {
        await s.replaceDataMappingsForJob(jobId, [mapping(jobId, "current-derived")]);
        await s.enqueuePbixPostprocessJob({
          jobId,
          outputFilePath: `/output/${TAG}-current.pbix`,
          outputFileName: `${TAG}-current.pbix`,
        });
        await s.insertLineageOutbox({
          runId: `${TAG}-current-run`,
          jobId,
          provider: "test",
          payload: { generation: 41 },
        });
        await s.recordMeteringEvent({
          orgId: TAG,
          kind: "conversion_minutes",
          amount: 41,
          jobId,
        });
        return "current";
      },
      buildAudits: () => [{
        jobId,
        action: "conversion_progress",
        details: { generation: 41 },
        ipAddress: null,
        userAgent: null,
        userId: null,
        username: `${TAG}-current`,
      }],
    });

    const [staleResult, currentResult] = await Promise.all([stale, current]);
    expect(staleResult).toBeNull();
    expect(staleInvoked).toBe(false);
    expect(currentResult).toBe("current");

    expect((await storage.getDataMappings(jobId)).map((r) => r.sourceField))
      .toEqual(["current-derived"]);
    expect((await storage.getPbixPostprocessJobByConversionId(jobId))?.outputFileName)
      .toBe(`${TAG}-current.pbix`);

    const outbox = await db
      .selectFrom("lineage_dispatch_outbox")
      .select(["run_id"])
      .where("job_id", "=", jobId)
      .execute();
    expect(outbox.map((r) => r.run_id)).toEqual([`${TAG}-current-run`]);

    const meters = await db
      .selectFrom("metering_events")
      .select(["amount"])
      .where("job_id", "=", jobId)
      .execute();
    expect(meters.map((r) => Number(r.amount))).toEqual([41]);

    const audits = await db
      .selectFrom("audit_logs")
      .select(["username"])
      .where("job_id", "=", jobId)
      .execute();
    expect(audits.map((r) => r.username)).toEqual([`${TAG}-current`]);
  }, 60_000);

  it("holds the attempt fence through publication while a requeue waits", async () => {
    const jobId = await seedJob("publication-locks-requeue", "w-lock-race");
    await storage.updateConversionJob(jobId, {
      attemptGeneration: 51,
      status: "converting",
    } as any);

    let entered!: () => void;
    const insideMutation = new Promise<void>((resolve) => { entered = resolve; });
    let release!: () => void;
    const mayCommit = new Promise<void>((resolve) => { release = resolve; });

    const publication = storage.runConversionAttemptMutation({
      jobId,
      workerId: "w-lock-race",
      expectedGeneration: 51,
      mutate: async (s) => {
        await s.insertLineageOutbox({
          runId: `${TAG}-locked-publication`,
          jobId,
          provider: "test",
          payload: { generation: 51 },
        });
        entered();
        await mayCommit;
        await s.recordMeteringEvent({
          orgId: TAG,
          kind: "conversion_minutes",
          amount: 51,
          jobId,
        });
        return "published";
      },
    });

    await insideMutation;
    const sessionMarker = `${TAG}-requeue-wait`;
    const contextHex = Buffer.from(sessionMarker, "utf8").toString("hex");
    const requeue = db.connection().execute(async (connection) => {
      await sql.raw(`SET CONTEXT_INFO 0x${contextHex}`).execute(connection);
      return connection
        .updateTable("conversion_jobs")
        .set({
          status: "pending",
          progress: 0,
          worker_id: null,
          claimed_at: null,
          available_at: null,
          error_message: null,
          terminal_reason: null,
          attempt_generation: sql`COALESCE(attempt_generation, 0) + 1`,
          updated_at: new Date(),
        } as any)
        .where("id", "=", jobId)
        .executeTakeFirst();
    });
    // Positive server-side evidence: the competing statement has reached SQL
    // Server and is waiting on the X lock held by the attempt fence.
    await waitForSqlLockWait(contextHex);

    release();
    expect(await publication).toBe("published");
    expect(Number((await requeue).numUpdatedRows)).toBe(1);
    const requeued = await storage.getConversionJob(jobId);
    expect(requeued?.status).toBe("pending");
    expect(requeued?.attemptGeneration).toBe(52);

    const outbox = await db
      .selectFrom("lineage_dispatch_outbox")
      .select("run_id")
      .where("job_id", "=", jobId)
      .execute();
    const meters = await db
      .selectFrom("metering_events")
      .select("amount")
      .where("job_id", "=", jobId)
      .execute();
    expect(outbox.map((r) => r.run_id)).toEqual([`${TAG}-locked-publication`]);
    expect(meters.map((r) => Number(r.amount))).toEqual([51]);

    let staleInvoked = false;
    const stale = await storage.runConversionAttemptMutation({
      jobId,
      workerId: "w-lock-race",
      expectedGeneration: 51,
      mutate: async () => {
        staleInvoked = true;
        return true;
      },
    });
    expect(stale).toBeNull();
    expect(staleInvoked).toBe(false);
  }, 60_000);

  it("requeue and reaper generation steals stop stale attempt and terminal publication", async () => {
    const requeuedJobId = await seedJob("requeue-stops-terminal", "w-old-terminal");
    await storage.updateConversionJob(requeuedJobId, {
      attemptGeneration: 12,
      status: "completed",
    } as any);
    const requeued = await storage.forceRequeueJob(requeuedJobId);
    expect(requeued?.attemptGeneration).toBe(13);
    // Restore the same terminal status. The old publication can now be
    // rejected only by its stale generation, not by status.
    await db
      .updateTable("conversion_jobs")
      .set({ status: "completed", worker_id: "w-old-terminal" } as any)
      .where("id", "=", requeuedJobId)
      .execute();

    let terminalInvoked = false;
    const terminal = await storage.runCompletedConversionMutation({
      jobId: requeuedJobId,
      expectedGeneration: 12,
      mutate: async (s) => {
        terminalInvoked = true;
        return s.insertLineageOutbox({
          runId: `${TAG}-late-terminal`,
          jobId: requeuedJobId,
          provider: "test",
          payload: {},
        });
      },
    });
    expect(terminal).toBeNull();
    expect(terminalInvoked).toBe(false);

    const reapedJobId = await seedJob("reaper-stops-attempt", "w-old-reaper");
    await db
      .updateTable("conversion_jobs")
      .set({
        status: "converting",
        attempt_generation: 22,
        claimed_at: new Date(Date.now() - 120_000),
      } as any)
      .where("id", "=", reapedJobId)
      .execute();
    const reaped = await storage.reapStalledJobs({ staleMs: 1, action: "requeue" });
    expect(reaped.reapedJobIds.map((id) => id.toLowerCase()))
      .toContain(reapedJobId.toLowerCase());
    const afterReap = await storage.getConversionJob(reapedJobId);
    expect(afterReap?.attemptGeneration).toBe(23);
    // Restore the same worker and active status. Generation is the sole
    // predicate that distinguishes the dead attempt from the new one.
    await db
      .updateTable("conversion_jobs")
      .set({ status: "converting", worker_id: "w-old-reaper" } as any)
      .where("id", "=", reapedJobId)
      .execute();

    let attemptInvoked = false;
    const attempt = await storage.runConversionAttemptMutation({
      jobId: reapedJobId,
      workerId: "w-old-reaper",
      expectedGeneration: 22,
      mutate: async (s) => {
        attemptInvoked = true;
        await s.recordMeteringEvent({
          orgId: TAG,
          kind: "conversion_minutes",
          amount: 22,
          jobId: reapedJobId,
        });
        return true;
      },
    });
    expect(attempt).toBeNull();
    expect(attemptInvoked).toBe(false);

    const leakedRows = await Promise.all([
      db.selectFrom("lineage_dispatch_outbox").select("id")
        .where("job_id", "=", requeuedJobId).execute(),
      db.selectFrom("metering_events").select("id")
        .where("job_id", "=", reapedJobId).execute(),
    ]);
    expect(leakedRows).toEqual([[], []]);
  }, 60_000);

  it("an audit failure rolls back its paired owned state transition", async () => {
    const jobId = await seedJob("audit-rolls-back-transition", "w-audit");
    await storage.updateConversionJob(jobId, {
      attemptGeneration: 31,
      status: "converting",
      progress: 50,
    } as any);

    let transitionCompleted = false;
    let derivedWritesCompleted = false;
    const failed = storage.runConversionAttemptMutation({
      jobId,
      workerId: "w-audit",
      expectedGeneration: 31,
      mutate: async (s) => {
        const updated = await s.updateOwnedJob(
          jobId,
          "w-audit",
          {
            status: "generating",
            progress: 90,
            outputFileName: `${TAG}-rolled-back.pbix`,
            outputFilePath: `/output/${TAG}-rolled-back.pbix`,
            conversionReport: JSON.stringify({ generation: 31 }),
          },
          31,
        );
        expect(updated?.status).toBe("generating");
        transitionCompleted = true;

        await s.replaceDataMappingsForJob(jobId, [mapping(jobId, "rolled-back-derived")]);
        await s.enqueuePbixPostprocessJob({
          jobId,
          outputFilePath: `/output/${TAG}-rolled-back.pbix`,
          outputFileName: `${TAG}-rolled-back.pbix`,
        });
        await s.insertLineageOutbox({
          runId: `${TAG}-rolled-back-run`,
          jobId,
          provider: "test",
          payload: { generation: 31 },
        });
        await s.recordMeteringEvent({
          orgId: TAG,
          kind: "conversion_minutes",
          amount: 31,
          jobId,
        });
        derivedWritesCompleted = true;
        return updated;
      },
      buildAudits: () => [{
        jobId,
        action: "___invalid_attempt_audit___",
        details: { generation: 31 },
        ipAddress: null,
        userAgent: null,
        userId: null,
        username: `${TAG}-invalid-audit`,
      }],
    });
    await expect(failed).rejects.toThrow();
    expect(transitionCompleted).toBe(true);
    expect(derivedWritesCompleted).toBe(true);

    const job = await storage.getConversionJob(jobId);
    expect(job?.status).toBe("converting");
    expect(job?.progress).toBe(50);
    expect(job?.outputFileName).toBeNull();
    expect(job?.outputFilePath).toBeNull();
    expect(job?.conversionReport).toBeNull();
    expect(await storage.getDataMappings(jobId)).toEqual([]);
    expect(await storage.getPbixPostprocessJobByConversionId(jobId)).toBeUndefined();
    const rolledBackOutbox = await db
      .selectFrom("lineage_dispatch_outbox")
      .select("id")
      .where("job_id", "=", jobId)
      .execute();
    expect(rolledBackOutbox).toEqual([]);
    const rolledBackMeters = await db
      .selectFrom("metering_events")
      .select("id")
      .where("job_id", "=", jobId)
      .execute();
    expect(rolledBackMeters).toEqual([]);
    const audits = await db
      .selectFrom("audit_logs")
      .select("id")
      .where("job_id", "=", jobId)
      .where("username", "=", `${TAG}-invalid-audit`)
      .execute();
    expect(audits).toEqual([]);
  }, 60_000);
});
