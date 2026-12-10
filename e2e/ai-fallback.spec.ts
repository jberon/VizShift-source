/**
 * AI Assistant fail-open behaviour: when no OpenAI key is configured
 * (no admin-UI override, no OPENAI_API_KEY env, AI_INTEGRATIONS_OPENAI_*
 * fallback disabled in production) the chat endpoint MUST return
 * `503 { code: "AI_NOT_CONFIGURED" }` (server/services/openaiClient.ts).
 *
 * The frontend's W18 graduated routes fail-open to fallback content on
 * 401 (AI Assistant); the chat endpoint itself returns 503 with the
 * documented code.
 */
import { expect, test } from "@playwright/test";
import { ADMIN_PASSWORD, ADMIN_USERNAME, loginViaApi } from "./fixtures/auth";

test.beforeEach(async ({ request }) => {
  await loginViaApi(request, ADMIN_USERNAME, ADMIN_PASSWORD);
});

test("ai/chat returns 503 AI_NOT_CONFIGURED when no key set", async ({ request }) => {
  const hasKey =
    !!process.env.OPENAI_API_KEY ||
    !!process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  test.skip(hasKey, "OpenAI key configured — fail-open path not exercisable");

  const res = await request.post("/api/ai/chat", {
    data: { messages: [{ role: "user", content: "hello" }] },
    headers: { "X-Requested-With": "XMLHttpRequest" },
    failOnStatusCode: false,
  });

  expect(res.status()).toBe(503);
  const body = await res.json();
  expect(body.code).toBe("AI_NOT_CONFIGURED");
});
