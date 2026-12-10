/**
 * Task #127 — Azure OpenAI provider unit tests.
 *
 * Covers:
 *   1. Provider selection (admin-UI > AI_PROVIDER env > default).
 *   2. Azure config resolution (admin-UI fields, env-var fallback).
 *   3. Azure auth modes (api-key + managed-identity).
 *   4. AzureOpenAI client construction (endpoint/apiVersion/deployment).
 *   5. Managed-identity path dynamic-imports `@azure/identity` and
 *      installs the bearer-token provider on the SDK options.
 *   6. `parseRetryAfter` honors RFC 7231 delta-seconds + HTTP-date
 *      shapes and clamps absurd values.
 *   7. The 429 retry wrapper retries on 429 honoring `Retry-After`,
 *      and surfaces `AiRateLimitError` after exhaustion.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const { mockOpenAICtor, mockAzureOpenAICtor, mockChatCreate } = vi.hoisted(
  () => {
    const mockChatCreate = vi.fn();
    const mockOpenAICtor = vi.fn();
    const mockAzureOpenAICtor = vi.fn();
    return { mockOpenAICtor, mockAzureOpenAICtor, mockChatCreate };
  },
);

vi.mock("openai", () => {
  class OpenAI {
    chat = { completions: { create: mockChatCreate } };
    models = { list: vi.fn().mockResolvedValue({ data: [] }) };
    constructor(opts: any) {
      mockOpenAICtor(opts);
    }
  }
  class AzureOpenAI extends OpenAI {
    constructor(opts: any) {
      super(opts);
      mockAzureOpenAICtor(opts);
    }
  }
  return { default: OpenAI, OpenAI, AzureOpenAI };
});

const { mockDefaultAzureCredential, mockGetBearerTokenProvider } = vi.hoisted(
  () => ({
    mockDefaultAzureCredential: vi.fn(),
    mockGetBearerTokenProvider: vi.fn(() => async () => "fake-aad-token"),
  }),
);
vi.mock("@azure/identity", () => ({
  DefaultAzureCredential: class {
    constructor(...args: any[]) {
      mockDefaultAzureCredential(args);
    }
  },
  getBearerTokenProvider: mockGetBearerTokenProvider,
}));

// Stub the PHI policy + classifier so the chokepoint passes through.
vi.mock("./phiPolicyStore", () => ({
  loadPolicy: async () => ({ mode: "block" }),
}));
vi.mock("./phiClassifier", () => ({
  classifyAndGate: () => ({ action: "pass", matches: [], reason: "no_phi" }),
  PhiBlockedError: class extends Error {},
}));

import {
  AiRateLimitError,
  buildAiClient,
  getAiProviderConfig,
  getAiStatus,
  parseRetryAfter,
  resetStoredCredentialsForTest,
  runChatCompletion,
  setStoredProviderForTest,
} from "./openaiClient";

const origEnv = { ...process.env };

beforeEach(() => {
  process.env = { ...origEnv };
  process.env.SESSION_SECRET = "a".repeat(32);
  process.env.NODE_ENV = "development";
  delete process.env.AI_PROVIDER;
  delete process.env.OPENAI_API_KEY;
  delete process.env.AZURE_OPENAI_ENDPOINT;
  delete process.env.AZURE_OPENAI_DEPLOYMENT;
  delete process.env.AZURE_OPENAI_API_VERSION;
  delete process.env.AZURE_OPENAI_API_KEY;
  delete process.env.AZURE_OPENAI_USE_MANAGED_IDENTITY;
  resetStoredCredentialsForTest();
  mockOpenAICtor.mockReset();
  mockAzureOpenAICtor.mockReset();
  mockChatCreate.mockReset();
  mockDefaultAzureCredential.mockReset();
  mockGetBearerTokenProvider.mockClear();
});

afterEach(() => {
  process.env = { ...origEnv };
  resetStoredCredentialsForTest();
});

describe("Azure OpenAI provider — selection + resolution", () => {
  it("AI_PROVIDER=azure_openai env selects azure even without admin-UI choice", () => {
    process.env.AI_PROVIDER = "azure_openai";
    process.env.AZURE_OPENAI_ENDPOINT = "https://aoai.example/";
    process.env.AZURE_OPENAI_DEPLOYMENT = "gpt-4o";
    process.env.AZURE_OPENAI_API_KEY = "az-key-xxxxxxxxxxxxx";
    const cfg = getAiProviderConfig();
    expect(cfg?.provider).toBe("azure_openai");
    if (cfg?.provider === "azure_openai") {
      expect(cfg.endpoint).toBe("https://aoai.example/");
      expect(cfg.deployment).toBe("gpt-4o");
      expect(cfg.apiVersion).toBe("2024-10-21"); // default
      expect(cfg.auth).toEqual({ kind: "api-key", apiKey: "az-key-xxxxxxxxxxxxx" });
      expect(cfg.source).toBe("env");
    }
  });

  it("admin-UI provider choice wins over AI_PROVIDER env", () => {
    process.env.AI_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-env";
    setStoredProviderForTest({
      provider: "azure_openai",
      azureEndpoint: "https://aoai.example/",
      azureDeployment: "gpt-4o",
      azureApiVersion: "2024-12-01-preview",
      azureApiKey: "az-admin-ui-key-xxx",
    });
    const cfg = getAiProviderConfig();
    expect(cfg?.provider).toBe("azure_openai");
    if (cfg?.provider === "azure_openai") {
      expect(cfg.apiVersion).toBe("2024-12-01-preview");
      expect(cfg.source).toBe("admin-ui");
    }
  });

  it("returns null when azure provider selected but endpoint missing", () => {
    process.env.AI_PROVIDER = "azure_openai";
    process.env.AZURE_OPENAI_DEPLOYMENT = "gpt-4o";
    process.env.AZURE_OPENAI_API_KEY = "az-key-xxxxxxxxxxxxx";
    expect(getAiProviderConfig()).toBeNull();
  });

  it("managed-identity flag overrides absent api key", () => {
    setStoredProviderForTest({
      provider: "azure_openai",
      azureEndpoint: "https://aoai.example/",
      azureDeployment: "gpt-4o",
      azureUseManagedIdentity: true,
    });
    const cfg = getAiProviderConfig();
    expect(cfg?.provider).toBe("azure_openai");
    if (cfg?.provider === "azure_openai") {
      expect(cfg.auth).toEqual({ kind: "managed-identity" });
    }
  });

  it("getAiStatus reflects azure provider + deployment + auth-kind", () => {
    setStoredProviderForTest({
      provider: "azure_openai",
      azureEndpoint: "https://aoai.example/",
      azureDeployment: "gpt-4o",
      azureUseManagedIdentity: true,
    });
    const s = getAiStatus();
    expect(s.provider).toBe("azure_openai");
    expect(s.azure?.deployment).toBe("gpt-4o");
    expect(s.azure?.authKind).toBe("managed-identity");
  });
});

describe("Azure OpenAI client construction", () => {
  it("api-key auth constructs AzureOpenAI with apiKey + endpoint + apiVersion + deployment", async () => {
    await buildAiClient({
      provider: "azure_openai",
      endpoint: "https://aoai.example/",
      deployment: "gpt-4o",
      apiVersion: "2024-10-21",
      auth: { kind: "api-key", apiKey: "az-key-1234567890abc" },
      source: "admin-ui",
    });
    expect(mockAzureOpenAICtor).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: "https://aoai.example/",
        apiVersion: "2024-10-21",
        deployment: "gpt-4o",
        apiKey: "az-key-1234567890abc",
      }),
    );
  });

  it("managed-identity auth installs an azureADTokenProvider", async () => {
    await buildAiClient({
      provider: "azure_openai",
      endpoint: "https://aoai.example/",
      deployment: "gpt-4o",
      apiVersion: "2024-10-21",
      auth: { kind: "managed-identity" },
      source: "admin-ui",
    });
    expect(mockGetBearerTokenProvider).toHaveBeenCalledWith(
      expect.anything(),
      "https://cognitiveservices.azure.com/.default",
    );
    const opts = mockAzureOpenAICtor.mock.calls.at(-1)![0];
    expect(typeof opts.azureADTokenProvider).toBe("function");
    expect(opts.apiKey).toBeUndefined();
  });

  it("openai provider constructs OpenAI (not AzureOpenAI)", async () => {
    await buildAiClient({
      provider: "openai",
      apiKey: "sk-xxx",
      source: "env",
    });
    expect(mockAzureOpenAICtor).not.toHaveBeenCalled();
    expect(mockOpenAICtor).toHaveBeenCalledWith({
      apiKey: "sk-xxx",
      baseURL: undefined,
    });
  });
});

describe("runChatCompletion — Azure routing + 429 retry", () => {
  it("rewrites the model parameter to the deployment name on Azure", async () => {
    setStoredProviderForTest({
      provider: "azure_openai",
      azureEndpoint: "https://aoai.example/",
      azureDeployment: "hospital-prod-gpt4o",
      azureApiKey: "az-key-1234567890abc",
    });
    mockChatCreate.mockResolvedValue({
      choices: [{ message: { content: "hi" } }],
    });
    const out = await runChatCompletion(
      {
        model: "gpt-5.1",
        messages: [{ role: "user", content: "hello" }],
      },
      { caller: "test" },
    );
    expect(out).toBe("hi");
    const args = mockChatCreate.mock.calls[0][0];
    expect(args.model).toBe("hospital-prod-gpt4o");
    expect(args.stream).toBe(false);
  });

  it("retries on 429 honoring Retry-After header, then succeeds", async () => {
    vi.useFakeTimers();
    setStoredProviderForTest({
      provider: "openai",
      openaiApiKey: "sk-xxx",
    });
    const err: any = new Error("rate limited");
    err.status = 429;
    err.headers = { "retry-after": "1" };
    mockChatCreate
      .mockRejectedValueOnce(err)
      .mockResolvedValueOnce({ choices: [{ message: { content: "ok" } }] });
    const promise = runChatCompletion(
      { model: "gpt-4o", messages: [{ role: "user", content: "x" }] },
      { caller: "test" },
    );
    // Drain the 1s sleep then the resolved completion.
    await vi.advanceTimersByTimeAsync(1100);
    const out = await promise;
    expect(out).toBe("ok");
    expect(mockChatCreate).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("surfaces AiRateLimitError when retries are exhausted", async () => {
    vi.useFakeTimers();
    setStoredProviderForTest({
      provider: "openai",
      openaiApiKey: "sk-xxx",
    });
    const err: any = new Error("rate limited");
    err.status = 429;
    err.headers = { "retry-after": "1" };
    mockChatCreate.mockRejectedValue(err);
    const promise = runChatCompletion(
      { model: "gpt-4o", messages: [{ role: "user", content: "x" }] },
      { caller: "test" },
      { maxRateLimitRetries: 1 },
    );
    // Surface unhandled rejection inside the test cleanly.
    const caught = promise.catch((e) => e);
    await vi.advanceTimersByTimeAsync(2000);
    const e = await caught;
    expect(e).toBeInstanceOf(AiRateLimitError);
    expect((e as AiRateLimitError).retryAfterSeconds).toBe(1);
    vi.useRealTimers();
  });
});

describe("parseRetryAfter", () => {
  it("parses delta-seconds and clamps to [1, 120]", () => {
    expect(parseRetryAfter("0")).toBe(1);
    expect(parseRetryAfter("5")).toBe(5);
    expect(parseRetryAfter("9999")).toBe(120);
  });
  it("parses HTTP-date", () => {
    const future = new Date(Date.now() + 4_000).toUTCString();
    const v = parseRetryAfter(future);
    expect(v).toBeGreaterThanOrEqual(3);
    expect(v).toBeLessThanOrEqual(5);
  });
  it("returns null for garbage", () => {
    expect(parseRetryAfter("not-a-number")).toBeNull();
    expect(parseRetryAfter(undefined)).toBeNull();
    expect(parseRetryAfter("")).toBeNull();
  });
});
