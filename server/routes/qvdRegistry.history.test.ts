/**
 * End-to-end tests for `GET /api/admin/qvd-registry/:id/history`
 * (Task #44). Auth + 404 + payload-shape coverage; the storage layer
 * is mocked so we're testing only the route wiring.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const mocks = vi.hoisted(() => ({
  getQvdRegistryEntry: vi.fn(),
  listRegistryProbeHistory: vi.fn(),
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
}));

vi.mock("../storage", () => ({
  storage: {
    getQvdRegistryEntry: mocks.getQvdRegistryEntry,
    listRegistryProbeHistory: mocks.listRegistryProbeHistory,
    // unused-but-imported by the surrounding registerQvdRegistryRoutes
    listQvdRegistry: vi.fn().mockResolvedValue([]),
    bulkUpsertQvdRegistry: vi.fn(),
    getAppSetting: vi.fn().mockResolvedValue(undefined),
    setAppSetting: vi.fn(),
    deleteAppSetting: vi.fn(),
    createQvdRegistryEntry: vi.fn(),
    updateQvdRegistryEntry: vi.fn(),
    deleteQvdRegistryEntry: vi.fn(),
    listQvdRegistrySuggestions: vi.fn(),
    getQvdRegistrySuggestion: vi.fn(),
    acceptQvdRegistrySuggestion: vi.fn(),
    markQvdRegistrySuggestion: vi.fn(),
    recordRegistryProbeResults: vi.fn(),
    appendRegistryProbeHistory: vi.fn(),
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

const ANALYST = { id: "u-analyst", username: "bob", role: "analyst" as const };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user = ANALYST;
});

describe("GET /api/admin/qvd-registry/:id/history", () => {
  it("401 when unauthenticated", async () => {
    mocks.user = null;
    const app = buildApp();
    const res = await request(app).get("/api/admin/qvd-registry/r-1/history");
    expect(res.status).toBe(401);
  });

  it("404 when registry entry does not exist", async () => {
    mocks.getQvdRegistryEntry.mockResolvedValue(undefined);
    const app = buildApp();
    const res = await request(app).get("/api/admin/qvd-registry/missing/history");
    expect(res.status).toBe(404);
    expect(mocks.listRegistryProbeHistory).not.toHaveBeenCalled();
  });

  it("returns history payload for an existing entry, default limit 30", async () => {
    mocks.getQvdRegistryEntry.mockResolvedValue({ id: "r-1", filenamePattern: "Sales_*.qvd" });
    mocks.listRegistryProbeHistory.mockResolvedValue([
      {
        id: "h-1",
        registryId: "r-1",
        status: "ok",
        message: "up",
        durationMs: 12,
        checkedAt: new Date("2026-05-08T12:00:00.000Z"),
      },
    ]);
    const app = buildApp();
    const res = await request(app).get("/api/admin/qvd-registry/r-1/history");
    expect(res.status).toBe(200);
    expect(res.body.history).toHaveLength(1);
    expect(res.body.history[0]).toMatchObject({ id: "h-1", status: "ok" });
    expect(mocks.listRegistryProbeHistory).toHaveBeenCalledWith("r-1", 30);
  });

  it("honors ?limit=N query param", async () => {
    mocks.getQvdRegistryEntry.mockResolvedValue({ id: "r-1" });
    mocks.listRegistryProbeHistory.mockResolvedValue([]);
    const app = buildApp();
    const res = await request(app).get("/api/admin/qvd-registry/r-1/history?limit=5");
    expect(res.status).toBe(200);
    expect(mocks.listRegistryProbeHistory).toHaveBeenCalledWith("r-1", 5);
  });

  it("falls back to 30 when limit is non-numeric", async () => {
    mocks.getQvdRegistryEntry.mockResolvedValue({ id: "r-1" });
    mocks.listRegistryProbeHistory.mockResolvedValue([]);
    const app = buildApp();
    const res = await request(app).get("/api/admin/qvd-registry/r-1/history?limit=foo");
    expect(res.status).toBe(200);
    expect(mocks.listRegistryProbeHistory).toHaveBeenCalledWith("r-1", 30);
  });
});
