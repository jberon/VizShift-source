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

vi.mock("../services/measureNamingSettings", () => ({
  loadMeasureNamingMeta: vi.fn().mockResolvedValue({
    configured: false,
    version: "custom-v1",
    config: { pattern: "{TableName}.{MeasureName}", folderRules: [], sanitize: true },
  }),
  saveMeasureNamingConfig: vi.fn().mockResolvedValue(undefined),
  clearMeasureNamingConfig: vi.fn().mockResolvedValue(undefined),
}));

import { storage } from "../storage";
import { appendAuditLog } from "../audit/chain";
import {
  saveMeasureNamingConfig,
  clearMeasureNamingConfig,
} from "../services/measureNamingSettings";
import { registerMeasureNamingRoutes } from "./measureNaming";

function buildApp() {
  const app = express();
  app.use(express.json());
  registerMeasureNamingRoutes(app);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("measureNaming routes — admin endpoints", () => {
  const app = buildApp();

  it("GET /api/admin/measure-naming requires admin role (403 for analyst)", async () => {
    const r = await request(app)
      .get("/api/admin/measure-naming")
      .set("x-test-role", "analyst");
    expect(r.status).toBe(403);
  });

  it("GET /api/admin/measure-naming returns metadata for admin", async () => {
    const r = await request(app)
      .get("/api/admin/measure-naming")
      .set("x-test-role", "admin");
    expect(r.status).toBe(200);
    expect(r.body.configured).toBe(false);
    expect(r.body.config.pattern).toContain("{MeasureName}");
  });

  it("PUT rejects invalid config with 400 + does not save", async () => {
    const r = await request(app)
      .put("/api/admin/measure-naming")
      .set("x-test-role", "admin")
      .send({ pattern: "ConstantOnly" }); // missing {TableName}/{MeasureName}
    expect(r.status).toBe(400);
    expect(saveMeasureNamingConfig).not.toHaveBeenCalled();
    expect(appendAuditLog).not.toHaveBeenCalled();
  });

  it("PUT saves valid config + writes measure_naming_updated audit", async () => {
    const r = await request(app)
      .put("/api/admin/measure-naming")
      .set("x-test-role", "admin")
      .send({
        pattern: "{TableName}.{MeasureName}",
        folderRules: [{ when: { prefix: "KPI" }, folder: "01 — KPIs" }],
      });
    expect(r.status).toBe(200);
    expect(saveMeasureNamingConfig).toHaveBeenCalledTimes(1);
    expect(appendAuditLog).toHaveBeenCalledTimes(1);
    const auditArg = (appendAuditLog as any).mock.calls[0][0];
    expect(auditArg.action).toBe("measure_naming_updated");
  });

  it("DELETE clears config + writes measure_naming_cleared audit", async () => {
    const r = await request(app)
      .delete("/api/admin/measure-naming")
      .set("x-test-role", "admin");
    expect(r.status).toBe(200);
    expect(clearMeasureNamingConfig).toHaveBeenCalledTimes(1);
    const auditArg = (appendAuditLog as any).mock.calls[0][0];
    expect(auditArg.action).toBe("measure_naming_cleared");
  });
});

describe("measureNaming routes — per-job overrides", () => {
  const app = buildApp();

  it("returns 404 when job missing", async () => {
    (storage.getConversionJob as any).mockResolvedValue(undefined);
    const r = await request(app)
      .put("/api/jobs/missing/measure-overrides")
      .set("x-test-role", "analyst")
      .send({ overrides: {} });
    expect(r.status).toBe(404);
  });

  it("rejects non-object overrides body with 400", async () => {
    (storage.getConversionJob as any).mockResolvedValue({ id: "j1", conversionReport: {} });
    const r = await request(app)
      .put("/api/jobs/j1/measure-overrides")
      .set("x-test-role", "analyst")
      .send({ overrides: "nope" });
    expect(r.status).toBe(400);
  });

  it("requires analyst role (viewer = 403)", async () => {
    const r = await request(app)
      .put("/api/jobs/j1/measure-overrides")
      .set("x-test-role", "viewer")
      .send({ overrides: {} });
    expect(r.status).toBe(403);
  });

  it("sanitizes + caps to 500 entries + persists cleaned overrides", async () => {
    (storage.getConversionJob as any).mockResolvedValue({
      id: "j1",
      conversionReport: { measureNaming: { convention: { configured: false, version: "v" }, applied: [] } },
    });
    const overrides: Record<string, any> = {};
    for (let i = 0; i < 600; i++) overrides[`m${i}`] = { name: `n${i}` };
    overrides["bad"] = "not-an-object"; // dropped silently
    overrides["x".repeat(250)] = { name: "long-key-dropped" }; // dropped (key > 200)

    const r = await request(app)
      .put("/api/jobs/j1/measure-overrides")
      .set("x-test-role", "analyst")
      .send({ overrides });

    expect(r.status).toBe(200);
    expect(r.body.count).toBeLessThanOrEqual(500);
    expect(storage.updateConversionJob).toHaveBeenCalled();
    const [, patch] = (storage.updateConversionJob as any).mock.calls[0];
    expect(Object.keys(patch.conversionReport.measureOverrides).length).toBeLessThanOrEqual(500);
    expect(patch.conversionReport.measureOverrides["bad"]).toBeUndefined();
  });

  it("recomputes measureNaming.applied so the UI sees overrides immediately", async () => {
    (storage.getConversionJob as any).mockResolvedValue({
      id: "j1",
      conversionReport: {
        measureNaming: {
          convention: { configured: false, version: "v" },
          applied: [
            {
              originalName: "Revenue",
              sourceTable: "Sales",
              name: "Sales.Revenue",
              source: "convention",
            },
          ],
        },
      },
    });
    const r = await request(app)
      .put("/api/jobs/j1/measure-overrides")
      .set("x-test-role", "analyst")
      .send({ overrides: { Revenue: { name: "Total_Revenue" } } });
    expect(r.status).toBe(200);
    const [, patch] = (storage.updateConversionJob as any).mock.calls[0];
    const applied = patch.conversionReport.measureNaming.applied;
    expect(applied[0].name).toBe("Total_Revenue");
    expect(applied[0].source).toBe("override");
    expect(applied[0].sourceTable).toBe("Sales");
  });

  it("non-overridden rows keep their {TableName}-qualified names after override save", async () => {
    (storage.getConversionJob as any).mockResolvedValue({
      id: "j1",
      conversionReport: {
        measureNaming: {
          convention: { configured: true, version: "v" },
          applied: [
            { originalName: "Revenue", sourceTable: "Sales", name: "Sales.Revenue", source: "convention" },
            { originalName: "Cost", sourceTable: "Sales", name: "Sales.Cost", source: "convention" },
          ],
        },
      },
    });
    const r = await request(app)
      .put("/api/jobs/j1/measure-overrides")
      .set("x-test-role", "analyst")
      .send({ overrides: { Revenue: { name: "Total_Revenue" } } });
    expect(r.status).toBe(200);
    const [, patch] = (storage.updateConversionJob as any).mock.calls[0];
    const applied = patch.conversionReport.measureNaming.applied;
    const cost = applied.find((a: any) => a.originalName === "Cost");
    expect(cost.name).toBe("Sales.Cost"); // NOT "Unknown.Cost"
    expect(cost.sourceTable).toBe("Sales");
  });
});
