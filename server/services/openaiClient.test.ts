import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// Hoisted: must come BEFORE any import of `./openaiClient` so the
// mocked storage is what `loadStoredCredentials` sees on first import.
const { mockGetAppSetting } = vi.hoisted(() => ({
  mockGetAppSetting: vi.fn(),
}));
vi.mock("../storage", () => ({
  storage: { getAppSetting: mockGetAppSetting },
}));

import {
  getOpenAiCredentials,
  isAiConfigured,
  getOpenAi,
  getAiStatus,
  setStoredCredentialsForTest,
  resetStoredCredentialsForTest,
  loadStoredCredentials,
  refreshStoredCredentials,
} from "./openaiClient";
import { encryptSecret } from "./secretCrypto";

describe("openaiClient — credential resolution", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_BASE_URL;
    delete process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
    delete process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
    process.env.NODE_ENV = "development";
    process.env.SESSION_SECRET = "a".repeat(32);
    resetStoredCredentialsForTest();
  });

  afterEach(() => {
    process.env = { ...origEnv };
    resetStoredCredentialsForTest();
  });

  it("prefers admin-UI stored key over env and Replit fallback", () => {
    setStoredCredentialsForTest("sk-admin-ui");
    process.env.OPENAI_API_KEY = "sk-env";
    process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "sk-replit";
    const c = getOpenAiCredentials();
    expect(c?.apiKey).toBe("sk-admin-ui");
    expect(c?.source).toBe("admin-ui");
  });

  it("admin-UI baseURL flows through", () => {
    setStoredCredentialsForTest("sk-admin", "https://customer-azure.example/v1");
    expect(getOpenAiCredentials()?.baseURL).toBe(
      "https://customer-azure.example/v1",
    );
  });

  it("prefers customer OPENAI_API_KEY over Replit fallback when no admin-UI key", () => {
    process.env.OPENAI_API_KEY = "sk-customer";
    process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "sk-replit";
    const c = getOpenAiCredentials();
    expect(c?.apiKey).toBe("sk-customer");
    expect(c?.source).toBe("env");
  });

  it("falls back to Replit AI Integrations vars in non-production", () => {
    process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "sk-replit";
    const c = getOpenAiCredentials();
    expect(c?.apiKey).toBe("sk-replit");
    expect(c?.source).toBe("replit-fallback");
  });

  it("REFUSES the Replit fallback in production — on-prem must use OPENAI_API_KEY", () => {
    process.env.NODE_ENV = "production";
    process.env.AI_INTEGRATIONS_OPENAI_API_KEY = "sk-replit";
    expect(getOpenAiCredentials()).toBeNull();
    expect(isAiConfigured()).toBe(false);
  });

  it("accepts customer key in production", () => {
    process.env.NODE_ENV = "production";
    process.env.OPENAI_API_KEY = "sk-example";
    const c = getOpenAiCredentials();
    expect(c?.apiKey).toBe("sk-example");
    expect(c?.source).toBe("env");
  });

  it("accepts admin-UI key in production", () => {
    process.env.NODE_ENV = "production";
    setStoredCredentialsForTest("sk-stored-prod");
    expect(getOpenAiCredentials()?.source).toBe("admin-ui");
  });

  it("propagates OPENAI_BASE_URL when provided via env", () => {
    process.env.OPENAI_API_KEY = "sk-customer";
    process.env.OPENAI_BASE_URL = "https://azure-openai.example/openai/v1";
    expect(getOpenAiCredentials()?.baseURL).toBe(
      "https://azure-openai.example/openai/v1",
    );
  });

  it("isAiConfigured matches getOpenAiCredentials availability", () => {
    expect(isAiConfigured()).toBe(false);
    process.env.OPENAI_API_KEY = "sk-x";
    expect(isAiConfigured()).toBe(true);
  });

  it("getOpenAi throws a clear error when nothing is configured", () => {
    expect(() => getOpenAi()).toThrow(/AI is not configured/);
  });

  it("trims whitespace-only keys to unconfigured", () => {
    process.env.OPENAI_API_KEY = "   ";
    expect(isAiConfigured()).toBe(false);
  });

  it("getAiStatus reports admin override", () => {
    setStoredCredentialsForTest("sk-admin");
    const s = getAiStatus();
    expect(s).toMatchObject({ configured: true, source: "admin-ui", hasAdminOverride: true });
  });

  it("getAiStatus reports env source without admin override", () => {
    process.env.OPENAI_API_KEY = "sk-env";
    const s = getAiStatus();
    expect(s).toMatchObject({ configured: true, source: "env", hasAdminOverride: false });
  });
});

/**
 * The DB-backed cache is exercised through `loadStoredCredentials`,
 * which dynamically imports `../storage`. The mock is hoisted to the
 * top of the file so it's installed before `./openaiClient` loads.
 */

describe("openaiClient — DB-backed credential cache", () => {
  const origEnv = { ...process.env };
  beforeEach(() => {
    process.env.SESSION_SECRET = "a".repeat(32);
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_BASE_URL;
    delete process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
    process.env.NODE_ENV = "development";
    resetStoredCredentialsForTest();
    mockGetAppSetting.mockReset();
  });
  afterEach(() => {
    process.env = { ...origEnv };
    resetStoredCredentialsForTest();
  });

  it("loadStoredCredentials populates cache from storage and decrypts both keys", async () => {
    const encKey = encryptSecret("sk-from-db");
    const encUrl = encryptSecret("https://example.test/v1");
    mockGetAppSetting.mockImplementation(async (k: string) => {
      if (k === "openai.apiKey") return { key: k, value: encKey, updatedAt: new Date(), updatedBy: null };
      if (k === "openai.baseUrl") return { key: k, value: encUrl, updatedAt: new Date(), updatedBy: null };
      return undefined;
    });
    await loadStoredCredentials();
    const c = getOpenAiCredentials();
    expect(c?.apiKey).toBe("sk-from-db");
    expect(c?.baseURL).toBe("https://example.test/v1");
    expect(c?.source).toBe("admin-ui");
  });

  it("refreshStoredCredentials picks up updates", async () => {
    let value = encryptSecret("sk-v1");
    mockGetAppSetting.mockImplementation(async (k: string) =>
      k === "openai.apiKey" ? { key: k, value, updatedAt: new Date(), updatedBy: null } : undefined,
    );
    await loadStoredCredentials();
    expect(getOpenAiCredentials()?.apiKey).toBe("sk-v1");
    value = encryptSecret("sk-v2");
    await refreshStoredCredentials();
    expect(getOpenAiCredentials()?.apiKey).toBe("sk-v2");
  });

  it("treats undecryptable stored value as absent (no crash)", async () => {
    mockGetAppSetting.mockImplementation(async (k: string) => ({
      key: k,
      value: "not-valid-base64-ciphertext",
      updatedAt: new Date(),
      updatedBy: null,
    }));
    await loadStoredCredentials();
    expect(getOpenAiCredentials()).toBeNull();
  });

  it("survives DB errors at boot (cache stays empty, env still works)", async () => {
    mockGetAppSetting.mockRejectedValue(new Error("db down"));
    process.env.OPENAI_API_KEY = "sk-env-fallback";
    await loadStoredCredentials();
    expect(getOpenAiCredentials()?.apiKey).toBe("sk-env-fallback");
    expect(getOpenAiCredentials()?.source).toBe("env");
  });
});
