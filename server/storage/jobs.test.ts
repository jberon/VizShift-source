/**
 * SQL Server / Kysely-shape unit tests for `createJobMethods`.
 *
 * Re-platformed from the previous Drizzle mock chain (`db.select().from()…`)
 * to the Kysely chain (`db.selectFrom().selectAll()…`). Raw SQL calls
 * (`sql\`...\`.execute(db)`) now resolve through the shared `queueRawSql`
 * FIFO. Set/values payload assertions check **snake_case** column names
 * because that is what `toInsertRow()` produces in `jobs.ts`.
 *
 * Integration coverage that needs a live MSSQL container is in
 * `jobs.integration.test.ts` (gated via `describe.skipIf` on the
 * MSSQL-container env — see that file's header).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createKyselyMockDb,
  buildSqlMock,
  queueRawSql,
} from "./__test__/kyselyMock";

vi.mock("../worker/notifier", () => ({
  notifyJobAvailable: vi.fn(async () => {}),
}));

vi.mock("../metrics", () => ({
  incrementCounter: vi.fn(),
}));

vi.mock("kysely", async (importOriginal) => {
  const actual = (await importOriginal()) as typeof import("kysely");
  return buildSqlMock(actual);
});

import { createJobMethods, MAX_CLAIM_ATTEMPTS } from "./jobs";
import { notifyJobAvailable } from "../worker/notifier";

describe("createJobMethods", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let methods: ReturnType<typeof createJobMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    methods = createJobMethods(db as any);
    vi.mocked(notifyJobAvailable).mockClear();
  });

  function queueConversionUpdate(row: unknown): void {
    db.queueTakeFirst({ numUpdatedRows: row == null ? 0n : 1n });
    if (row != null) db.queueTakeFirst(row);
  }

  function lastConversionUpdate() {
    return [...db.captures].reverse().find(
      (capture) => capture.op === "update" && capture.table === "conversion_jobs",
    )!;
  }

  describe("getConversionJobs", () => {
    it("returns all jobs ordered by priority and date", async () => {
      const rows = [
        { id: "1", name: "Job 1", status: "pending", priority: "normal", progress: 0, source_file_name: "a.qvf", source_file_size: 1, source_file_type: "qvf", source_file_path: "/a", created_at: new Date(), updated_at: new Date() },
        { id: "2", name: "Job 2", status: "pending", priority: "high", progress: 0, source_file_name: "b.qvf", source_file_size: 1, source_file_type: "qvf", source_file_path: "/b", created_at: new Date(), updated_at: new Date() },
      ];
      db.queueExecute(rows);
      const result = await methods.getConversionJobs();
      expect(result).toHaveLength(2);
      expect(result.map((j) => j.id)).toEqual(["1", "2"]);
      expect(db.selectFrom).toHaveBeenCalledWith("conversion_jobs");
    });

    it("applies limit + offset paging when provided", async () => {
      db.queueExecute([]);
      await methods.getConversionJobs({ limit: 25, offset: 50 });
      const cap = db.lastCapture()!;
      expect(cap.table).toBe("conversion_jobs");
    });
  });

  describe("getConversionJobsCount", () => {
    it("returns COUNT(*) coerced to a number", async () => {
      db.queueTakeFirst({ count: "42" });
      const n = await methods.getConversionJobsCount();
      expect(n).toBe(42);
    });

    it("returns 0 when the row is missing", async () => {
      db.queueTakeFirst(undefined);
      const n = await methods.getConversionJobsCount();
      expect(n).toBe(0);
    });
  });

  describe("getConversionJob", () => {
    it("returns a mapped job by id", async () => {
      const row = { id: "1", name: "Test", status: "pending", priority: "normal", progress: 0, source_file_name: "x.qvf", source_file_size: 1, source_file_type: "qvf", source_file_path: "/x", created_at: new Date(), updated_at: new Date() };
      db.queueTakeFirst(row);
      const result = await methods.getConversionJob("1");
      expect(result?.id).toBe("1");
      expect(result?.sourceFileName).toBe("x.qvf");
    });

    it("returns undefined when no row found", async () => {
      db.queueTakeFirst(undefined);
      const result = await methods.getConversionJob("nope");
      expect(result).toBeUndefined();
    });
  });

  describe("createConversionJob", () => {
    it("inserts via toInsertRow snake_case mapping and returns the mapped row", async () => {
      const row = { id: "1", name: "New", status: "pending", priority: "normal", progress: 0, source_file_name: "n.qvf", source_file_size: 10, source_file_type: "qvf", source_file_path: "/n", created_at: new Date(), updated_at: new Date() };
      db.queueTakeFirstOrThrow(row);
      const result = await methods.createConversionJob({
        name: "New",
        status: "pending",
        priority: "normal",
        progress: 0,
        sourceFileName: "n.qvf",
        sourceFileSize: 10,
        sourceFileType: "qvf",
        sourceFilePath: "/n",
      } as any);
      expect(result.id).toBe("1");
      expect(db.insertInto).toHaveBeenCalledWith("conversion_jobs");
      const cap = db.captures.find(
        (capture) => capture.op === "insert" && capture.table === "conversion_jobs",
      )!;
      const values = cap.values as any;
      expect(values.source_file_name).toBe("n.qvf");
      expect(values.source_file_size).toBe(10);
    });

    it("fires NOTIFY so listening workers wake immediately (Sprint #6)", async () => {
      db.queueTakeFirstOrThrow({ id: "2", name: "X", status: "pending", priority: "normal", progress: 0, source_file_name: "f", source_file_size: 1, source_file_type: "qvf", source_file_path: "/f", created_at: new Date(), updated_at: new Date() });
      await methods.createConversionJob({ name: "X" } as any);
      expect(notifyJobAvailable).toHaveBeenCalledTimes(1);
    });
  });

  describe("updateConversionJob", () => {
    it("updates and returns the mapped row", async () => {
      const row = { id: "1", name: "Updated", status: "completed", priority: "normal", progress: 100, source_file_name: "u", source_file_size: 1, source_file_type: "qvf", source_file_path: "/u", created_at: new Date(), updated_at: new Date() };
      queueConversionUpdate(row);
      const result = await methods.updateConversionJob("1", { name: "Updated", status: "completed" } as any);
      expect(result?.name).toBe("Updated");
      const cap = lastConversionUpdate();
      const setRow = cap.set as any;
      expect(setRow.name).toBe("Updated");
      expect(setRow.status).toBe("completed");
      expect(setRow.updated_at).toBeInstanceOf(Date);
    });

    it("returns undefined when nothing matched", async () => {
      queueConversionUpdate(undefined);
      const result = await methods.updateConversionJob("nope", { name: "x" } as any);
      expect(result).toBeUndefined();
    });
  });

  describe("deleteConversionJob", () => {
    it("runs the FK-cascade transaction, then deletes the job row", async () => {
      // 6 raw `sql\`...\`.execute(trx)` cleanup calls (validation_results x2,
      // rls_mappings x2, data_lineage, lineage_dispatch_outbox) + the
      // trx.deleteFrom call for conversion_jobs itself.
      for (let i = 0; i < 6; i++) queueRawSql({ rows: [] });
      await methods.deleteConversionJob("1");
      expect(db.deleteFrom).toHaveBeenCalledWith("conversion_jobs");
      const deleteCaptures = db.captures.filter(
        (c) => c.op === "delete" && c.table === "conversion_jobs",
      );
      expect(deleteCaptures).toHaveLength(1);
      // Single-id path delegates to the bulk method: WHERE id IN (['1']).
      expect(deleteCaptures[0].wheres[0]).toEqual(["id", "in", ["1"]]);
    });
  });

  describe("deleteConversionJobs (Task #294 bulk delete)", () => {
    it("is a no-op for an empty id list (no transaction opened)", async () => {
      await methods.deleteConversionJobs([]);
      expect(db.transaction).not.toHaveBeenCalled();
      expect(db.deleteFrom).not.toHaveBeenCalled();
    });

    it("deletes many jobs set-based in ONE transaction", async () => {
      const ids = ["a", "b", "c"];
      await methods.deleteConversionJobs(ids);
      expect(db.transaction).toHaveBeenCalledTimes(1);
      const deleteCaptures = db.captures.filter(
        (c) => c.op === "delete" && c.table === "conversion_jobs",
      );
      // 3 ids fit in one chunk → exactly one set-based job-row delete.
      expect(deleteCaptures).toHaveLength(1);
      expect(deleteCaptures[0].wheres[0]).toEqual(["id", "in", ids]);
    });

    it("chunks id lists at 500 to stay under MSSQL's 2100-parameter limit", async () => {
      const ids = Array.from({ length: 1200 }, (_, i) => `job-${i}`);
      await methods.deleteConversionJobs(ids);
      // Still ONE transaction (all-or-nothing bulk delete)…
      expect(db.transaction).toHaveBeenCalledTimes(1);
      // …but three job-row delete statements: 500 + 500 + 200.
      const deleteCaptures = db.captures.filter(
        (c) => c.op === "delete" && c.table === "conversion_jobs",
      );
      expect(deleteCaptures).toHaveLength(3);
      const chunkSizes = deleteCaptures.map((c) => (c.wheres[0][2] as string[]).length);
      expect(chunkSizes).toEqual([500, 500, 200]);
      // Every id appears exactly once across chunks, in order.
      const seen = deleteCaptures.flatMap((c) => c.wheres[0][2] as string[]);
      expect(seen).toEqual(ids);
    });
  });

  describe("claimNextPendingJob", () => {
    it("returns null when no row was claimed", async () => {
      queueRawSql({ rows: [] });
      const result = await methods.claimNextPendingJob("worker-A");
      expect(result).toBeNull();
    });

    it("returns the mapped claimed row when one was returned", async () => {
      const row = { id: "j1", name: "J", status: "claimed", priority: "normal", progress: 0, source_file_name: "f", source_file_size: 1, source_file_type: "qvf", source_file_path: "/f", worker_id: "worker-A", created_at: new Date(), updated_at: new Date() };
      queueRawSql({ rows: [row] });
      const result = await methods.claimNextPendingJob("worker-A");
      expect(result?.id).toBe("j1");
      expect(result?.workerId).toBe("worker-A");
    });
  });

  describe("claimNextPendingJobs (Task #8 batch claim)", () => {
    it("returns an empty array when the queue is idle", async () => {
      queueRawSql({ rows: [] });
      const result = await methods.claimNextPendingJobs("worker-A", 8);
      expect(result).toEqual([]);
    });

    it("returns all rows the CTE produced, mapped to ConversionJob", async () => {
      const mkRow = (id: string) => ({
        id, name: `J${id}`, status: "claimed", priority: "normal", progress: 0,
        source_file_name: "f", source_file_size: 1, source_file_type: "qvf",
        source_file_path: "/f", worker_id: "worker-A",
        created_at: new Date(), updated_at: new Date(),
      });
      queueRawSql({ rows: [mkRow("a"), mkRow("b"), mkRow("c")] });
      const result = await methods.claimNextPendingJobs("worker-A", 8);
      expect(result.map((r) => r.id)).toEqual(["a", "b", "c"]);
      expect(result.every((r) => r.workerId === "worker-A")).toBe(true);
    });

    it("clamps batchSize to a positive integer", async () => {
      queueRawSql({ rows: [] });
      // Floors fractional values, treats <1 as 1 — must not throw.
      const result = await methods.claimNextPendingJobs("worker-A", 0.5);
      expect(result).toEqual([]);
    });
  });

  describe("reapStalledJobs", () => {
    it("returns zero counts when no stalled jobs are found", async () => {
      queueRawSql({ rows: [] });
      const result = await methods.reapStalledJobs({ staleMs: 30_000 });
      expect(result).toEqual({ reapedJobIds: [], requeuedCount: 0, failedCount: 0 });
    });

    it("requeues retryable jobs and force-fails exhausted ones", async () => {
      queueRawSql({
        rows: [
          { id: "stale1", attempt_count: 0 }, // retryable
          { id: "stale2", attempt_count: MAX_CLAIM_ATTEMPTS }, // exhausted
        ],
      });
      const result = await methods.reapStalledJobs({ staleMs: 1000 });
      expect(result.reapedJobIds.sort()).toEqual(["stale1", "stale2"]);
      expect(result.requeuedCount).toBe(1);
      expect(result.failedCount).toBe(1);
      expect(notifyJobAvailable).toHaveBeenCalled();
    });

    it("force-fails every stalled job when action='fail'", async () => {
      queueRawSql({ rows: [{ id: "s1", attempt_count: 0 }, { id: "s2", attempt_count: 1 }] });
      const result = await methods.reapStalledJobs({ staleMs: 1000, action: "fail" });
      expect(result.failedCount).toBe(2);
      expect(result.requeuedCount).toBe(0);
    });
  });

  describe("heartbeatJob", () => {
    it("returns true when a row was updated", async () => {
      db.queueTakeFirst({ numUpdatedRows: 1n });
      const ok = await methods.heartbeatJob("j1", "worker-A");
      expect(ok).toBe(true);
    });

    it("returns false when no row was updated", async () => {
      db.queueTakeFirst({ numUpdatedRows: 0n });
      const ok = await methods.heartbeatJob("j1", "stale-worker");
      expect(ok).toBe(false);
    });

    it("fences a heartbeat to the supplied attempt generation", async () => {
      db.queueTakeFirst({ numUpdatedRows: 1n });
      await methods.heartbeatJob("j1", "worker-A", 7);
      expect(db.lastCapture()!.wheres).toContainEqual([
        "attempt_generation",
        "=",
        7,
      ]);
    });
  });

  describe("recoverOrphanedJobs", () => {
    it("returns no recovered ids when no orphans exist", async () => {
      queueRawSql({ rows: [] });
      const result = await methods.recoverOrphanedJobs();
      expect(result).toEqual({ recoveredJobIds: [] });
    });

    it("requeues each orphan and fires NOTIFY", async () => {
      queueRawSql({ rows: [{ id: "orphan1" }, { id: "orphan2" }] });
      const result = await methods.recoverOrphanedJobs();
      expect(result.recoveredJobIds).toEqual(["orphan1", "orphan2"]);
      expect(notifyJobAvailable).toHaveBeenCalled();
    });
  });

  describe("forceRequeueJob", () => {
    it("preserves cumulative attempts, advances the fence, and fires NOTIFY", async () => {
      const updated = { id: "j1", name: "j", status: "pending", priority: "normal", progress: 0, source_file_name: "f", source_file_size: 1, source_file_type: "qvf", source_file_path: "/f", created_at: new Date(), updated_at: new Date(), attempt_count: 2, attempt_generation: 3 };
      queueConversionUpdate(updated);
      const result = await methods.forceRequeueJob("j1");
      expect(result?.id).toBe("j1");
      const setRow = lastConversionUpdate().set as any;
      expect(setRow.status).toBe("pending");
      expect(setRow.worker_id).toBeNull();
      expect(setRow.claimed_at).toBeNull();
      expect(setRow.available_at).toBeNull();
      expect(setRow.attempt_count).toBeUndefined();
      expect(setRow.attempt_generation).toBeDefined();
      expect(notifyJobAvailable).toHaveBeenCalledTimes(1);
    });

    it("does NOT fire NOTIFY when no row was updated (id miss)", async () => {
      queueConversionUpdate(undefined);
      const result = await methods.forceRequeueJob("missing");
      expect(result).toBeUndefined();
      expect(notifyJobAvailable).not.toHaveBeenCalled();
    });
  });

  describe("updateOwnedJob", () => {
    it("returns the row when ownership still matches and stamps updated_at", async () => {
      const row = { id: "j1", name: "j", status: "converting", priority: "normal", progress: 50, source_file_name: "f", source_file_size: 1, source_file_type: "qvf", source_file_path: "/f", created_at: new Date(), updated_at: new Date() };
      queueConversionUpdate(row);
      const result = await methods.updateOwnedJob("j1", "worker-A", { status: "converting" } as any);
      expect(result?.id).toBe("j1");
      const setRow = lastConversionUpdate().set as any;
      expect(setRow.status).toBe("converting");
      expect(setRow.updated_at).toBeInstanceOf(Date);
    });

    it("returns undefined when the worker no longer owns the lease", async () => {
      queueConversionUpdate(undefined);
      const result = await methods.updateOwnedJob("j1", "stale", { status: "completed" } as any);
      expect(result).toBeUndefined();
    });

    it("fences an owned update to the supplied attempt generation", async () => {
      const row = { id: "j1", name: "j", status: "converting", priority: "normal", progress: 50, source_file_name: "f", source_file_size: 1, source_file_type: "qvf", source_file_path: "/f", created_at: new Date(), updated_at: new Date() };
      queueConversionUpdate(row);
      await methods.updateOwnedJob("j1", "worker-A", { progress: 51 } as any, 4);
      expect(lastConversionUpdate().wheres).toContainEqual([
        "attempt_generation",
        "=",
        4,
      ]);
    });
  });

  describe("forceFailJob", () => {
    it("marks the job failed with the provided reason", async () => {
      const updated = { id: "j1", name: "j", status: "failed", priority: "normal", progress: 0, source_file_name: "f", source_file_size: 1, source_file_type: "qvf", source_file_path: "/f", error_message: "admin abort", terminal_reason: "cancelled", created_at: new Date(), updated_at: new Date() };
      queueConversionUpdate(updated);
      const result = await methods.forceFailJob("j1", "admin abort");
      expect(result?.status).toBe("failed");
      const setRow = lastConversionUpdate().set as any;
      expect(setRow.status).toBe("failed");
      expect(setRow.error_message).toBe("admin abort");
      expect(setRow.terminal_reason).toBe("cancelled");
      expect(setRow.worker_id).toBeNull();
    });

    it("falls back to a default reason when an empty string is passed", async () => {
      queueConversionUpdate({ id: "j1", name: "j", status: "failed", priority: "normal", progress: 0, source_file_name: "f", source_file_size: 1, source_file_type: "qvf", source_file_path: "/f", created_at: new Date(), updated_at: new Date() });
      await methods.forceFailJob("j1", "");
      const setRow = lastConversionUpdate().set as any;
      expect(setRow.error_message).toBe("Cancelled by administrator");
    });

    it("returns undefined when no row matches the id", async () => {
      queueConversionUpdate(undefined);
      const result = await methods.forceFailJob("missing", "x");
      expect(result).toBeUndefined();
    });
  });

  describe("getWorkerHealth", () => {
    it("returns one row per worker, sorted by oldest claim age desc", async () => {
      const old1 = new Date(Date.now() - 60_000);
      const old2 = new Date(Date.now() - 5_000);
      // Raw SQL aggregate comes first.
      queueRawSql({
        rows: [
          { worker_id: "worker-A", job_count: 2, oldest_claim: old1 },
          { worker_id: "worker-B", job_count: 1, oldest_claim: old2 },
        ],
      });
      // Then per-worker oldest-id lookups (one selectFrom each).
      db.queueTakeFirst({ id: "job-aaa" });
      db.queueTakeFirst({ id: "job-bbb" });
      const result = await methods.getWorkerHealth();
      expect(result).toHaveLength(2);
      expect(result[0].workerId).toBe("worker-A");
      expect(result[0].jobCount).toBe(2);
      expect(result[0].oldestJobId).toBe("job-aaa");
      expect(result[0].oldestClaimAgeMs).toBeGreaterThanOrEqual(60_000 - 1000);
      expect(result[1].workerId).toBe("worker-B");
    });

    it("skips group-rows with a null worker_id", async () => {
      queueRawSql({
        rows: [
          { worker_id: null, job_count: 99, oldest_claim: new Date() },
          { worker_id: "worker-A", job_count: 1, oldest_claim: new Date() },
        ],
      });
      db.queueTakeFirst({ id: "job-x" });
      const result = await methods.getWorkerHealth();
      expect(result).toHaveLength(1);
      expect(result[0].workerId).toBe("worker-A");
    });

    it("reports oldestClaimAgeMs=0 when oldest_claim is missing", async () => {
      queueRawSql({
        rows: [{ worker_id: "worker-A", job_count: 0, oldest_claim: null }],
      });
      db.queueTakeFirst({ id: "" });
      const result = await methods.getWorkerHealth();
      expect(result[0].oldestClaimAgeMs).toBe(0);
    });

    it("handles an empty fleet (no active jobs at all)", async () => {
      queueRawSql({ rows: [] });
      const result = await methods.getWorkerHealth();
      expect(result).toEqual([]);
    });
  });

  // ── Task #14: atomic completion + suite regeneration + audit chain ──────
  describe("completeConversionJobWithSuite", () => {
    it("commits status update + delete-auto-rules + insert + audits in one trx (worker mode)", async () => {
      const updatedRow = {
        id: "j1", name: "n", status: "completed", priority: "normal", progress: 100,
        source_file_name: "x.qvf", source_file_size: 1, source_file_type: "qvf",
        source_file_path: "/x", worker_id: null, claimed_at: null, attempt_count: 1,
        created_at: new Date(), updated_at: new Date(),
      };
      queueConversionUpdate(updatedRow);      // UPDATE result + same-transaction SELECT
      db.queueTakeFirst({ numDeletedRows: 3 }); // delete prior auto rules
      db.queueExecute([]);                     // insert new auto rules
      // appendAuditLogsInTrx → 2 raw sql calls: lock + select-prev-hash, then 2 INSERTs.
      queueRawSql({ rows: [{ result: 0 }] });        // sp_getapplock
      queueRawSql({ rows: [{ row_hash: "PREV" }] }); // SELECT TOP 1 row_hash
      queueRawSql({ rows: [] });                       // INSERT audit row 1
      queueRawSql({ rows: [] });                       // INSERT audit row 2

      const out = await methods.completeConversionJobWithSuite({
        jobId: "j1",
        workerId: "worker-A",
        updates: { status: "completed", progress: 100 },
        autoRules: [
          { jobId: "j1", name: "rc", validationType: "row_count", isActive: true, priority: "high" } as any,
          { jobId: "j1", name: "agg", validationType: "aggregation", isActive: true, priority: "normal" } as any,
        ],
        audits: [
          { jobId: "j1", action: "conversion_completed", details: {}, ipAddress: "i", userAgent: "u", userId: null, username: null },
          { jobId: "j1", action: "validation_suite_generated", details: { totalRules: 2 }, ipAddress: "i", userAgent: "u", userId: null, username: null },
        ],
      });

      expect(out).not.toBeNull();
      expect(out!.job.id).toBe("j1");
      expect(out!.job.status).toBe("completed");
      expect(out!.deletedAutoRules).toBe(3);
      expect(out!.createdAutoRules).toBe(2);
      // The transaction was opened.
      expect(db.transaction).toHaveBeenCalled();
    });

    it("returns null when ownership guard fails (admin won the race) — no auto-rule writes follow", async () => {
      queueConversionUpdate(undefined); // UPDATE … WHERE worker_id=? matched 0 rows

      const out = await methods.completeConversionJobWithSuite({
        jobId: "j1",
        workerId: "worker-A",
        updates: { status: "completed" },
        autoRules: [
          { jobId: "j1", name: "rc", validationType: "row_count", isActive: true, priority: "high" } as any,
        ],
        audits: [
          { jobId: "j1", action: "conversion_completed", details: {}, ipAddress: "i", userAgent: "u", userId: null, username: null },
        ],
      });
      expect(out).toBeNull();
      // No DELETE / INSERT / audit raw-sql consumed beyond the (unused) initial UPDATE.
    });

    it("rolls back the whole transaction when the audit-chain applock fails", async () => {
      // UPDATE + DELETE + INSERT all succeed, but `sp_getapplock` returns
      // a negative code. `appendAuditLogsInTrx` throws → outer trx aborts.
      const updatedRow = {
        id: "j1", name: "n", status: "completed", priority: "normal", progress: 100,
        source_file_name: "x.qvf", source_file_size: 1, source_file_type: "qvf",
        source_file_path: "/x", created_at: new Date(), updated_at: new Date(),
      };
      queueConversionUpdate(updatedRow);
      db.queueTakeFirst({ numDeletedRows: 0 });
      db.queueExecute([]);
      queueRawSql({ rows: [{ result: -1 }] }); // applock failure

      await expect(
        methods.completeConversionJobWithSuite({
          jobId: "j1",
          workerId: null,
          updates: { status: "completed" },
          autoRules: [
            { jobId: "j1", name: "rc", validationType: "row_count", isActive: true, priority: "high" } as any,
          ],
          audits: [
            { jobId: "j1", action: "conversion_completed", details: {}, ipAddress: "i", userAgent: "u", userId: null, username: null },
          ],
        }),
      ).rejects.toThrow(/sp_getapplock failed/);
    });

    it("skips the validation_rules INSERT when no auto rules are produced (e.g. no mappings)", async () => {
      const updatedRow = {
        id: "j1", name: "n", status: "completed", priority: "normal", progress: 100,
        source_file_name: "x.qvf", source_file_size: 1, source_file_type: "qvf",
        source_file_path: "/x", created_at: new Date(), updated_at: new Date(),
      };
      queueConversionUpdate(updatedRow);
      db.queueTakeFirst({ numDeletedRows: 5 });
      // No queueExecute for INSERT — empty autoRules path skips it.
      queueRawSql({ rows: [{ result: 0 }] });
      queueRawSql({ rows: [{ row_hash: null }] });
      queueRawSql({ rows: [] });

      const out = await methods.completeConversionJobWithSuite({
        jobId: "j1",
        workerId: null,
        updates: { status: "completed" },
        autoRules: [],
        audits: [
          { jobId: "j1", action: "conversion_completed", details: {}, ipAddress: "i", userAgent: "u", userId: null, username: null },
        ],
      });
      expect(out).not.toBeNull();
      expect(out!.deletedAutoRules).toBe(5);
      expect(out!.createdAutoRules).toBe(0);
    });
  });

  describe("getJobStats", () => {
    it("coerces every column to a number with fallback 0", async () => {
      queueRawSql({
        rows: [{
          pending: "4",
          in_flight: 2,
          failed: null,
          completed: "10",
          stalled: undefined,
          active_workers: 3,
        }],
      });
      const stats = await methods.getJobStats({ staleMs: 30_000 });
      expect(stats).toEqual({
        pending: 4,
        inFlight: 2,
        failed: 0,
        completed: 10,
        stalled: 0,
        activeWorkers: 3,
      });
    });

    it("returns all zeros when the aggregate row is missing entirely", async () => {
      queueRawSql({ rows: [] });
      const stats = await methods.getJobStats({ staleMs: 1000 });
      expect(stats).toEqual({
        pending: 0, inFlight: 0, failed: 0, completed: 0, stalled: 0, activeWorkers: 0,
      });
    });
  });
});
