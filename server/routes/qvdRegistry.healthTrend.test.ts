/**
 * Route tests for `GET /api/admin/qvd-registry/health-trend` (Task #48).
 * Auth + query-param parsing + payload-shape coverage; the storage
 * layer is mocked so we're testing only the route wiring.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const mocks = vi.hoisted(() => ({
  getRegistryHealthTrend: vi.fn(),
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
}));

vi.mock("../storage", () => ({
  storage: {
    getRegistryHealthTrend: mocks.getRegistryHealthTrend,
    listQvdRegistry: vi.fn().mockResolvedValue([]),
    bulkUpsertQvdRegistry: vi.fn(),
    getAppSetting: vi.fn().mockResolvedValue(undefined),
    setAppSetting: vi.fn(),
    deleteAppSetting: vi.fn(),
    createQvdRegistryEntry: vi.fn(),
    updateQvdRegistryEntry: vi.fn(),
    deleteQvdRegistryEntry: vi.fn(),
    getQvdRegistryEntry: vi.fn(),
    listQvdRegistrySuggestions: vi.fn(),
    getQvdRegistrySuggestion: vi.fn(),
    acceptQvdRegistrySuggestion: vi.fn(),
    markQvdRegistrySuggestion: vi.fn(),
    recordRegistryProbeResults: vi.fn(),
    appendRegistryProbeHistory: vi.fn(),
    listRegistryProbeHistory: vi.fn(),
  },
}));

vi.mock("../audit/chain", () => ({
  appendAuditLog: vi.fn().mockResolvedValue("audit-id"),
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) => {
    if (!mocks.user) return res.status(401).json({ error: "Authentication required" });
    (req as any).user = mocks.user;
    (req as any).isAuthenticated = () => true;
    next();
  },
  requireMinRole:
    (minRole: "admin" | "analyst" | "viewer") =>
    (req: Request, res: Response, next: NextFunction) => {
      const order = { viewer: 1, analyst: 2, admin: 3 } as const;
      const u = (req as any).user as { role: keyof typeof order } | undefined;
      if (!u) return res.status(401).json({ error: "Authentication required" });
      if (order[u.role] < order[minRole]) return res.status(403).json({ error: "Forbidden" });
      next();
    },
  requireRole: (..._roles: string[]) => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

import { registerQvdRegistryRoutes } from "./qvdRegistry";
import { csrfProtection } from "../middleware/csrf";

function buildApp() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use(csrfProtection);
  registerQvdRegistryRoutes(app);
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: err.message });
  });
  return app;
}

const ANALYST = { id: "u-1", username: "alice", role: "analyst" as const };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = ANALYST;
});

describe("GET /api/admin/qvd-registry/health-trend", () => {
  it("401 when unauthenticated", async () => {
    mocks.user = null;
    const app = buildApp();
    const res = await request(app).get("/api/admin/qvd-registry/health-trend");
    expect(res.status).toBe(401);
    expect(mocks.getRegistryHealthTrend).not.toHaveBeenCalled();
  });

  it("returns trend payload with default days=30, bucketHours=24", async () => {
    mocks.getRegistryHealthTrend.mockResolvedValue([
      {
        bucketStart: new Date("2026-05-07T00:00:00.000Z"),
        ok: 4,
        unreachable: 1,
        table_missing: 0,
        error: 0,
        not_supported: 0,
        total: 5,
      },
    ]);
    const app = buildApp();
    const res = await request(app).get("/api/admin/qvd-registry/health-trend");
    expect(res.status).toBe(200);
    expect(res.body.trend).toHaveLength(1);
    expect(res.body.trend[0]).toMatchObject({ ok: 4, unreachable: 1, total: 5 });
    expect(mocks.getRegistryHealthTrend).toHaveBeenCalledWith({
      days: 30,
      bucketHours: 24,
    });
  });

  it("honors ?days=N&bucketHours=N query params", async () => {
    mocks.getRegistryHealthTrend.mockResolvedValue([]);
    const app = buildApp();
    const res = await request(app).get(
      "/api/admin/qvd-registry/health-trend?days=7&bucketHours=6",
    );
    expect(res.status).toBe(200);
    expect(mocks.getRegistryHealthTrend).toHaveBeenCalledWith({
      days: 7,
      bucketHours: 6,
    });
  });

  it("falls back to defaults when params are non-numeric", async () => {
    mocks.getRegistryHealthTrend.mockResolvedValue([]);
    const app = buildApp();
    const res = await request(app).get(
      "/api/admin/qvd-registry/health-trend?days=foo&bucketHours=bar",
    );
    expect(res.status).toBe(200);
    expect(mocks.getRegistryHealthTrend).toHaveBeenCalledWith({
      days: 30,
      bucketHours: 24,
    });
  });

  it("returns empty trend array when no data", async () => {
    mocks.getRegistryHealthTrend.mockResolvedValue([]);
    const app = buildApp();
    const res = await request(app).get("/api/admin/qvd-registry/health-trend");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ trend: [] });
  });
});
