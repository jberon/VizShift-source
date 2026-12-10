/**
 * Task #498 — route tests for the "Where your data lives" endpoints.
 *
 * Storage and movement state are mocked; the registry matching runs the
 * REAL shared composite matcher through the real lookup closure, so these
 * tests pin the actual binding behavior, not a re-implementation.
 *
 * Honesty contracts under test:
 *  - a movement verification verdict only counts when it is run-keyed to
 *    the item's lastRun (a stale verdict never claims "moved");
 *  - raw driver text (verification reasonDetail) never appears anywhere
 *    in a response;
 *  - jobs without QVD rows never touch movement state;
 *  - the estate roll-up only credits completed jobs with reports.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

const mocks = vi.hoisted(() => ({
  getConversionJob: vi.fn(),
  getConversionJobs: vi.fn(),
  listQvdRegistry: vi.fn(async () => [] as unknown[]),
  getMovementState: vi.fn(async () => ({}) as Record<string, unknown>),
}));

vi.mock("../storage", () => ({
  storage: {
    getConversionJob: mocks.getConversionJob,
    getConversionJobs: mocks.getConversionJobs,
    listQvdRegistry: mocks.listQvdRegistry,
  },
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock("../middleware/scope", () => ({
  requireScope: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  scopeFromRequest: () => undefined,
}));

vi.mock("../middleware/errorHandler", () => ({
  asyncHandler:
    (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(fn(req, res, next)).catch(next);
    },
}));

vi.mock("../services/fabricMovementStore", () => ({
  getMovementState: mocks.getMovementState,
}));

import { registerDataLocationRoutes } from "./dataLocation";

function makeApp() {
  const app = express();
  registerDataLocationRoutes(app);
  return app;
}

const qvdBoundSqlRow = {
  name: "Facts.qvd",
  type: "file",
  kind: "qvd",
  upstreamKind: "sql_server",
  server: "sql01",
  database: "DW",
  registryBound: true,
  filePath: "\\\\nas01\\extracts\\Facts.qvd",
};

const fabricRow = {
  name: "Sales.qvd",
  type: "database",
  kind: "qvd",
  upstreamKind: "fabric_warehouse",
  server: "wh1.datawarehouse.fabric.microsoft.com",
  database: "EstateWH",
  registryBound: true,
  filePath: "\\\\nas01\\extracts\\Sales.qvd",
};

const sqlOnlyRow = {
  name: "Orders",
  type: "database",
  kind: "sql_server",
  server: "sql01.corp.example.com",
  database: "ERP",
};

function job(id: string, dataSources: unknown[], status = "completed") {
  return {
    id,
    name: `App ${id}`,
    status,
    sourceFileName: `${id}.qvf`,
    conversionReport: { mFidelity: { dataSources } },
  };
}

/** Registry entry matching Facts.qvd on the path tier. */
const factsEntry = (upstreamKind: string) =>
  ({
    id: "e-facts",
    filenamePattern: "Facts.qvd",
    sourceDirPath: "\\\\nas01\\extracts",
    upstreamKind,
    upstreamConfig: { server: "sql01", database: "DW" },
  }) as unknown;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listQvdRegistry.mockResolvedValue([]);
  mocks.getMovementState.mockResolvedValue({});
});

