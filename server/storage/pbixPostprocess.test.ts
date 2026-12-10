/**
 * Task #61 — pure unit tests for `createPbixPostprocessMethods`. The
 * Kysely-backed integration path is exercised in
 * `server/routes/postprocess.test.ts` against a stubbed storage; here
 * we lock down the toJob shape transformation, JSON details parsing,
 * and the claim → record-result happy-path contract.
 */
import { describe, it, expect, vi } from "vitest";
import { createPbixPostprocessMethods } from "./pbixPostprocess";

const sidecarLockMocks = vi.hoisted(() => ({
  lock: vi.fn(async (_trx: unknown, jobId: string) => ({
    id: jobId, blobsPurgedAt: null,
  })),
}));
vi.mock("./sidecarParentLock", async () => {
  const actual = await vi.importActual<typeof import("./sidecarParentLock")>("./sidecarParentLock");
  return { ...actual, lockSidecarParent: sidecarLockMocks.lock };
});

function makeDb(rows: any[]) {
  // Minimal Kysely-shaped stub: every chainable ends in
  // executeTakeFirst / executeTakeFirstOrThrow / execute returning
  // the first row in `rows`.
  const chain: any = {
    selectFrom: vi.fn(() => chain),
    select: vi.fn(() => chain),
    selectAll: vi.fn(() => chain),
    where: vi.fn(() => chain),
    insertInto: vi.fn(() => chain),
    values: vi.fn(() => chain),
    outputAll: vi.fn(() => chain),
    updateTable: vi.fn(() => chain),
    set: vi.fn(() => chain),
    returningAll: vi.fn(() => chain),
    // $call executes its fn with the chain (Kysely semantics) so the
    // provider-compat helpers (returnAll etc.) flow through the stub.
    $call: vi.fn((fn: any) => fn(chain)),
    executeTakeFirst: vi.fn(async () => rows[0]),
    executeTakeFirstOrThrow: vi.fn(async () => {
      if (!rows[0]) throw new Error("no row");
      return rows[0];
    }),
    execute: vi.fn(async () => rows),
  };
  chain.transaction = vi.fn(() => ({
    execute: vi.fn(async (fn: (trx: any) => Promise<unknown>) => fn(chain)),
  }));
  return chain;
}

const baseRow = {
  id: "pp-1",
  job_id: "job-1",
  status: "pending",
  output_file_path: "/output/job-1/x.pbix",
  output_file_name: "x.pbix",
  worker_id: null,
  claimed_at: null,
  completed_at: null,
  error_message: null,
  validated_pbix_path: null,
  postprocess_log: null,
  details: null,
  attempts: 0,
  created_at: new Date("2026-05-09T00:00:00Z"),
};

