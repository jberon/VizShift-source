/**
 * Task #499 — route tests for the pilot-coverage endpoints.
 *
 * Honesty contracts under test:
 *  - the matrix/recommendation derive only from persisted reports (real
 *    shared classifier + real triage over mocked storage rows);
 *  - the export refuses unknown / not-completed / no-external-source ids
 *    (fail-closed — no silent skips, no filler candidates);
 *  - exports are audited with the catalogued op and re-derive gaps from
 *    the whole estate, not the client's selection.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

const mocks = vi.hoisted(() => ({
  getConversionJobs: vi.fn(async () => [] as unknown[]),
  createAuditLog: vi.fn(async () => undefined),
}));

vi.mock("../storage", () => ({
  storage: {
    getConversionJobs: mocks.getConversionJobs,
    createAuditLog: mocks.createAuditLog,
  },
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock("../middleware/scope", () => ({
  scopeFromRequest: () => undefined,
}));

vi.mock("../middleware/errorHandler", () => ({
  asyncHandler:
    (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(fn(req, res, next)).catch(next);
    },
}));

vi.mock("./clientInfo", () => ({
  getClientInfo: () => ({ ipAddress: "127.0.0.1", userAgent: "test" }),
}));

import { registerPilotCoverageRoutes } from "./pilotCoverage";

function makeApp() {
  const app = express();
  app.use(express.json());
  registerPilotCoverageRoutes(app);
  return app;
}

function reportWithKinds(kinds: string[], placeholder = 0) {
  return {
    mFidelity: {
      dataSources: kinds.map((kind, i) => ({ name: `src${i}`, type: "other", kind })),
      counts: { real: kinds.length - placeholder, placeholder, manualReview: 0 },
    },
  };
}

const sqlJob = {
  id: "sql-1",
  name: "Sales Ops",
  status: "completed",
  conversionReport: reportWithKinds(["sql_server"]),
};
const mixedJob = {
  id: "mixed-1",
  name: "Web Metrics",
  status: "completed",
  conversionReport: reportWithKinds(["qvd", "rest"], 2), // 2 placeholders → needs_review
};
const pendingJob = { id: "pend-1", name: "Later", status: "pending", conversionReport: null };
const inlineJob = {
  id: "inline-1",
  name: "Demo Calendar",
  status: "completed",
  conversionReport: reportWithKinds(["inline"]),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getConversionJobs.mockResolvedValue([sqlJob, mixedJob, pendingJob, inlineJob]);
});

describe("GET /api/pilot-coverage", () => {
  it("builds the matrix and a recommended set from persisted facts", async () => {
    const res = await request(makeApp()).get("/api/pilot-coverage");
    expect(res.status).toBe(200);
    expect(res.body.disclaimer).toContain("does not assert");
    expect(res.body.matrix.rows).toHaveLength(5);
    expect(res.body.matrix.unclassifiable).toBe(1);
    expect(res.body.matrix.internalOnly).toBe(1);
    // mixed covers qvd+api (gain 2) then sql covers onprem_db → 2 apps, 3 scenarios.
    expect(res.body.recommendation.set.map((c: { jobId: string }) => c.jobId)).toEqual([
      "mixed-1",
      "sql-1",
    ]);
    expect(res.body.recommendation.gaps).toEqual([]);
  });

  it("is deterministic regardless of storage row order", async () => {
    mocks.getConversionJobs.mockResolvedValue([inlineJob, pendingJob, mixedJob, sqlJob]);
    const res = await request(makeApp()).get("/api/pilot-coverage");
    expect(res.body.recommendation.set.map((c: { jobId: string }) => c.jobId)).toEqual([
      "mixed-1",
      "sql-1",
    ]);
  });

  it("reports a core-scenario gap when nothing can cover it", async () => {
    mocks.getConversionJobs.mockResolvedValue([sqlJob]);
    const res = await request(makeApp()).get("/api/pilot-coverage");
    const gaps = res.body.recommendation.gaps as Array<{ scenario: string; kind: string }>;
    expect(gaps.map((g) => g.scenario).sort()).toEqual(["api", "qvd"]);
    expect(gaps.every((g) => g.kind === "absent")).toBe(true);
  });
});

describe("POST /api/pilot-coverage/export", () => {
  it("exports CSV for a valid selection and audits the download", async () => {
    const res = await request(makeApp())
      .post("/api/pilot-coverage/export")
      .send({ jobIds: ["mixed-1", "sql-1"], format: "csv" });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toContain("pilot-plan.csv");
    expect(res.text).toContain("Sales Ops");
    expect(res.text).toContain("does not assert");
    expect(mocks.createAuditLog).toHaveBeenCalledTimes(1);
    const call = mocks.createAuditLog.mock.calls[0][0] as {
      action: string;
      details: { op: string; jobCount: number };
    };
    expect(call.action).toBe("file_downloaded");
    expect(call.details.op).toBe("pilot_plan_csv");
    expect(call.details.jobCount).toBe(2);
  });

  it("exports Markdown with the estate-derived gaps, not the selection's view", async () => {
    // Selection covers only onprem_db, but the estate has NO api/qvd
    // completions — the document must still state those gaps.
    mocks.getConversionJobs.mockResolvedValue([sqlJob]);
    const res = await request(makeApp())
      .post("/api/pilot-coverage/export")
      .send({ jobIds: ["sql-1"], format: "markdown" });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/markdown");
    expect(res.text).toContain("# Pilot coverage plan");
    // This selection IS the recommendation for this estate.
    expect(res.text).toContain("## Recommended pilot set");
    expect(res.text).toContain("No app in the estate records QVD files sources");
    const call = mocks.createAuditLog.mock.calls[0][0] as { details: { op: string } };
    expect(call.details.op).toBe("pilot_plan_md");
  });

  it("labels a partial hand-picked selection 'Selected' and states what it skips", async () => {
    // Estate can cover qvd+api via mixed-1, but the operator exports only
    // the sql app: the document must carry not_selected gaps and must NOT
    // claim to be the recommendation.
    const res = await request(makeApp())
      .post("/api/pilot-coverage/export")
      .send({ jobIds: ["sql-1"], format: "markdown" });
    expect(res.status).toBe(200);
    expect(res.text).toContain("## Selected pilot set");
    expect(res.text).not.toContain("## Recommended pilot set");
    expect(res.text).toContain("can cover QVD files, but none is in this selection");
    expect(res.text).toContain("can cover API / web service, but none is in this selection");
  });

  it("refuses unknown ids outright (no silent skip, no audit)", async () => {
    const res = await request(makeApp())
      .post("/api/pilot-coverage/export")
      .send({ jobIds: ["sql-1", "nope"], format: "csv" });
    expect(res.status).toBe(400);
    expect(res.body.invalidIds).toEqual(["nope"]);
    expect(mocks.createAuditLog).not.toHaveBeenCalled();
  });

  it("refuses not-completed and no-external-source apps", async () => {
    const res = await request(makeApp())
      .post("/api/pilot-coverage/export")
      .send({ jobIds: ["pend-1", "inline-1"], format: "csv" });
    expect(res.status).toBe(400);
    expect(res.body.invalidIds).toEqual(["pend-1", "inline-1"]);
  });

  it("validates the body shape", async () => {
    const res = await request(makeApp())
      .post("/api/pilot-coverage/export")
      .send({ jobIds: [], format: "pdf" });
    expect(res.status).toBe(400);
  });
});