describe("GET /api/jobs/:id/data-location", () => {
  it("404s for an unknown job", async () => {
    mocks.getConversionJob.mockResolvedValue(undefined);
    const res = await request(makeApp()).get("/api/jobs/nope/data-location");
    expect(res.status).toBe(404);
  });

  it("classifies sources and upgrades a live-cloud mapping to re-pointed", async () => {
    mocks.getConversionJob.mockResolvedValue(job("j1", [fabricRow, qvdBoundSqlRow]));
    mocks.listQvdRegistry.mockResolvedValue([factsEntry("fabric_warehouse")]);

    const res = await request(makeApp()).get("/api/jobs/j1/data-location");
    expect(res.status).toBe(200);
    expect(res.body.jobId).toBe("j1");
    expect(res.body.sources).toHaveLength(2);
    const buckets = res.body.sources.map((s: { bucket: string }) => s.bucket);
    expect(buckets).toContain("cloud");
    expect(buckets).toContain("repointed_rerun_needed");
    expect(res.body.summary.appPosture).toBe("partial");
  });

  it("claims moved ONLY for a run-keyed verified arrival", async () => {
    mocks.getConversionJob.mockResolvedValue(job("j1", [qvdBoundSqlRow]));
    mocks.listQvdRegistry.mockResolvedValue([factsEntry("sql_server")]);
    mocks.getMovementState.mockResolvedValue({
      "e-facts": {
        lastRun: { jobInstanceId: "run-2", status: "Completed", startedAt: "t" },
        verification: {
          verdict: "verified",
          jobInstanceId: "run-2",
          checkedAt: "2026-08-21T09:00:00Z",
          destinationTable: "dbo.Facts",
          reasonDetail: "RAW DRIVER TEXT MUST NOT LEAK",
        },
      },
    });

    const res = await request(makeApp()).get("/api/jobs/j1/data-location");
    expect(res.status).toBe(200);
    expect(res.body.sources[0].bucket).toBe("moved_awaiting_repoint");
    expect(res.body.sources[0].evidence).toContain("dbo.Facts");
    // Export boundary: raw driver text never leaves the movement store.
    expect(JSON.stringify(res.body)).not.toContain("RAW DRIVER TEXT");
  });

  it("fails closed when BOTH run ids are absent (legacy/corrupt state)", async () => {
    mocks.getConversionJob.mockResolvedValue(job("j1", [qvdBoundSqlRow]));
    mocks.listQvdRegistry.mockResolvedValue([factsEntry("sql_server")]);
    // Two absent jobInstanceIds compare equal (undefined === undefined) —
    // that must never count as a run-keyed verified arrival.
    mocks.getMovementState.mockResolvedValue({
      "e-facts": {
        lastRun: { status: "Completed", startedAt: "t" },
        verification: { verdict: "verified", checkedAt: "2026-08-21T09:00:00Z" },
      },
    });

    const res = await request(makeApp()).get("/api/jobs/j1/data-location");
    expect(res.body.sources[0].bucket).toBe("on_prem");
    expect(res.body.sources[0].note).toContain("isn't verified");
  });

  it("a verdict for an EARLIER run never claims moved", async () => {
    mocks.getConversionJob.mockResolvedValue(job("j1", [qvdBoundSqlRow]));
    mocks.listQvdRegistry.mockResolvedValue([factsEntry("sql_server")]);
    mocks.getMovementState.mockResolvedValue({
      "e-facts": {
        lastRun: { jobInstanceId: "run-3", status: "InProgress", startedAt: "t" },
        verification: {
          verdict: "verified",
          jobInstanceId: "run-2",
          checkedAt: "2026-08-21T09:00:00Z",
        },
      },
    });

    const res = await request(makeApp()).get("/api/jobs/j1/data-location");
    expect(res.body.sources[0].bucket).toBe("on_prem");
    expect(res.body.sources[0].note).toContain("isn't verified");
  });

  it("skips movement/registry reads for jobs without QVD rows", async () => {
    mocks.getConversionJob.mockResolvedValue(job("j1", [sqlOnlyRow]));
    const res = await request(makeApp()).get("/api/jobs/j1/data-location");
    expect(res.status).toBe(200);
    expect(res.body.sources[0].bucket).toBe("on_prem");
    expect(mocks.getMovementState).not.toHaveBeenCalled();
    expect(mocks.listQvdRegistry).not.toHaveBeenCalled();
  });

  it("an app with no recorded sources says so", async () => {
    mocks.getConversionJob.mockResolvedValue({
      id: "j1",
      name: "Legacy",
      status: "completed",
      conversionReport: {},
    });
    const res = await request(makeApp()).get("/api/jobs/j1/data-location");
    expect(res.body.summary.appPosture).toBe("no_sources");
    expect(res.body.summary.verdict).toContain("No data sources are recorded");
  });
});

describe("GET /api/data-location/estate", () => {
  it("rolls up completed jobs only, per posture", async () => {
    mocks.getConversionJobs.mockResolvedValue([
      job("a", [fabricRow]),
      job("b", [sqlOnlyRow]),
      job("c", [sqlOnlyRow], "pending"),
      { id: "d", name: "No report", status: "completed", conversionReport: null },
    ]);
    mocks.listQvdRegistry.mockResolvedValue([]);

    const res = await request(makeApp()).get("/api/data-location/estate");
    expect(res.status).toBe(200);
    expect(res.body.apps).toBe(2);
    expect(res.body.appCounts.allCloud).toBe(1);
    expect(res.body.appCounts.onPrem).toBe(1);
    expect(res.body.generatedAt).toBeTruthy();
    expect(res.body.rows).toHaveLength(2);
  });

  it("an empty estate is honest", async () => {
    mocks.getConversionJobs.mockResolvedValue([]);
    const res = await request(makeApp()).get("/api/data-location/estate");
    expect(res.body.apps).toBe(0);
    expect(res.body.headline).toContain("No completed conversions yet");
  });
});
