import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

const mocks = vi.hoisted(() => ({
  verifyAuditChain: vi.fn(),
  getAuditLogs: vi.fn(),
  createAuditLog: vi.fn(),
}));

vi.mock("../storage", () => ({
  storage: {
    verifyAuditChain: mocks.verifyAuditChain,
    getAuditLogs: mocks.getAuditLogs,
    createAuditLog: mocks.createAuditLog,
  },
}));

vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock("../middleware/auth", () => ({
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock("./clientInfo", () => ({
  getClientInfo: () => ({ ipAddress: "10.0.0.1", userAgent: "ua", username: "tester" }),
}));

import { registerAuditRoutes } from "./audit";

function makeApp() {
  const app = express();
  app.use(express.json());
  registerAuditRoutes(app);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createAuditLog.mockResolvedValue(undefined);
});

describe("GET /api/admin/audit/verify", () => {
  it("returns the chain verification result and writes its own audit row", async () => {
    mocks.verifyAuditChain.mockResolvedValueOnce({
      ok: true,
      totalRows: 1234,
      brokenRowIds: [],
    });

    const res = await request(makeApp()).get("/api/admin/audit/verify");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, totalRows: 1234, brokenRowIds: [] });
    expect(mocks.verifyAuditChain).toHaveBeenCalledWith({ since: undefined, until: undefined });
    expect(mocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "file_downloaded",
        details: expect.objectContaining({
          op: "audit_chain_verify",
          ok: true,
          totalRows: 1234,
          brokenCount: 0,
        }),
      }),
    );
  });

  it("passes through since/until ISO timestamps as Dates", async () => {
    mocks.verifyAuditChain.mockResolvedValueOnce({ ok: true, totalRows: 0, brokenRowIds: [] });
    const res = await request(makeApp())
      .get("/api/admin/audit/verify")
      .query({ since: "2026-01-01T00:00:00.000Z", until: "2026-02-01T00:00:00.000Z" });
    expect(res.status).toBe(200);
    const arg = mocks.verifyAuditChain.mock.calls[0]![0];
    expect(arg.since).toBeInstanceOf(Date);
    expect(arg.until).toBeInstanceOf(Date);
    expect(arg.since.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  it("400s with details for invalid query strings", async () => {
    const res = await request(makeApp()).get("/api/admin/audit/verify").query({ since: "not-a-date" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/invalid query/i);
    expect(res.body.details).toBeDefined();
    expect(mocks.verifyAuditChain).not.toHaveBeenCalled();
  });

  it("reports broken count when chain verification finds tampering", async () => {
    mocks.verifyAuditChain.mockResolvedValueOnce({
      ok: false,
      totalRows: 100,
      brokenRowIds: ["row-7", "row-12"],
    });
    const res = await request(makeApp()).get("/api/admin/audit/verify");
    expect(res.body.ok).toBe(false);
    expect(res.body.brokenRowIds).toHaveLength(2);
    expect(mocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({ ok: false, brokenCount: 2 }),
      }),
    );
  });

  it("serializes only safe structured diagnostics for corrupt details", async () => {
    mocks.verifyAuditChain.mockResolvedValueOnce({
      ok: false,
      totalRows: 2,
      brokenRowIds: ["safe-row"],
      unverifiableRowIds: ["safe-row"],
      corruptDetails: {
        count: 1,
        rowIds: ["safe-row"],
        diagnostics: [{ rowId: "safe-row", provider: "sqlite", reason: "malformed_json" }],
      },
    });
    const res = await request(makeApp()).get("/api/admin/audit/verify");
    expect(res.status).toBe(200);
    expect(res.body.corruptDetails.count).toBe(1);
    expect(JSON.stringify(res.body)).not.toContain("unsafe-secret");
    expect(mocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({ brokenCount: 1 }),
      }),
    );
  });
});

describe("GET /api/admin/audit/tail", () => {
  it("returns the most recent rows with hash-chain fields only", async () => {
    mocks.getAuditLogs.mockResolvedValueOnce([
      {
        id: "1",
        createdAt: new Date("2026-05-01T00:00:00Z"),
        action: "user_login",
        username: "alice",
        rowHash: "aaaa",
        prevHash: "bbbb",
        details: { ip: "10.0.0.1" }, // must NOT leak through
        ipAddress: "10.0.0.1",
        userAgent: "Chrome",
      },
    ]);

    const res = await request(makeApp()).get("/api/admin/audit/tail").query({ limit: "20" });

    expect(res.status).toBe(200);
    expect(res.body.rows).toHaveLength(1);
    const r = res.body.rows[0];
    expect(r.id).toBe("1");
    expect(r.action).toBe("user_login");
    expect(r.rowHash).toBe("aaaa");
    expect(r.prevHash).toBe("bbbb");
    expect(r.details).toBeUndefined();
    expect(r.ipAddress).toBeUndefined();
  });

  it("defaults limit to 20 when not provided", async () => {
    mocks.getAuditLogs.mockResolvedValueOnce([]);
    await request(makeApp()).get("/api/admin/audit/tail");
    expect(mocks.getAuditLogs).toHaveBeenCalledWith({ limit: 20, offset: 0 });
  });

  it("400s on out-of-range limits", async () => {
    const res = await request(makeApp()).get("/api/admin/audit/tail").query({ limit: "10000" });
    expect(res.status).toBe(400);
    expect(mocks.getAuditLogs).not.toHaveBeenCalled();
  });

  it("400s on non-numeric limit", async () => {
    const res = await request(makeApp()).get("/api/admin/audit/tail").query({ limit: "abc" });
    expect(res.status).toBe(400);
  });
});
