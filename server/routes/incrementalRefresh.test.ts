import { describe, it, expect, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: any, _res: any, next: any) => next(),
  requireMinRole: (role: string) => (req: any, res: any, next: any) => {
    const r = req.headers["x-test-role"] ?? "viewer";
    const order = ["viewer", "analyst", "admin"];
    if (order.indexOf(r) >= order.indexOf(role)) {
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

vi.mock("../storage", () => ({
  storage: {
    getConversionJob: vi.fn(),
    updateConversionJob: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("../services/incrementalRefreshSettings", async () => {
  const { z } = await import("zod");
  return {
    loadIncrementalRefreshDefaults: vi.fn().mockResolvedValue({
      configured: false,
      policy: { historyYears: 5, incrementalDays: 30 },
      updatedAt: null,
      updatedBy: null,
    }),
    saveIncrementalRefreshDefaults: vi.fn().mockResolvedValue(undefined),
    clearIncrementalRefreshDefaults: vi.fn().mockResolvedValue(undefined),
    incrementalRefreshDefaultsSchema: z.object({
      historyYears: z.number().int().min(1).max(50),
      incrementalDays: z.number().int().min(1).max(3650),
    }),
  };
});

import { storage } from "../storage";
import { appendAuditLog } from "../audit/chain";
import {
  saveIncrementalRefreshDefaults,
  clearIncrementalRefreshDefaults,
} from "../services/incrementalRefreshSettings";
import { registerIncrementalRefreshRoutes } from "./incrementalRefresh";

function buildApp() {
  const app = express();
  app.use(express.json());
  registerIncrementalRefreshRoutes(app);
  return app;
}

beforeEach(() => vi.clearAllMocks());

describe("Task #132 — admin defaults routes", () => {
  it("requires admin on GET", async () => {
    const r = await request(buildApp())
      .get("/api/admin/incremental-refresh-defaults")
      .set("x-test-role", "analyst");
    expect(r.status).toBe(403);
  });

  it("PUT saves + audits", async () => {
    const r = await request(buildApp())
      .put("/api/admin/incremental-refresh-defaults")
      .set("x-test-role", "admin")
      .send({ historyYears: 7, incrementalDays: 14 });
    expect(r.status).toBe(200);
    expect(saveIncrementalRefreshDefaults).toHaveBeenCalledWith(
      { historyYears: 7, incrementalDays: 14 },
      "u1",
    );
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "incremental_refresh_defaults_updated" }),
    );
  });

  it("PUT rejects garbage body with 400", async () => {
    const r = await request(buildApp())
      .put("/api/admin/incremental-refresh-defaults")
      .set("x-test-role", "admin")
      .send({ historyYears: 0, incrementalDays: 14 });
    expect(r.status).toBe(400);
    expect(saveIncrementalRefreshDefaults).not.toHaveBeenCalled();
  });

  it("DELETE clears + audits", async () => {
    const r = await request(buildApp())
      .delete("/api/admin/incremental-refresh-defaults")
      .set("x-test-role", "admin");
    expect(r.status).toBe(200);
    expect(clearIncrementalRefreshDefaults).toHaveBeenCalled();
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "incremental_refresh_defaults_cleared" }),
    );
  });
});

describe("Task #132 — per-job decisions route", () => {
  it("404 when job missing", async () => {
    (storage.getConversionJob as any).mockResolvedValue(null);
    const r = await request(buildApp())
      .put("/api/jobs/job-x/incremental-refresh-decisions")
      .set("x-test-role", "analyst")
      .send({ decisions: {} });
    expect(r.status).toBe(404);
  });

  it("requires analyst+", async () => {
    (storage.getConversionJob as any).mockResolvedValue({ id: "j1", conversionReport: {} });
    const r = await request(buildApp())
      .put("/api/jobs/j1/incremental-refresh-decisions")
      .set("x-test-role", "viewer")
      .send({ decisions: {} });
    expect(r.status).toBe(403);
  });

  it("merges decisions onto conversionReport", async () => {
    (storage.getConversionJob as any).mockResolvedValue({
      id: "j1",
      conversionReport: {
        qvdMetadata: { tableName: "Sales" },
        modelExtensions: {
          incrementalRefresh: [{ tableName: "Sales", dateColumn: "OrderDate" }],
        },
      },
    });
    const r = await request(buildApp())
      .put("/api/jobs/j1/incremental-refresh-decisions")
      .set("x-test-role", "analyst")
      .send({
        decisions: {
          Sales: { confirmed: true, dateColumn: "OrderDate", historyYears: 5, incrementalDays: 30 },
        },
      });
    expect(r.status).toBe(200);
    expect(storage.updateConversionJob).toHaveBeenCalledWith(
      "j1",
      expect.objectContaining({
        conversionReport: expect.objectContaining({
          qvdMetadata: { tableName: "Sales" },
          incrementalRefreshDecisions: expect.objectContaining({ Sales: expect.any(Object) }),
        }),
      }),
    );
  });

  it("rejects invalid decisions body with 400", async () => {
    (storage.getConversionJob as any).mockResolvedValue({ id: "j1", conversionReport: {} });
    const r = await request(buildApp())
      .put("/api/jobs/j1/incremental-refresh-decisions")
      .set("x-test-role", "analyst")
      .send({
        decisions: {
          Sales: { confirmed: true, dateColumn: "", historyYears: 5, incrementalDays: 30 },
        },
      });
    expect(r.status).toBe(400);
    expect(storage.updateConversionJob).not.toHaveBeenCalled();
  });
});
