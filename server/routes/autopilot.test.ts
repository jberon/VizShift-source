import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: any, _res: any, next: any) => next(),
  requireMinRole: (role: string) => (req: any, res: any, next: any) => {
    const r = req.headers["x-test-role"] ?? "viewer";
    const order = ["viewer", "analyst", "admin"];
    if (order.indexOf(r as string) >= order.indexOf(role)) {
      req.user = { id: "u1", username: "tester" };
      return next();
    }
    return res.status(403).json({ error: "forbidden" });
  },
}));

vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: any) => (req: any, res: any, next: any) =>
    Promise.resolve(fn(req, res, next)).catch(next),
}));

vi.mock("../audit/chain", () => ({
  appendAuditLog: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../services/autopilotSettings", async () => {
  const { z } = await import("zod");
  return {
    loadAutopilotConfig: vi.fn().mockResolvedValue({
      configured: false,
      config: { enabled: false, target: "submitted" },
      updatedAt: null,
      updatedBy: null,
    }),
    saveAutopilotConfig: vi.fn().mockResolvedValue(undefined),
    autopilotConfigSchema: z.object({
      enabled: z.boolean(),
      target: z.enum(["submitted", "reviewed"]),
    }),
  };
});

import { appendAuditLog } from "../audit/chain";
import { loadAutopilotConfig, saveAutopilotConfig } from "../services/autopilotSettings";
import { registerAutopilotRoutes } from "./autopilot";

function buildApp() {
  const app = express();
  app.use(express.json());
  registerAutopilotRoutes(app);
  return app;
}

beforeEach(() => vi.clearAllMocks());

describe("GET /api/autopilot/status", () => {
  it("returns the non-sensitive status to any authenticated user", async () => {
    const r = await request(buildApp()).get("/api/autopilot/status");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: false, target: "submitted" });
  });
});

describe("admin config routes", () => {
  it("GET requires admin — analyst is forbidden", async () => {
    const r = await request(buildApp())
      .get("/api/admin/autopilot")
      .set("x-test-role", "analyst");
    expect(r.status).toBe(403);
  });

  it("PUT requires admin — analyst is forbidden and nothing is saved", async () => {
    const r = await request(buildApp())
      .put("/api/admin/autopilot")
      .set("x-test-role", "analyst")
      .send({ enabled: true, target: "reviewed" });
    expect(r.status).toBe(403);
    expect(saveAutopilotConfig).not.toHaveBeenCalled();
  });

  it("PUT as admin saves + audits", async () => {
    const r = await request(buildApp())
      .put("/api/admin/autopilot")
      .set("x-test-role", "admin")
      .send({ enabled: true, target: "reviewed" });
    expect(r.status).toBe(200);
    expect(saveAutopilotConfig).toHaveBeenCalledWith(
      { enabled: true, target: "reviewed" },
      "u1",
    );
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "autopilot_config_changed",
        details: { enabled: true, target: "reviewed" },
      }),
    );
  });

  it("PUT rejects `approved` as a target with 400 and does not save", async () => {
    const r = await request(buildApp())
      .put("/api/admin/autopilot")
      .set("x-test-role", "admin")
      .send({ enabled: true, target: "approved" });
    expect(r.status).toBe(400);
    expect(saveAutopilotConfig).not.toHaveBeenCalled();
    expect(appendAuditLog).not.toHaveBeenCalled();
  });

  it("GET as admin returns the full stored config", async () => {
    (loadAutopilotConfig as any).mockResolvedValueOnce({
      configured: true,
      config: { enabled: true, target: "reviewed" },
      updatedAt: "2026-07-01T00:00:00.000Z",
      updatedBy: "u1",
    });
    const r = await request(buildApp())
      .get("/api/admin/autopilot")
      .set("x-test-role", "admin");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ configured: true, config: { enabled: true, target: "reviewed" } });
  });
});
