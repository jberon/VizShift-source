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
vi.mock("../services/adDomainSettings", async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    loadAdDomainMeta: vi.fn(),
    saveAdDomainConfig: vi.fn().mockResolvedValue(undefined),
    clearAdDomainConfig: vi.fn().mockResolvedValue(undefined),
  };
});

import { appendAuditLog } from "../audit/chain";
import {
  loadAdDomainMeta,
  saveAdDomainConfig,
  clearAdDomainConfig,
} from "../services/adDomainSettings";
import { registerAdDomainRoutes } from "./adDomain";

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
  registerAdDomainRoutes(app);
  return routes;
}

describe("adDomain routes", () => {
  let handlers: Record<string, Function>;
  beforeEach(() => {
    vi.clearAllMocks();
    handlers = collect();
  });

  it("GET surfaces stored meta", async () => {
    (loadAdDomainMeta as any).mockResolvedValue({
      configured: true,
      version: 2,
      config: {
        defaultDomain: "CORP",
        aliasMap: { LEGACY: "CORP" },
        upnSuffix: "corp.example",
      },
      updatedAt: "2026-05-09T00:00:00Z",
      updatedBy: "admin1",
    });
    const res = makeRes();
    await handlers["GET /api/admin/ad-domain"]({} as any, res);
    expect((res.json as any).mock.calls[0][0]).toMatchObject({
      configured: true,
      config: { defaultDomain: "CORP" },
    });
  });

  it("PUT 400s on invalid NetBIOS prefix", async () => {
    const res = makeRes();
    await handlers["PUT /api/admin/ad-domain"](
      {
        user: { id: "u", username: "x" },
        ip: "1.1.1.1",
        get: () => "ua",
        body: { defaultDomain: "ThisIsWayTooLongForNetBIOS", aliasMap: {}, upnSuffix: null },
      } as any,
      res,
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(saveAdDomainConfig).not.toHaveBeenCalled();
    expect(appendAuditLog).not.toHaveBeenCalled();
  });

  it("PUT saves + audits on a valid config", async () => {
    (loadAdDomainMeta as any).mockResolvedValue({ configured: true, version: 1 });
    const res = makeRes();
    await handlers["PUT /api/admin/ad-domain"](
      {
        user: { id: "admin-7", username: "admin1" },
        ip: "10.0.0.1",
        get: () => "vitest",
        body: {
          defaultDomain: "CORP",
          aliasMap: { LEGACY: "CORP" },
          upnSuffix: "corp.example",
        },
      } as any,
      res,
    );
    expect(saveAdDomainConfig).toHaveBeenCalled();
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ad_domain_updated",
        userId: "admin-7",
        username: "admin1",
        details: expect.objectContaining({
          defaultDomain: "CORP",
          aliasCount: 1,
          hasUpnSuffix: true,
        }),
      }),
    );
    expect((res.json as any).mock.calls[0][0]).toMatchObject({ ok: true });
  });

  it("DELETE clears + audits", async () => {
    (loadAdDomainMeta as any).mockResolvedValue({ configured: false });
    const res = makeRes();
    await handlers["DELETE /api/admin/ad-domain"](
      { user: { id: "u", username: "x" }, ip: "1.1.1.1", get: () => "ua" } as any,
      res,
    );
    expect(clearAdDomainConfig).toHaveBeenCalled();
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ad_domain_cleared" }),
    );
  });
});