describe("pbixPostprocess storage", () => {
  it("enqueue resets existing row back to pending on re-run", async () => {
    const terminalRow = {
      ...baseRow,
      status: "passed",
      worker_id: "host-A",
      claimed_at: new Date(),
      completed_at: new Date(),
      attempts: 1,
    };
    const resetRow = { ...terminalRow, status: "pending", worker_id: null, claimed_at: null, completed_at: null };
    const db = makeDb([]);
    db.executeTakeFirst
      .mockResolvedValueOnce(terminalRow)
      .mockResolvedValueOnce({ numUpdatedRows: 1n })
      .mockResolvedValueOnce(resetRow);
    const methods = createPbixPostprocessMethods(db);
    const job = await methods.enqueuePbixPostprocessJob({
      jobId: "job-1",
      outputFilePath: "/output/job-1/x.pbix",
      outputFileName: "x.pbix",
    });
    expect(job.status).toBe("pending");
    // Reset is via UPDATE, not INSERT.
    expect(db.updateTable).toHaveBeenCalledWith("pbix_postprocess_jobs");
    expect(db.insertInto).not.toHaveBeenCalled();
    expect(db.outputAll).not.toHaveBeenCalled();
    expect(db.transaction).toHaveBeenCalledOnce();
  });

  it("enqueue inserts when no row exists", async () => {
    const db = makeDb([baseRow]);
    db.executeTakeFirst
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ numInsertedOrUpdatedRows: 1n })
      .mockResolvedValueOnce(baseRow);
    const methods = createPbixPostprocessMethods(db);
    const job = await methods.enqueuePbixPostprocessJob({
      jobId: "job-1",
      outputFilePath: "/output/job-1/x.pbix",
      outputFileName: "x.pbix",
    });
    expect(job.id).toBe("pp-1");
    expect(db.insertInto).toHaveBeenCalledWith("pbix_postprocess_jobs");
    expect(db.outputAll).not.toHaveBeenCalled();
    expect(db.transaction).toHaveBeenCalledOnce();
  });

  it("enqueue acquires the shared parent lock before probing the child", async () => {
    const db = makeDb([]);
    db.executeTakeFirst
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ numInsertedOrUpdatedRows: 1n })
      .mockResolvedValueOnce(baseRow);
    const methods = createPbixPostprocessMethods(db);
    await methods.enqueuePbixPostprocessJob({
      jobId: "job-1", outputFilePath: "/output/job-1/x.pbix", outputFileName: "x.pbix",
    });
    expect(sidecarLockMocks.lock).toHaveBeenCalledWith(db, "job-1");
    expect(sidecarLockMocks.lock.mock.invocationCallOrder[0])
      .toBeLessThan(db.selectFrom.mock.invocationCallOrder[0]);
  });

  it("getPbixPostprocessJobByConversionId returns undefined when missing", async () => {
    const db = makeDb([]);
    db.executeTakeFirst.mockResolvedValueOnce(undefined);
    const methods = createPbixPostprocessMethods(db);
    const job = await methods.getPbixPostprocessJobByConversionId("job-missing");
    expect(job).toBeUndefined();
  });

  it("recordPbixPostprocessResult returns undefined on lost ownership", async () => {
    const db = makeDb([]);
    db.executeTakeFirst
      .mockResolvedValueOnce({ job_id: "job-1" })
      .mockResolvedValueOnce({ numUpdatedRows: 0n });
    const methods = createPbixPostprocessMethods(db);
    const result = await methods.recordPbixPostprocessResult({
      id: "pp-1",
      workerId: "stale-worker",
      status: "passed",
    });
    expect(result).toBeUndefined();
  });

  it("recordPbixPostprocessResult returns the updated job on success", async () => {
    const updated = {
      ...baseRow,
      status: "passed",
      worker_id: "host-A",
      claimed_at: new Date("2026-05-09T00:00:30Z"),
      completed_at: new Date("2026-05-09T00:01:00Z"),
      details: JSON.stringify({ durationMs: 30000 }),
      attempts: 1,
    };
    const db = makeDb([]);
    db.executeTakeFirst
      .mockResolvedValueOnce({ job_id: "job-1" })
      .mockResolvedValueOnce({ numUpdatedRows: 1n });
    db.executeTakeFirstOrThrow.mockResolvedValueOnce(updated);
    const methods = createPbixPostprocessMethods(db);
    const result = await methods.recordPbixPostprocessResult({
      id: "pp-1",
      workerId: "host-A",
      status: "passed",
      details: { durationMs: 30000 },
    });
    expect(result).toBeDefined();
    expect(result!.status).toBe("passed");
    expect(result!.details).toEqual({ durationMs: 30000 });
    expect(result!.attempts).toBe(1);
    expect(db.outputAll).not.toHaveBeenCalled();
  });

  it("recordPbixPostprocessValidatedPath preserves lost-ownership semantics", async () => {
    const db = makeDb([]);
    db.executeTakeFirst
      .mockResolvedValueOnce({ job_id: "job-1" })
      .mockResolvedValueOnce({ numUpdatedRows: 0n });
    const methods = createPbixPostprocessMethods(db);
    const result = await methods.recordPbixPostprocessValidatedPath({
      id: "pp-1",
      workerId: "stale-worker",
      validatedPbixPath: "/validated/x.pbix",
    });
    expect(result).toBeUndefined();
    expect(db.executeTakeFirstOrThrow).not.toHaveBeenCalled();
    expect(db.outputAll).not.toHaveBeenCalled();
  });

  it("recordPbixPostprocessValidatedPath selects the changed row in its transaction", async () => {
    const updated = {
      ...baseRow,
      status: "running",
      worker_id: "host-A",
      validated_pbix_path: "/validated/x.pbix",
    };
    const db = makeDb([]);
    db.executeTakeFirst
      .mockResolvedValueOnce({ job_id: "job-1" })
      .mockResolvedValueOnce({ numUpdatedRows: 1n });
    db.executeTakeFirstOrThrow.mockResolvedValueOnce(updated);
    const methods = createPbixPostprocessMethods(db);
    const result = await methods.recordPbixPostprocessValidatedPath({
      id: "pp-1",
      workerId: "host-A",
      validatedPbixPath: "/validated/x.pbix",
    });
    expect(result?.validatedPbixPath).toBe("/validated/x.pbix");
    expect(db.transaction).toHaveBeenCalledOnce();
    expect(db.outputAll).not.toHaveBeenCalled();
  });

  it("toJob parses string details JSON safely", async () => {
    const db = makeDb([
      { ...baseRow, details: '{"refreshSkipped":true}' },
    ]);
    const methods = createPbixPostprocessMethods(db);
    const job = await methods.getPbixPostprocessJob("pp-1");
    expect(job!.details).toEqual({ refreshSkipped: true });
  });

  it("toJob falls back to null on malformed details JSON", async () => {
    const db = makeDb([{ ...baseRow, details: "not-json" }]);
    const methods = createPbixPostprocessMethods(db);
    const job = await methods.getPbixPostprocessJob("pp-1");
    expect(job!.details).toBeNull();
  });
});
