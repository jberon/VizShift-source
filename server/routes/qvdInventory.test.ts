/**
 * Task #449 — route tests for the QVD-inventory review endpoints.
 *
 * Contract under test (mocked storage; status derivation + path parsing run
 * for real):
 *   - GET returns the derived status, indirection caveats, scanned refs, and
 *     any stored confirmation (with staleness).
 *   - POST refuses to confirm apps with nothing to confirm (no script / no
 *     indirection caveats), rejects malformed manual paths listing the
 *     offender, and maps the storage failure union to 404/400/409 — the 409
 *     carries the CURRENT script sha so the client can re-review.
 *   - Both mutations append `qvd_registry_changed` audit rows with
 *     details.op inventory_confirmed / inventory_confirmation_revoked.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import { hashLoadScript } from "../services/qvdInventoryStatus";

const mocks = vi.hoisted(() => ({
  getConversionJob: vi.fn(),
  getQvdInventoryReview: vi.fn(),
  saveQvdInventoryReview: vi.fn(),
  deleteQvdInventoryReview: vi.fn(),
  appendAuditLog: vi.fn(async () => undefined),
}));

vi.mock("../storage", () => ({
  storage: {
    getConversionJob: mocks.getConversionJob,
    getQvdInventoryReview: mocks.getQvdInventoryReview,
    saveQvdInventoryReview: mocks.saveQvdInventoryReview,
    deleteQvdInventoryReview: mocks.deleteQvdInventoryReview,
  },
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock("../middleware/scope", () => ({
  requireScope: () => (_req: Request, _res: Response, next: NextFunction) => next(),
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

import { registerQvdInventoryRoutes } from "./qvdInventory";

function makeApp() {
  const app = express();
  app.use(express.json());
  registerQvdInventoryRoutes(app);
  return app;
}

const DOLLAR = "SET vDir = lib://Extracts;\nLOAD A FROM [$(vDir)/Sales.qvd] (qvd);";
const CLEAN = "LOAD A FROM [lib://Extracts/Sales.qvd] (qvd);";

function job(loadScript: string | null) {
  return {
    id: "j1",
    name: "App",
    status: "completed",
    conversionReport:
      loadScript === null
        ? { summary: {} }
        : {
            summary: {},
            qvdMetadata: {
              tableName: "T",
              creator: "c",
              creationTime: "2026-01-01",
              recordCount: 1,
              fieldCount: 1,
              loadScript,
            },
          },
  };
}

const REVIEW = (sha: string) => ({
  jobId: "j1",
  scriptSha256: sha,
  addedRefs: [{ basename: "missed.qvd", dirPaths: [] }],
  note: "checked",
  confirmedBy: "u-1",
  confirmedByUsername: "analyst1",
  confirmedAt: "2026-08-21T12:00:00.000Z",
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/jobs/:id/qvd-inventory", () => {
  it("404s on unknown job", async () => {
    mocks.getConversionJob.mockResolvedValue(undefined);
    const res = await request(makeApp()).get("/api/jobs/nope/qvd-inventory");
    expect(res.status).toBe(404);
  });

  it("auto for clean scripts, unconfirmed for indirection without review", async () => {
    mocks.getConversionJob.mockResolvedValue(job(CLEAN));
    mocks.getQvdInventoryReview.mockResolvedValue(undefined);
    const clean = await request(makeApp()).get("/api/jobs/j1/qvd-inventory");
    expect(clean.status).toBe(200);
    expect(clean.body.status).toBe("auto");
    expect(clean.body.scanRefs.map((r: any) => r.basename)).toEqual(["Sales.qvd"]);

    mocks.getConversionJob.mockResolvedValue(job(DOLLAR));
    const dirty = await request(makeApp()).get("/api/jobs/j1/qvd-inventory");
    expect(dirty.body.status).toBe("unconfirmed");
    expect(dirty.body.caveats.map((c: any) => c.code)).toEqual([
      "dollar_expansion_not_evaluated",
    ]);
    expect(dirty.body.confirmation).toBeNull();
    expect(dirty.body.staleConfirmation).toBe(false);
  });

  it("confirmed with fresh review; stale review returns unconfirmed + flag", async () => {
    mocks.getConversionJob.mockResolvedValue(job(DOLLAR));
    mocks.getQvdInventoryReview.mockResolvedValue(REVIEW(hashLoadScript(DOLLAR)));
    const fresh = await request(makeApp()).get("/api/jobs/j1/qvd-inventory");
    expect(fresh.body.status).toBe("confirmed");
    expect(fresh.body.confirmation.confirmedByUsername).toBe("analyst1");
    expect(fresh.body.manualRefs).toEqual([{ basename: "missed.qvd", dirPaths: [] }]);

    mocks.getQvdInventoryReview.mockResolvedValue(REVIEW("0".repeat(64)));
    const stale = await request(makeApp()).get("/api/jobs/j1/qvd-inventory");
    expect(stale.body.status).toBe("unconfirmed");
    expect(stale.body.staleConfirmation).toBe(true);
  });
});

describe("POST /api/jobs/:id/qvd-inventory/confirm", () => {
  const sha = hashLoadScript(DOLLAR);

  it("400s on malformed body and on non-.qvd manual paths (naming the offender)", async () => {
    const bad = await request(makeApp())
      .post("/api/jobs/j1/qvd-inventory/confirm")
      .send({ scriptSha256: "xyz" });
    expect(bad.status).toBe(400);

    mocks.getConversionJob.mockResolvedValue(job(DOLLAR));
    const badPath = await request(makeApp())
      .post("/api/jobs/j1/qvd-inventory/confirm")
      .send({ scriptSha256: sha, addedRefs: [{ path: "notes.txt" }] });
    expect(badPath.status).toBe(400);
    expect(badPath.body.error).toContain("notes.txt");
    expect(mocks.saveQvdInventoryReview).not.toHaveBeenCalled();
  });

  it("400s when there is nothing to confirm (no script / no indirection)", async () => {
    mocks.getConversionJob.mockResolvedValue(job(null));
    const noScript = await request(makeApp())
      .post("/api/jobs/j1/qvd-inventory/confirm")
      .send({ scriptSha256: sha });
    expect(noScript.status).toBe(400);

    mocks.getConversionJob.mockResolvedValue(job(CLEAN));
    const clean = await request(makeApp())
      .post("/api/jobs/j1/qvd-inventory/confirm")
      .send({ scriptSha256: hashLoadScript(CLEAN) });
    expect(clean.status).toBe(400);
    expect(clean.body.error).toContain("Nothing to confirm");
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("409s with the CURRENT sha when the script changed under the reviewer", async () => {
    mocks.getConversionJob.mockResolvedValue(job(DOLLAR));
    mocks.saveQvdInventoryReview.mockResolvedValue({
      ok: false,
      reason: "script_changed",
      currentScriptSha256: sha,
    });
    const res = await request(makeApp())
      .post("/api/jobs/j1/qvd-inventory/confirm")
      .send({ scriptSha256: "0".repeat(64) });
    expect(res.status).toBe(409);
    expect(res.body.currentScriptSha256).toBe(sha);
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("saves, audits with details.op inventory_confirmed, and echoes the review", async () => {
    mocks.getConversionJob.mockResolvedValue(job(DOLLAR));
    mocks.saveQvdInventoryReview.mockResolvedValue({
      ok: true,
      review: REVIEW(sha),
      indexRows: 3,
    });
    const res = await request(makeApp())
      .post("/api/jobs/j1/qvd-inventory/confirm")
      .send({
        scriptSha256: sha.toUpperCase(),
        note: "verified against prod folder",
        addedRefs: [{ path: "lib://Extracts/missed.qvd" }],
      });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.indexRows).toBe(3);
    // Route lowercases the sha before handing it to storage.
    expect(mocks.saveQvdInventoryReview).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: "j1",
        expectedScriptSha256: sha,
        addedRefs: [{ basename: "missed.qvd", dirPaths: ["lib://Extracts"] }],
      }),
    );
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "qvd_registry_changed",
        jobId: "j1",
        details: expect.objectContaining({
          op: "inventory_confirmed",
          addedRefCount: 1,
          addedRefs: ["missed.qvd"],
        }),
      }),
    );
  });
});

describe("DELETE /api/jobs/:id/qvd-inventory/confirm", () => {
  it("404s when there is no confirmation (and never audits)", async () => {
    mocks.getQvdInventoryReview.mockResolvedValue(undefined);
    const res = await request(makeApp()).delete("/api/jobs/j1/qvd-inventory/confirm");
    expect(res.status).toBe(404);
    expect(mocks.appendAuditLog).not.toHaveBeenCalled();
  });

  it("revokes and audits with details.op inventory_confirmation_revoked", async () => {
    mocks.getQvdInventoryReview.mockResolvedValue(REVIEW("a".repeat(64)));
    mocks.deleteQvdInventoryReview.mockResolvedValue(true);
    const res = await request(makeApp()).delete("/api/jobs/j1/qvd-inventory/confirm");
    expect(res.status).toBe(200);
    expect(mocks.deleteQvdInventoryReview).toHaveBeenCalledWith("j1");
    expect(mocks.appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "qvd_registry_changed",
        details: expect.objectContaining({
          op: "inventory_confirmation_revoked",
          addedRefCount: 1,
        }),
      }),
    );
  });
});
