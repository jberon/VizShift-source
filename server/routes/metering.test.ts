/**
 * Integration test for /api/admin/metering routes — Task #136
 * (round-6 review-fix #3). Locks response shape for the per-org
 * detail endpoint and the quota PUT/DELETE mutations so the
 * frontend contract doesn't drift.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";
import express from "express";
import request from "supertest";

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res, next)).catch(next),
}));
vi.mock("../audit/chain", () => ({
  appendAuditLog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../services/metering", () => ({
  METERING_EVENT_KINDS: [
    "ai_tokens_in",
    "ai_tokens_out",
    "ai_request",
    "conversion_minutes",
    "storage_bytes_written",
    "sidecar_minutes",
  ] as const,
  normalizeOrgId: (s: string) => (s.trim() === "" ? "unassigned" : s.trim()),
  periodYm: () => "2026-05",
  getOrgUsage: vi.fn().mockResolvedValue({
    ai_tokens_in: 100,
    ai_tokens_out: 50,
    ai_request: 5,
    conversion_minutes: 12,
    storage_bytes_written: 1024,
    sidecar_minutes: 3,
  }),
  getOrgTrend: vi.fn().mockResolvedValue([
    { period: "2026-04", usage: { ai_tokens_in: 1, ai_tokens_out: 0, ai_request: 0, conversion_minutes: 0, storage_bytes_written: 0, sidecar_minutes: 0 } },
  ]),
  getOrgStorageTrend: vi.fn().mockResolvedValue([
    { period: "2026-04", gb: 1.25 },
    { period: "2026-05", gb: 2.5 },
  ]),
  getOrgStorageGbMonths: vi.fn().mockResolvedValue(2.5),
  listOrgUsageForPeriod: vi.fn().mockResolvedValue([]),
  listQuotas: vi.fn().mockResolvedValue([
    { orgId: "Cardiology", kind: "ai_tokens_in", capPerMonth: 10000, updatedAt: new Date(), updatedBy: "alice" },
  ]),
  loadQuota: vi.fn().mockResolvedValue({
    org_id: "Cardiology",
    event_kind: "ai_tokens_in",
    cap_per_month: 10000,
    updated_at: new Date(),
    updated_by: "alice",
  }),
  setQuota: vi.fn().mockResolvedValue(undefined),
  deleteQuota: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../services/chargebackReport", () => ({
  buildChargebackReport: vi.fn(),
  renderChargebackCsv: vi.fn(),
  renderChargebackPdf: vi.fn(),
}));
vi.mock("../lib/reqContext", () => ({
  safeReqIp: () => "127.0.0.1",
  safeReqHeader: () => "test",
}));

import { registerMeteringRoutes } from "./metering";
import { appendAuditLog } from "../audit/chain";

function makeApp() {
  const app = express();
  app.use(express.json());
  // Stub req.user so `actor()` is happy.
  app.use((req: any, _res, next) => {
    req.user = { id: "user-1", username: "alice", role: "admin" };
    next();
  });
  registerMeteringRoutes(app);
  return app;
}

describe("/api/admin/metering — integration shape", () => {
  beforeEach(() => vi.clearAllMocks());

  it("GET /:orgId returns {orgId, period, usage, trend, storageTrend, quotas}", async () => {
    const r = await request(makeApp()).get("/api/admin/metering/Cardiology");
    expect(r.status).toBe(200);
    expect(r.body.orgId).toBe("Cardiology");
    expect(r.body.period).toBe("2026-05");
    expect(r.body.usage).toMatchObject({ ai_tokens_in: 100, ai_request: 5 });
    expect(Array.isArray(r.body.trend)).toBe(true);
    expect(Array.isArray(r.body.storageTrend)).toBe(true);
    expect(r.body.storageTrend[0]).toMatchObject({ period: "2026-04", gb: 1.25 });
    expect(Array.isArray(r.body.quotas)).toBe(true);
  });

  it("PUT /quotas/:orgId/:kind audits as `quota_set` (not `quota_exceeded`)", async () => {
    const r = await request(makeApp())
      .put("/api/admin/metering/quotas/Cardiology/ai_tokens_in")
      .send({ capPerMonth: 50000 });
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    expect(appendAuditLog).toHaveBeenCalledTimes(1);
    const call = (appendAuditLog as any).mock.calls[0][0];
    expect(call.action).toBe("quota_set");
    expect(call.details).toMatchObject({
      op: "quota_set",
      orgId: "Cardiology",
      kind: "ai_tokens_in",
      capPerMonth: 50000,
    });
  });

  it("DELETE /quotas/:orgId/:kind audits as `quota_cleared` (not `quota_exceeded`)", async () => {
    const r = await request(makeApp()).delete(
      "/api/admin/metering/quotas/Cardiology/ai_tokens_in",
    );
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    const call = (appendAuditLog as any).mock.calls[0][0];
    expect(call.action).toBe("quota_cleared");
    expect(call.details).toMatchObject({
      op: "quota_cleared",
      orgId: "Cardiology",
      kind: "ai_tokens_in",
    });
  });

  it("PUT /quotas with invalid kind returns 400", async () => {
    const r = await request(makeApp())
      .put("/api/admin/metering/quotas/Cardiology/not_a_kind")
      .send({ capPerMonth: 1 });
    expect(r.status).toBe(400);
  });
});
