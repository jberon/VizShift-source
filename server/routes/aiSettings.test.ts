import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

vi.mock("../storage", () => ({
  storage: {
    getAppSetting: vi.fn(),
    setAppSetting: vi.fn(),
    deleteAppSetting: vi.fn(),
    createAuditLog: vi.fn(),
  },
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));
vi.mock("../middleware/validate", () => ({
  validate: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

const { mockModelsList, mockChatCreate } = vi.hoisted(() => ({
  mockModelsList: vi.fn(),
  mockChatCreate: vi.fn(),
}));
vi.mock("openai", () => {
  class MockOpenAI {
    models = { list: mockModelsList };
    chat = { completions: { create: mockChatCreate } };
    constructor(_: any) {}
  }
  class MockAzureOpenAI extends MockOpenAI {}
  return { default: MockOpenAI, OpenAI: MockOpenAI, AzureOpenAI: MockAzureOpenAI };
});
vi.mock("../services/phiPolicyStore", () => ({
  loadPolicy: async () => ({ mode: "block" }),
}));
vi.mock("../services/phiClassifier", () => ({
  classifyAndGate: () => ({ action: "pass", matches: [], reason: "no_phi" }),
  PhiBlockedError: class extends Error {},
}));

import { storage } from "../storage";
import { registerAiSettingsRoutes } from "./aiSettings";
import {
  setStoredCredentialsForTest,
  resetStoredCredentialsForTest,
} from "../services/openaiClient";
import { encryptSecret } from "../services/secretCrypto";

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
  registerAiSettingsRoutes(app);
  return routes;
}

describe("aiSettings routes", () => {
  const origEnv = { ...process.env };
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SESSION_SECRET = "a".repeat(32);
    process.env.NODE_ENV = "development";
    delete process.env.OPENAI_API_KEY;
    delete process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
    resetStoredCredentialsForTest();
    handlers = collect();
  });

  afterEach(() => {
    process.env = { ...origEnv };
    resetStoredCredentialsForTest();
  });

  it("GET /api/admin/ai-credentials returns 'not configured' status", async () => {
    (storage.getAppSetting as any).mockResolvedValue(undefined);
    const res = makeRes();
    await handlers["GET /api/admin/ai-credentials"](
      { user: { id: "u1" } } as any,
      res,
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        configured: false,
        source: null,
        hasAdminOverride: false,
        keyPreview: null,
        envKeyPresent: false,
      }),
    );
  });

  it("GET masks the stored key and reflects env presence", async () => {
    process.env.OPENAI_API_KEY = "sk-from-env-1234";
    (storage.getAppSetting as any).mockImplementation(async (k: string) => {
      if (k === "openai.apiKey") {
        return {
          key: k,
          value: encryptSecret("sk-stored-FFFF1234"),
          updatedAt: new Date("2026-01-01T00:00:00Z"),
          updatedBy: "admin1",
        };
      }
      return undefined;
    });
    setStoredCredentialsForTest("sk-stored-FFFF1234");
    const res = makeRes();
    await handlers["GET /api/admin/ai-credentials"](
      { user: { id: "u1" } } as any,
      res,
    );
    const payload = (res.json as any).mock.calls[0][0];
    expect(payload.configured).toBe(true);
    expect(payload.source).toBe("admin-ui");
    expect(payload.hasAdminOverride).toBe(true);
    expect(payload.keyPreview).toMatch(/1234$/);
    expect(payload.keyPreview).not.toContain("sk-stored");
    expect(payload.envKeyPresent).toBe(true);
    expect(payload.updatedBy).toBe("admin1");
  });

  it("PUT encrypts, stores, refreshes cache, and audits", async () => {
    (storage.getAppSetting as any).mockResolvedValue(undefined);
    const res = makeRes();
    await handlers["PUT /api/admin/ai-credentials"](
      {
        user: { id: "admin-7" },
        ip: "10.0.0.1",
        get: () => "vitest",
        body: { provider: "openai", apiKey: "sk-this-is-long-enough-12345", baseUrl: "https://x.example/v1" },
      } as any,
      res,
    );
    // First call writes the provider choice; subsequent calls write the
    // OpenAI fields. We assert by key rather than by index so the schema
    // can grow without churning the test.
    const calls = (storage.setAppSetting as any).mock.calls as any[][];
    const byKey = Object.fromEntries(calls.map((c) => [c[0], c]));
    expect(byKey["ai.provider"]?.[1]).toBe("openai");
    expect(byKey["openai.apiKey"]?.[1]).not.toContain("sk-this-is-long");
    expect(byKey["openai.apiKey"]?.[2]).toBe("admin-7");
    expect(byKey["openai.baseUrl"]?.[0]).toBe("openai.baseUrl");
    expect(storage.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai_credentials_updated",
        userId: "admin-7",
        ipAddress: "10.0.0.1",
      }),
    );
  });

  it("PUT without baseUrl deletes any prior baseUrl setting", async () => {
    (storage.getAppSetting as any).mockResolvedValue(undefined);
    const res = makeRes();
    await handlers["PUT /api/admin/ai-credentials"](
      {
        user: { id: "u" },
        ip: "1.1.1.1",
        get: () => "ua",
        body: { provider: "openai", apiKey: "sk-this-is-long-enough-12345" },
      } as any,
      res,
    );
    expect(storage.deleteAppSetting).toHaveBeenCalledWith("openai.baseUrl");
  });

  it("DELETE clears both keys, refreshes cache, and audits", async () => {
    (storage.getAppSetting as any).mockResolvedValue(undefined);
    const res = makeRes();
    await handlers["DELETE /api/admin/ai-credentials"](
      { user: { id: "admin-7" }, ip: "10.0.0.1", get: () => "vitest" } as any,
      res,
    );
    expect(storage.deleteAppSetting).toHaveBeenCalledWith("openai.apiKey");
    expect(storage.deleteAppSetting).toHaveBeenCalledWith("openai.baseUrl");
    expect(storage.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: "ai_credentials_cleared" }),
    );
  });

  it("POST /test returns 503 when nothing is configured", async () => {
    const res = makeRes();
    await handlers["POST /api/admin/ai-credentials/test"](
      { user: { id: "u" } } as any,
      res,
    );
    expect(res.status).toHaveBeenCalledWith(503);
    expect((res.json as any).mock.calls[0][0]).toMatchObject({
      ok: false,
      code: "AI_NOT_CONFIGURED",
    });
  });

  it("POST /test pings models.list when configured and returns sample model id", async () => {
    setStoredCredentialsForTest("sk-active");
    mockModelsList.mockResolvedValue({ data: [{ id: "gpt-5.1" }] });
    const res = makeRes();
    await handlers["POST /api/admin/ai-credentials/test"](
      { user: { id: "u" } } as any,
      res,
    );
    expect(mockModelsList).toHaveBeenCalled();
    expect((res.json as any).mock.calls[0][0]).toMatchObject({
      ok: true,
      sampleModel: "gpt-5.1",
      source: "admin-ui",
    });
  });

  it("POST /test surfaces 401 invalid-key errors", async () => {
    setStoredCredentialsForTest("sk-bad");
    mockModelsList.mockRejectedValue(Object.assign(new Error("invalid api key"), { status: 401 }));
    const res = makeRes();
    await handlers["POST /api/admin/ai-credentials/test"](
      { user: { id: "u" } } as any,
      res,
    );
    expect(res.status).toHaveBeenCalledWith(401);
    expect((res.json as any).mock.calls[0][0]).toMatchObject({
      ok: false,
      code: "INVALID_KEY",
    });
  });

  it("POST /test surfaces upstream errors as 502", async () => {
    setStoredCredentialsForTest("sk-active");
    mockModelsList.mockRejectedValue(new Error("network down"));
    const res = makeRes();
    await handlers["POST /api/admin/ai-credentials/test"](
      { user: { id: "u" } } as any,
      res,
    );
    expect(res.status).toHaveBeenCalledWith(502);
    expect((res.json as any).mock.calls[0][0]).toMatchObject({
      ok: false,
      code: "UPSTREAM_ERROR",
    });
  });
});
