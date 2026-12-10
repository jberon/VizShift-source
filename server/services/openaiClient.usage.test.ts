/**
 * Task #136 — AI usage metering (streaming + non-streaming billing).
 *
 * Asserts that we bill ACTUAL provider-reported token usage when it's
 * available and fall back to the chars/4 heuristic only when the
 * provider omits it — never silently recording 0.
 *
 * Covers:
 *   a. streaming requests `stream:true` + `stream_options.include_usage`;
 *   b. streaming WITH a terminal usage chunk records ACTUAL tokens;
 *   c. streaming WITHOUT a usage chunk records chars/4 fallbacks;
 *   d. non-streaming records estimates (not 0) when `resp.usage` is
 *      absent, and actuals when present.
 *
 * Follows the mocking pattern in openaiClient.azure.test.ts: `openai`
 * is mocked with a hoisted `mockChatCreate`, the PHI gate is stubbed
 * to pass through, and (new here) `./metering` is mocked so we can
 * assert what got recorded via `recordMeteringEvent`.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const { mockChatCreate } = vi.hoisted(() => ({
  mockChatCreate: vi.fn(),
}));

vi.mock("openai", () => {
  class OpenAI {
    chat = { completions: { create: mockChatCreate } };
    models = { list: vi.fn().mockResolvedValue({ data: [] }) };
    constructor(_opts: any) {}
  }
  class AzureOpenAI extends OpenAI {}
  return { default: OpenAI, OpenAI, AzureOpenAI };
});

// PHI gate passes through untouched so message content reaches the
// char-count heuristics verbatim.
vi.mock("./phiPolicyStore", () => ({
  loadPolicy: async () => ({ mode: "block" }),
}));
vi.mock("./phiClassifier", () => ({
  classifyAndGate: () => ({ action: "pass", matches: [], reason: "no_phi" }),
  PhiBlockedError: class extends Error {},
}));

// Mock the metering seam. `enforceQuotaOrAudit` is a no-op (quota
// enforcement is out of scope here); `recordMeteringEvent` is a spy so
// we can read back exactly what got billed.
const { mockRecordMeteringEvent, mockEnforceQuotaOrAudit } = vi.hoisted(
  () => ({
    mockRecordMeteringEvent: vi.fn().mockResolvedValue(undefined),
    mockEnforceQuotaOrAudit: vi.fn().mockResolvedValue(undefined),
  }),
);
vi.mock("./metering", () => ({
  recordMeteringEvent: mockRecordMeteringEvent,
  enforceQuotaOrAudit: mockEnforceQuotaOrAudit,
}));

import {
  runChatCompletion,
  runChatCompletionStream,
  resetStoredCredentialsForTest,
  setStoredProviderForTest,
} from "./openaiClient";

const origEnv = { ...process.env };

/** Collapse recordMeteringEvent spy calls into a {kind: amount} map. */
function recordedByKind(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const call of mockRecordMeteringEvent.mock.calls) {
    const arg = call[0] as { kind: string; amount: number };
    out[arg.kind] = arg.amount;
  }
  return out;
}

/** Build an async-iterable "stream" of the given chunks. */
function fakeStream(chunks: any[]): AsyncIterable<any> {
  return {
    async *[Symbol.asyncIterator]() {
      for (const c of chunks) yield c;
    },
  };
}

function deltaChunk(content: string) {
  return { choices: [{ delta: { content } }] };
}

function usageChunk(prompt_tokens: number, completion_tokens: number) {
  return { choices: [], usage: { prompt_tokens, completion_tokens } };
}

beforeEach(() => {
  process.env = { ...origEnv };
  process.env.SESSION_SECRET = "a".repeat(32);
  process.env.NODE_ENV = "development";
  delete process.env.OPENAI_API_KEY;
  resetStoredCredentialsForTest();
  mockChatCreate.mockReset();
  mockRecordMeteringEvent.mockReset();
  mockRecordMeteringEvent.mockResolvedValue(undefined);
  mockEnforceQuotaOrAudit.mockReset();
  mockEnforceQuotaOrAudit.mockResolvedValue(undefined);
  setStoredProviderForTest({ provider: "openai", openaiApiKey: "sk-test-only" });
});

afterEach(() => {
  process.env = { ...origEnv };
  resetStoredCredentialsForTest();
});

