import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));
vi.mock("../audit/chain", () => ({
  appendAuditLog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../services/brandingTheme", async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    loadBrandingThemeMeta: vi.fn(),
    saveBrandingTheme: vi.fn().mockResolvedValue(undefined),
    clearBrandingTheme: vi.fn().mockResolvedValue(undefined),
  };
});

import { appendAuditLog } from "../audit/chain";
import {
  loadBrandingThemeMeta,
  saveBrandingTheme,
  clearBrandingTheme,
} from "../services/brandingTheme";
import { registerBrandingRoutes } from "./branding";

function makeRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response;
}

function collect() {
  const routes: Record<string, Function> = {};
  const app: any = {};
  for (const m of ["get", "post", "put", "patch", "delete"]) {
    app[m] = vi.fn((...args: any[]) => {
      routes[`${m.toUpperCase()} ${args[0]}`] = args[args.length - 1];
    });
  }
  registerBrandingRoutes(app);
  return routes;
}

describe("branding routes", () => {
  let handlers: Record<string, Function>;
  beforeEach(() => {
    vi.clearAllMocks();
    handlers = collect();
  });

  it("GET returns {configured:false} when nothing stored", async () => {
    (loadBrandingThemeMeta as any).mockResolvedValue(null);
    const res = makeRes();
    await handlers["GET /api/admin/branding/theme"]({} as any, res);
    expect(res.json).toHaveBeenCalledWith({ configured: false });
  });

  it("GET surfaces stored meta", async () => {
    (loadBrandingThemeMeta as any).mockResolvedValue({
      configured: true,
      name: "OH",
      size: 200,
      updatedAt: "2026-05-09T00:00:00Z",
      updatedBy: "admin1",
    });
    const res = makeRes();
    await handlers["GET /api/admin/branding/theme"]({} as any, res);
    expect((res.json as any).mock.calls[0][0]).toMatchObject({ name: "OH" });
  });

  it("PUT 400s on invalid JSON", async () => {
    const res = makeRes();
    await handlers["PUT /api/admin/branding/theme"](
      { user: { id: "u" }, ip: "1.1.1.1", get: () => "ua", body: { dataColors: [] } } as any,
      res,
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(saveBrandingTheme).not.toHaveBeenCalled();
    expect(appendAuditLog).not.toHaveBeenCalled();
  });

  it("PUT saves + audits on success", async () => {
    const res = makeRes();
    await handlers["PUT /api/admin/branding/theme"](
      {
        user: { id: "admin-7", username: "admin1" },
        ip: "10.0.0.1",
        get: () => "vitest",
        body: { name: "ExampleHealth", dataColors: ["#003B71"] },
      } as any,
      res,
    );
    expect(saveBrandingTheme).toHaveBeenCalled();
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "branding_theme_updated",
        userId: "admin-7",
        username: "admin1",
        details: expect.objectContaining({ name: "ExampleHealth" }),
      }),
    );
    expect((res.json as any).mock.calls[0][0]).toMatchObject({ ok: true, name: "ExampleHealth" });
  });

  it("DELETE clears + audits", async () => {
    const res = makeRes();
    await handlers["DELETE /api/admin/branding/theme"](
      { user: { id: "u", username: "x" }, ip: "1.1.1.1", get: () => "ua" } as any,
      res,
    );
    expect(clearBrandingTheme).toHaveBeenCalled();
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "branding_theme_cleared" }),
    );
  });
});
