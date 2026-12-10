/**
 * Tests for `POST /api/uploads/from-watcher`.
 *
 * Headline scenario (Task #26): two watcher instances on different
 * hosts pick up the same file at exactly the same instant. Both pass
 * the pre-check, both stream the upload, both reach the insert. The
 * unique index `ux_wfi_folder_sha` would otherwise turn the loser
 * into a 500. The route now claims the (folder, sha) slot via
 * `storage.claimWatchFolderIngestSlot` (MERGE WITH HOLDLOCK in the
 * storage layer) so the loser receives a clean `duplicate: true`
 * response and no orphan conversion_jobs row is created.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

const TOKEN = "x".repeat(40);

const mocks = vi.hoisted(() => {
  const findWatchFolderIngestBySha = vi.fn();
  const claimWatchFolderIngestSlot = vi.fn();
  const attachJobToWatchFolderIngest = vi.fn();
  const createConversionJob = vi.fn();
  const getUploadURL = vi.fn();
  const writeUpload = vi.fn();
  const appendAuditLog = vi.fn();
  return {
    findWatchFolderIngestBySha,
    claimWatchFolderIngestSlot,
    attachJobToWatchFolderIngest,
    createConversionJob,
    getUploadURL,
    writeUpload,
    appendAuditLog,
    fakeAdapter: {
      getUploadURL,
      writeUpload,
    },
  };
});

vi.mock("../storage", () => ({
  storage: {
    findWatchFolderIngestBySha: mocks.findWatchFolderIngestBySha,
    claimWatchFolderIngestSlot: mocks.claimWatchFolderIngestSlot,
    attachJobToWatchFolderIngest: mocks.attachJobToWatchFolderIngest,
    createConversionJob: mocks.createConversionJob,
  },
}));

vi.mock("../storage-adapter", () => ({
  getStorageAdapter: () => mocks.fakeAdapter,
}));

vi.mock("../audit/chain", () => ({
  appendAuditLog: mocks.appendAuditLog,
}));

vi.mock("../middleware/errorHandler", () => ({
  asyncHandler:
    (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(fn(req, res, next)).catch(next);
    },
}));

import { registerWatcherIngestRoute } from "./watcherIngest";

function makeApp() {
  const app = express();
  registerWatcherIngestRoute(app);
  return app;
}

function authHeader() {
  return { Authorization: `Bearer ${TOKEN}` };
}

// SHA-256 of the literal string "hello-watcher" (recomputed below per test
// from the actual body). We pre-compute one constant for the dedup-by-header
// fast path.
import { createHash } from "crypto";
const BODY = Buffer.from("hello-watcher-payload");
const BODY_SHA = createHash("sha256").update(BODY).digest("hex");

function watcherHeaders(overrides: Record<string, string> = {}) {
  return {
    ...authHeader(),
    "x-watch-folder": "\\\\nas01\\qlik\\dropbox",
    "x-watch-file-path": "\\\\nas01\\qlik\\dropbox\\Sales.qvd",
    "x-watch-file-name": "Sales.qvd",
    "x-watch-size": String(BODY.length),
    "x-watch-sha256": BODY_SHA,
    "x-watch-priority": "normal",
    "x-watch-host": "host-a",
    "Content-Type": "application/octet-stream",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.WATCHER_SERVICE_TOKEN = TOKEN;
  mocks.getUploadURL.mockResolvedValue({
    uploadURL: "https://signed.example/abc",
    objectPath: "/objects/uploads/00000000-0000-0000-0000-000000000abc",
  });
  mocks.writeUpload.mockResolvedValue(undefined);
  mocks.appendAuditLog.mockResolvedValue(undefined);
});

describe("POST /api/uploads/from-watcher — payload header guarding (Task #115)", () => {
  it("returns 400 (not 500) when required watcher headers are missing", async () => {
    const res = await request(makeApp())
      .post("/api/uploads/from-watcher")
      .set(authHeader())
      .set("Content-Type", "application/octet-stream")
      .send(BODY);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("MISSING_REQUIRED_HEADER");
  });

  it("returns 400 (not 500) for an invocation with a bare request-like object plus auth", async () => {
    // Drives the route handler directly with a partial request that
    // satisfies bearer auth but exposes no watcher headers, modeling
    // a future caller (internal dispatcher / framework upgrade) that
    // omits parts of the Express request shape.
    const { registerWatcherIngestRoute } = await import("./watcherIngest");
    let captured: { handler?: (req: any, res: any, next: any) => any } = {};
    const fakeApp = {
      post: (_path: string, handler: (req: any, res: any, next: any) => any) => {
        captured.handler = handler;
      },
    } as unknown as express.Express;
    registerWatcherIngestRoute(fakeApp);
    expect(captured.handler).toBeDefined();

    const bareReq = {
      body: BODY,
      get: (name: string) =>
        name.toLowerCase() === "authorization" ? `Bearer ${TOKEN}` : undefined,
    };
    let statusCode = 0;
    let bodyOut: any = null;
    const fakeRes = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: any) {
        bodyOut = payload;
        return this;
      },
    };
    await captured.handler!(bareReq, fakeRes, (err: any) => {
      if (err) throw err;
    });
    expect(statusCode).toBe(400);
    expect(bodyOut.code).toBe("MISSING_REQUIRED_HEADER");
  });

  it("returns 400 (not 500) when the sha256 header is malformed", async () => {
    const res = await request(makeApp())
      .post("/api/uploads/from-watcher")
      .set(watcherHeaders({ "x-watch-sha256": "not-hex" }))
      .send(BODY);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INVALID_SHA256_HEADER");
  });
});

describe("POST /api/uploads/from-watcher — auth", () => {
  it("returns 401 when the bearer token is missing", async () => {
    const res = await request(makeApp())
      .post("/api/uploads/from-watcher")
      .set(watcherHeaders({ Authorization: "" }))
      .send(BODY);
    expect(res.status).toBe(401);
  });

  it("returns 401 when the bearer token doesn't match", async () => {
    const res = await request(makeApp())
      .post("/api/uploads/from-watcher")
      .set(watcherHeaders({ Authorization: `Bearer ${"y".repeat(40)}` }))
      .send(BODY);
    expect(res.status).toBe(401);
  });
});

describe("POST /api/uploads/from-watcher — happy path", () => {
  it("claims the slot, creates the job, attaches it, and audits", async () => {
    mocks.findWatchFolderIngestBySha.mockResolvedValue(null);
    mocks.claimWatchFolderIngestSlot.mockResolvedValue({
      ingest: {
        id: "ingest-1",
        folderPath: "\\\\nas01\\qlik\\dropbox",
        filePath: "\\\\nas01\\qlik\\dropbox\\Sales.qvd",
        fileName: "Sales.qvd",
        sha256: BODY_SHA,
        sizeBytes: BODY.length,
        jobId: null,
        status: "queued",
        errorMessage: null,
        host: "host-a",
        ingestedAt: new Date(),
      },
      inserted: true,
    });
    mocks.createConversionJob.mockResolvedValue({ id: "job-1" });
    mocks.attachJobToWatchFolderIngest.mockResolvedValue({
      id: "ingest-1",
      jobId: "job-1",
    });

    const res = await request(makeApp())
      .post("/api/uploads/from-watcher")
      .set(watcherHeaders())
      .send(BODY);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      duplicate: false,
      jobId: "job-1",
      ingestId: "ingest-1",
      sha256: BODY_SHA,
    });
    expect(mocks.claimWatchFolderIngestSlot).toHaveBeenCalledTimes(1);
    expect(mocks.claimWatchFolderIngestSlot).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: null, sha256: BODY_SHA }),
    );
    expect(mocks.createConversionJob).toHaveBeenCalledTimes(1);
    expect(mocks.attachJobToWatchFolderIngest).toHaveBeenCalledWith(
      "ingest-1",
      "job-1",
    );
    expect(mocks.appendAuditLog).toHaveBeenCalledTimes(1);
  });

  it("surfaces a 500 (does not silently emit 201) if the attach invariant is violated", async () => {
    // Models a corrupt-state scenario: the slot claim succeeds but
    // attachJobToWatchFolderIngest returns null (e.g. the row was
    // manually deleted, or its job_id was already filled by another
    // path). We must NOT emit a 201 + audit row that doesn't reflect
    // reality — better to fail loudly so ops can investigate.
    mocks.findWatchFolderIngestBySha.mockResolvedValue(null);
    mocks.claimWatchFolderIngestSlot.mockResolvedValue({
      ingest: {
        id: "ingest-1",
        folderPath: "\\\\nas01\\qlik\\dropbox",
        filePath: "\\\\nas01\\qlik\\dropbox\\Sales.qvd",
        fileName: "Sales.qvd",
        sha256: BODY_SHA,
        sizeBytes: BODY.length,
        jobId: null,
        status: "queued",
        errorMessage: null,
        host: "host-a",
        ingestedAt: new Date(),
      },
      inserted: true,
    });
    mocks.createConversionJob.mockResolvedValue({ id: "job-1" });
    mocks.attachJobToWatchFolderIngest.mockResolvedValue(null);

    // Silence the express default error printer for this expected throw.
    const app = makeApp();
    app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
      res.status(500).json({ error: err.message });
    });

    const res = await request(app)
      .post("/api/uploads/from-watcher")
      .set(watcherHeaders())
      .send(BODY);

    expect(res.status).toBe(500);
    expect(res.body.error).toMatch(/could not be attached/i);
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("short-circuits when the declared sha is already known (fast-path dedup)", async () => {
    mocks.findWatchFolderIngestBySha.mockResolvedValue({
      id: "ingest-existing",
      jobId: "job-existing",
    });

    const res = await request(makeApp())
      .post("/api/uploads/from-watcher")
      .set(watcherHeaders())
      .send(BODY);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      duplicate: true,
      jobId: "job-existing",
      ingestId: "ingest-existing",
    });
    expect(mocks.claimWatchFolderIngestSlot).not.toHaveBeenCalled();
    expect(mocks.createConversionJob).not.toHaveBeenCalled();
  });
});

describe("POST /api/uploads/from-watcher — concurrent duplicate (Task #26)", () => {
  it("returns clean duplicate responses for two concurrent requests with the same sha — no 500", async () => {
    // Simulate the race: both requests pass the pre-check (no row yet)…
    mocks.findWatchFolderIngestBySha.mockResolvedValue(null);

    // …both reach claimWatchFolderIngestSlot. The first one to land at
    // the DB inserts (`inserted: true`); the second sees the existing
    // row (`inserted: false`). MERGE WITH HOLDLOCK in the storage layer
    // is what makes this safe; here we model the post-condition.
    const winnerIngest = {
      id: "ingest-winner",
      folderPath: "\\\\nas01\\qlik\\dropbox",
      filePath: "\\\\nas01\\qlik\\dropbox\\Sales.qvd",
      fileName: "Sales.qvd",
      sha256: BODY_SHA,
      sizeBytes: BODY.length,
      jobId: null as string | null,
      status: "queued" as const,
      errorMessage: null,
      host: "host-a",
      ingestedAt: new Date(),
    };
    let claimCalls = 0;
    mocks.claimWatchFolderIngestSlot.mockImplementation(async () => {
      claimCalls += 1;
      if (claimCalls === 1) {
        return { ingest: { ...winnerIngest }, inserted: true };
      }
      // After the winner has attached its job_id we want the loser to
      // receive the row with that job_id, but the slot-claim itself
      // captures whatever job_id was on the row at claim time. Either
      // null (race finished mid-attach) or the winner's id is fine —
      // both produce a valid duplicate response.
      return {
        ingest: { ...winnerIngest, jobId: "job-winner" },
        inserted: false,
      };
    });
    mocks.createConversionJob.mockResolvedValue({ id: "job-winner" });
    mocks.attachJobToWatchFolderIngest.mockResolvedValue({
      ...winnerIngest,
      jobId: "job-winner",
    });

    const app = makeApp();
    const [resA, resB] = await Promise.all([
      request(app).post("/api/uploads/from-watcher").set(watcherHeaders()).send(BODY),
      request(app).post("/api/uploads/from-watcher").set(watcherHeaders()).send(BODY),
    ]);

    // Neither is a 500.
    expect(resA.status).not.toBe(500);
    expect(resB.status).not.toBe(500);

    // One is the create (201, duplicate:false), the other the duplicate
    // (200, duplicate:true). We don't assert which is which because the
    // race order is non-deterministic.
    const created = [resA, resB].find((r) => r.status === 201);
    const duplicate = [resA, resB].find(
      (r) => r.status === 200 && r.body.duplicate === true,
    );
    expect(created).toBeDefined();
    expect(duplicate).toBeDefined();
    expect(created!.body).toEqual({
      duplicate: false,
      jobId: "job-winner",
      ingestId: "ingest-winner",
      sha256: BODY_SHA,
    });
    expect(duplicate!.body).toMatchObject({
      duplicate: true,
      ingestId: "ingest-winner",
    });

    // Critical: only one conversion job created — no orphan from the loser.
    expect(mocks.createConversionJob).toHaveBeenCalledTimes(1);
    expect(mocks.attachJobToWatchFolderIngest).toHaveBeenCalledTimes(1);
    // Audit fires only for the actual ingest, not for the duplicate.
    expect(mocks.appendAuditLog).toHaveBeenCalledTimes(1);
  });

  it("ten parallel duplicates of the same file all return cleanly with exactly one created job", async () => {
    mocks.findWatchFolderIngestBySha.mockResolvedValue(null);
    const winnerIngest = {
      id: "ingest-winner",
      folderPath: "\\\\nas01\\qlik\\dropbox",
      filePath: "\\\\nas01\\qlik\\dropbox\\Sales.qvd",
      fileName: "Sales.qvd",
      sha256: BODY_SHA,
      sizeBytes: BODY.length,
      jobId: null as string | null,
      status: "queued" as const,
      errorMessage: null,
      host: "host-a",
      ingestedAt: new Date(),
    };
    let claimCalls = 0;
    mocks.claimWatchFolderIngestSlot.mockImplementation(async () => {
      claimCalls += 1;
      if (claimCalls === 1) {
        return { ingest: { ...winnerIngest }, inserted: true };
      }
      return {
        ingest: { ...winnerIngest, jobId: "job-winner" },
        inserted: false,
      };
    });
    mocks.createConversionJob.mockResolvedValue({ id: "job-winner" });
    mocks.attachJobToWatchFolderIngest.mockResolvedValue({
      ...winnerIngest,
      jobId: "job-winner",
    });

    const app = makeApp();
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app).post("/api/uploads/from-watcher").set(watcherHeaders()).send(BODY),
      ),
    );

    for (const r of responses) {
      expect(r.status).not.toBe(500);
      expect([200, 201]).toContain(r.status);
    }
    const created = responses.filter((r) => r.status === 201);
    const duplicates = responses.filter(
      (r) => r.status === 200 && r.body.duplicate === true,
    );
    expect(created).toHaveLength(1);
    expect(duplicates).toHaveLength(9);
    expect(mocks.createConversionJob).toHaveBeenCalledTimes(1);
  });
});
