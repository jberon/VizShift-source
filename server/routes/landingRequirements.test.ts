/**
 * Route tests for GET /api/landing-requirements (Task #439).
 *
 * Contract under test:
 *   - JSON branch: estate JSON, NOT audited (page-view read).
 *   - ?format=csv / ?format=xlsx: attachment headers + `file_downloaded`
 *     audit rows with details.op landing_requirements_csv / _xlsx.
 *   - ABAC scope from the session is pushed into storage.getConversionJobs.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

const SCOPE_SENTINEL = { ownRecordsOnly: true, userId: "u-1" };

const mocks = vi.hoisted(() => ({
  getConversionJobs: vi.fn(),
  createAuditLog: vi.fn(),
  scopeFromRequest: vi.fn(),
  listQvdInventoryReviewFacts: vi.fn(),
}));

vi.mock("../storage", () => ({
  storage: {
    getConversionJobs: mocks.getConversionJobs,
    createAuditLog: mocks.createAuditLog,
    listQvdInventoryReviewFacts: mocks.listQvdInventoryReviewFacts,
  },
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock("../middleware/scope", () => ({
  scopeFromRequest: mocks.scopeFromRequest,
}));

vi.mock("./clientInfo", () => ({
  getClientInfo: () => ({ actor: "tester", ipAddress: "127.0.0.1" }),
}));

vi.mock("../middleware/errorHandler", () => ({
  asyncHandler:
    (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(fn(req, res, next)).catch(next);
    },
}));

import { registerLandingRequirementsRoutes } from "./landingRequirements";

function makeApp() {
  const app = express();
  registerLandingRequirementsRoutes(app);
  return app;
}

const JOBS = [
  {
    id: "j1",
    name: "Claims Dashboard",
    status: "completed",
    conversionReport: {
      summary: {
        totalFields: 0,
        convertedFields: 0,
        warningsCount: 0,
        errorsCount: 0,
        recordsProcessed: 0,
      },
      mFidelity: {
        counts: { real: 1, placeholder: 0 },
        tables: [],
        dataSources: [
          {
            name: "fact_claims.qvd",
            type: "file",
            kind: "qvd",
            upstreamKind: "sql_server",
            registryBound: true,
            server: "edw-prod.corp.example.org",
            database: "ClaimsDW",
            schema: "dbo",
            sourceTable: "fact_claims",
          },
        ],
      },
    },
  },
  { id: "j2", name: "No Analysis", status: "failed", conversionReport: null },
];

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getConversionJobs.mockResolvedValue(JOBS);
  mocks.listQvdInventoryReviewFacts.mockResolvedValue([]);
  mocks.createAuditLog.mockResolvedValue(undefined);
  mocks.scopeFromRequest.mockReturnValue(SCOPE_SENTINEL);
});

describe("GET /api/landing-requirements", () => {
  it("returns the derived estate JSON and does NOT audit the page view", async () => {
    const res = await request(makeApp()).get("/api/landing-requirements");
    expect(res.status).toBe(200);
    expect(res.body.basis).toEqual({ analyzedApps: 1, totalApps: 2 });
    expect(res.body.landingOrder).toHaveLength(1);
    expect(res.body.landingOrder[0].object).toBe("dbo.fact_claims");
    expect(res.body.landingOrder[0].viaQvd).toBe(true);
    expect(res.body.notAnalyzed).toHaveLength(1);
    expect(mocks.createAuditLog).not.toHaveBeenCalled();
  });

  it("pushes the session ABAC scope into the jobs query", async () => {
    await request(makeApp()).get("/api/landing-requirements");
    expect(mocks.getConversionJobs).toHaveBeenCalledWith({ scope: SCOPE_SENTINEL });
  });

  it("?format=csv sends an attachment and audits file_downloaded with the csv op", async () => {
    const res = await request(makeApp()).get("/api/landing-requirements?format=csv");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toBe(
      'attachment; filename="cloud_landing_requirements.csv"',
    );
    expect(res.text.split("\n")[0]).toContain("category,rank,object");
    expect(res.text).toContain("must_land,1,dbo.fact_claims");
    expect(mocks.createAuditLog).toHaveBeenCalledTimes(1);
    expect(mocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "file_downloaded",
        details: { op: "landing_requirements_csv", jobCount: 2 },
        actor: "tester",
      }),
    );
  });

  it("?format=xlsx sends a workbook and audits file_downloaded with the xlsx op", async () => {
    const res = await request(makeApp())
      .get("/api/landing-requirements?format=xlsx")
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c) => chunks.push(c as Buffer));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("spreadsheetml.sheet");
    expect(res.headers["content-disposition"]).toBe(
      'attachment; filename="cloud_landing_requirements.xlsx"',
    );
    // XLSX = zip container → starts with PK
    expect((res.body as Buffer).subarray(0, 2).toString("latin1")).toBe("PK");
    expect(mocks.createAuditLog).toHaveBeenCalledTimes(1);
    expect(mocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "file_downloaded",
        details: { op: "landing_requirements_xlsx", jobCount: 2 },
      }),
    );
  });

  it("unknown format falls back to JSON", async () => {
    const res = await request(makeApp()).get("/api/landing-requirements?format=weird");
    expect(res.status).toBe(200);
    expect(res.body.basis).toBeDefined();
    expect(mocks.createAuditLog).not.toHaveBeenCalled();
  });
});
