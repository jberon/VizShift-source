import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

vi.mock("../storage", () => ({
  storage: {
    createAuditLog: vi.fn(),
  },
}));

vi.mock("../middleware/auth", () => ({
  requireRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  isAuthBypassed: vi.fn(() => false),
}));
vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));

const ssoState = vi.hoisted(() => ({ oidc: false, saml: false }));
vi.mock("../auth/oidc", () => ({ isOidcReady: () => ssoState.oidc }));
vi.mock("../auth/saml", () => ({ isSamlReady: () => ssoState.saml }));

const svc = vi.hoisted(() => ({
  loadAuthSettingsMeta: vi.fn(),
  saveAuthSettings: vi.fn(),
  isLocalLoginEnabled: vi.fn(),
  localAuthEnvOverride: vi.fn(),
}));
vi.mock("../services/authSettings", () => svc);

import { storage } from "../storage";
import { isAuthBypassed } from "../middleware/auth";
import { registerAuthSettingsRoutes } from "./authSettings";

function makeRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response & { status: ReturnType<typeof vi.fn>; json: ReturnType<typeof vi.fn> };
}

function collect() {
  const routes: Record<string, Function> = {};
  const app: any = {};
  for (const m of ["get", "post", "put", "patch", "delete"]) {
    app[m] = vi.fn((...args: any[]) => {
      routes[`${m.toUpperCase()} ${args[0]}`] = args[args.length - 1];
    });
  }
  registerAuthSettingsRoutes(app);
  return routes;
}

function makePutReq(body: unknown, session: Record<string, unknown> = {}): Request {
  return {
    body,
    session,
    user: { id: "11111111-2222-3333-4444-555555555555", username: "admin" },
    ip: "127.0.0.1",
    headers: { "user-agent": "vitest" },
    get: (h: string) => (h.toLowerCase() === "user-agent" ? "vitest" : undefined),
  } as unknown as Request;
}

describe("authSettings routes", () => {
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    ssoState.oidc = false;
    ssoState.saml = false;
    vi.mocked(isAuthBypassed).mockReturnValue(false);
    svc.localAuthEnvOverride.mockReturnValue(null);
    svc.isLocalLoginEnabled.mockResolvedValue(true);
    svc.loadAuthSettingsMeta.mockResolvedValue({
      settings: { localLoginDisabled: false },
      updatedAt: null,
      updatedBy: null,
    });
    svc.saveAuthSettings.mockResolvedValue(undefined);
    vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);
    handlers = collect();
  });

  it("GET returns the status snapshot", async () => {
    const res = makeRes();
    await handlers["GET /api/admin/auth-settings"]({} as Request, res);
    expect(res.json).toHaveBeenCalledWith({
      localLoginDisabled: false,
      effectiveLocalLoginEnabled: true,
      envOverride: null,
      ssoReady: { oidc: false, saml: false },
      updatedAt: null,
      updatedBy: null,
    });
  });

  it("PUT rejects a malformed body with 400", async () => {
    const res = makeRes();
    await handlers["PUT /api/admin/auth-settings"](
      makePutReq({ localLoginDisabled: "yes" }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(svc.saveAuthSettings).not.toHaveBeenCalled();
  });

  it("PUT disable refuses with ENV_OVERRIDE_ACTIVE when the env override is set", async () => {
    svc.localAuthEnvOverride.mockReturnValue("enabled");
    ssoState.oidc = true;
    const res = makeRes();
    await handlers["PUT /api/admin/auth-settings"](
      makePutReq({ localLoginDisabled: true }, { loginMethod: "oidc" }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "ENV_OVERRIDE_ACTIVE" }),
    );
    expect(svc.saveAuthSettings).not.toHaveBeenCalled();
  });

  it("PUT disable refuses with NO_SSO_READY when neither IdP is configured", async () => {
    const res = makeRes();
    await handlers["PUT /api/admin/auth-settings"](
      makePutReq({ localLoginDisabled: true }, { loginMethod: "oidc" }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "NO_SSO_READY" }),
    );
  });

  it("PUT disable refuses with SSO_SIGN_IN_REQUIRED for a password-signed-in admin", async () => {
    ssoState.oidc = true;
    const res = makeRes();
    await handlers["PUT /api/admin/auth-settings"](
      makePutReq({ localLoginDisabled: true }, { loginMethod: "local" }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "SSO_SIGN_IN_REQUIRED" }),
    );
  });

  it("PUT disable succeeds for an SSO-signed-in admin and writes the audit row", async () => {
    ssoState.saml = true;
    const res = makeRes();
    await handlers["PUT /api/admin/auth-settings"](
      makePutReq({ localLoginDisabled: true }, { loginMethod: "saml" }),
      res,
    );
    expect(svc.saveAuthSettings).toHaveBeenCalledWith(
      { localLoginDisabled: true },
      "11111111-2222-3333-4444-555555555555",
    );
    expect(storage.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "auth_settings_changed",
        details: expect.objectContaining({ setting: "localLoginDisabled", value: true }),
      }),
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
  });

  it("PUT disable skips the SSO-sign-in proof when auth is bypassed (dev/demo)", async () => {
    vi.mocked(isAuthBypassed).mockReturnValue(true);
    ssoState.oidc = true;
    const res = makeRes();
    await handlers["PUT /api/admin/auth-settings"](
      makePutReq({ localLoginDisabled: true }, {}),
      res,
    );
    expect(svc.saveAuthSettings).toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
  });

  it("PUT enable is always allowed (recovery direction) and audited", async () => {
    const res = makeRes();
    await handlers["PUT /api/admin/auth-settings"](
      makePutReq({ localLoginDisabled: false }, { loginMethod: "local" }),
      res,
    );
    expect(svc.saveAuthSettings).toHaveBeenCalledWith(
      { localLoginDisabled: false },
      "11111111-2222-3333-4444-555555555555",
    );
    expect(storage.createAuditLog).toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
  });

  it("PUT fails (rejects) when the audit write fails — fail-closed", async () => {
    vi.mocked(storage.createAuditLog).mockRejectedValue(new Error("chain down"));
    const res = makeRes();
    await expect(
      handlers["PUT /api/admin/auth-settings"](
        makePutReq({ localLoginDisabled: false }, {}),
        res,
      ),
    ).rejects.toThrow("chain down");
    expect(res.json).not.toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
  });
});