describe("runChatCompletionStream — usage metering", () => {
  it("requests stream:true with stream_options.include_usage", async () => {
    mockChatCreate.mockResolvedValue(fakeStream([deltaChunk("hi")]));
    const stream = await runChatCompletionStream(
      { model: "gpt-4o", messages: [{ role: "user", content: "hello" }] },
      { caller: "test" },
    );
    // Drain so the create args are locked in (create is called eagerly,
    // but drain anyway to keep the shape identical to real consumers).
    for await (const _ of stream as AsyncIterable<any>) {
      void _;
    }
    const args = mockChatCreate.mock.calls[0][0];
    expect(args.stream).toBe(true);
    expect(args.stream_options).toEqual({ include_usage: true });
  });

  it("records ACTUAL tokens from the terminal usage chunk, not chars/4", async () => {
    // Deltas total 12 chars => chars/4 estimate would be 3. The usage
    // chunk reports 99 completion / 42 prompt — actuals must win.
    mockChatCreate.mockResolvedValue(
      fakeStream([
        deltaChunk("hello "),
        deltaChunk("world!"),
        usageChunk(42, 99),
      ]),
    );
    const stream = await runChatCompletionStream(
      { model: "gpt-4o", messages: [{ role: "user", content: "some prompt text" }] },
      { caller: "test" },
    );
    const seen: any[] = [];
    for await (const chunk of stream as AsyncIterable<any>) seen.push(chunk);

    // Pass-through: every chunk (including the usage chunk) is yielded.
    expect(seen).toHaveLength(3);
    expect(seen[2]).toHaveProperty("usage");

    const rec = recordedByKind();
    expect(rec.ai_request).toBe(1);
    expect(rec.ai_tokens_in).toBe(42);
    expect(rec.ai_tokens_out).toBe(99);
  });

  it("falls back to chars/4 when the provider omits the usage chunk", async () => {
    // Streamed completion = 20 chars => ceil(20/4) = 5.
    // Prompt = "prompt-1234" (11 chars) => ceil(11/4) = 3.
    const prompt = "prompt-1234";
    mockChatCreate.mockResolvedValue(
      fakeStream([deltaChunk("abcdefghij"), deltaChunk("klmnopqrst")]),
    );
    const stream = await runChatCompletionStream(
      { model: "gpt-4o", messages: [{ role: "user", content: prompt }] },
      { caller: "test" },
    );
    for await (const _ of stream as AsyncIterable<any>) void _;

    const rec = recordedByKind();
    expect(rec.ai_request).toBe(1);
    expect(rec.ai_tokens_in).toBe(Math.ceil(prompt.length / 4)); // 3
    expect(rec.ai_tokens_out).toBe(Math.ceil(20 / 4)); // 5
  });
});

describe("runChatCompletion — non-streaming usage metering", () => {
  it("records estimates (NOT 0) when resp.usage is absent", async () => {
    const prompt = "prompt-1234"; // 11 chars => ceil/4 = 3
    const completion = "0123456789ABCDEF"; // 16 chars => ceil/4 = 4
    mockChatCreate.mockResolvedValue({
      choices: [{ message: { content: completion } }],
      // no `usage` field
    });
    const out = await runChatCompletion(
      { model: "gpt-4o", messages: [{ role: "user", content: prompt }] },
      { caller: "test" },
    );
    expect(out).toBe(completion);

    const rec = recordedByKind();
    expect(rec.ai_request).toBe(1);
    expect(rec.ai_tokens_in).toBe(Math.ceil(prompt.length / 4)); // 3, not 0
    expect(rec.ai_tokens_out).toBe(Math.ceil(completion.length / 4)); // 4, not 0
  });

  it("records ACTUAL tokens when resp.usage is present", async () => {
    mockChatCreate.mockResolvedValue({
      choices: [{ message: { content: "irrelevant-text" } }],
      usage: { prompt_tokens: 123, completion_tokens: 456 },
    });
    await runChatCompletion(
      { model: "gpt-4o", messages: [{ role: "user", content: "x" }] },
      { caller: "test" },
    );
    const rec = recordedByKind();
    expect(rec.ai_tokens_in).toBe(123);
    expect(rec.ai_tokens_out).toBe(456);
  });
});
