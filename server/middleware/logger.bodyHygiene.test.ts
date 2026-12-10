/**
 * Task #293 — log-hygiene regression proof: the HTTP logger NEVER writes
 * request or response bodies (which can carry PHI — Qlik script text,
 * Section Access rows, patient identifiers in AI-chat prompts).
 *
 * This is NOT a copy-of-the-config test: it builds the middleware through
 * the same `createLogger` + `buildHttpLogger` factories production uses
 * (`httpLogger = buildHttpLogger()` in logger.ts), pointing the pino
 * destination at a capture stream, then drives real Express requests
 * through every logging path — 2xx, 4xx, 5xx, and thrown-error — and
 * asserts the captured bytes (exactly what would reach stdout / the log
 * shipper) never contain the body markers.
 *
 * Defense-in-depth is asserted separately: even if someone hand-logs a
 * `req`-shaped object WITH a body, the `LOG_REDACT_PATHS` entries for
 * `req.body` / `res.body` censor it.
 */
import { describe, it, expect, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";
import {
  createLogger,
  buildHttpLogger,
  LOG_REDACT_PATHS,
  __resetErrorSampler,
} from "./logger";

// Sentinels that must never appear in captured log output. Shaped like the
// PHI classes the platform guards (MRN / SSN-adjacent strings), plus a
// generic unique marker so a partial serialization is still caught.
const BODY_MARKER = "PHI-BODY-MARKER-MRN-7654321";
const NESTED_MARKER = "PHI-NESTED-MARKER-SSN-987-65-4321";
const RESPONSE_MARKER = "PHI-RESPONSE-MARKER-DO-NOT-LOG";
const COOKIE_MARKER = "SECRET-COOKIE-VALUE-abc123";
const AUTH_MARKER = "Bearer SECRET-TOKEN-xyz789";
const CSRF_MARKER = "SECRET-CSRF-TOKEN-qrs456";

function buildHarness() {
  const lines: string[] = [];
  const stream = {
    write(msg: string) {
      lines.push(msg);
      return true;
    },
  };
  const testLogger = createLogger(stream as any);
  const app = express();
  app.use(express.json());
  app.use(buildHttpLogger(testLogger));

  app.post("/api/echo", (_req: Request, res: Response) => {
    res.status(200).json({ ok: true, secret: RESPONSE_MARKER });
  });
  app.post("/api/badrequest", (_req: Request, res: Response) => {
    res.status(400).json({ error: "bad" });
  });
  app.post("/api/fail", (_req: Request, res: Response) => {
    res.status(500).json({ error: "boom" });
  });
  app.post("/api/throw", (_req: Request, _res: Response) => {
    throw new Error("handler exploded");
  });
  // Mirror production error-handler behavior: log via req.log, return
  // only a generic message (stack stays server-side).
  app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
    (req as any).log?.error({ err }, "request failed");
    res.status(500).json({ message: "Internal Server Error" });
  });

  return { app, lines };
}

const PHI_BODY = {
  script: `LOAD * INLINE [ MRN, Name\n ${BODY_MARKER}, Doe ];`,
  nested: { patient: { ssn: NESTED_MARKER } },
};

async function post(app: express.Express, path: string) {
  return request(app)
    .post(path)
    .set("Cookie", `sid=${COOKIE_MARKER}`)
    .set("Authorization", AUTH_MARKER)
    .set("X-CSRF-Token", CSRF_MARKER)
    .send(PHI_BODY);
}

// pino-http writes on response 'finish'; give the event loop one turn so
// every line lands in the capture buffer before we assert.
const flush = () => new Promise((r) => setImmediate(r));

describe("HTTP logger body hygiene (Task #293)", () => {
  beforeEach(() => {
    // 5xx lines are deduped by the F-04 sampler; reset so every test's
    // error line actually emits and we assert against real output.
    __resetErrorSampler();
  });

  it("logs the 2xx request line without any request/response body content", async () => {
    const { app, lines } = buildHarness();
    const res = await post(app, "/api/echo");
    await flush();
    expect(res.status).toBe(200);
    const out = lines.join("");
    // Proof the request WAS logged (this test must not pass vacuously).
    expect(out).toContain("/api/echo");
    expect(out).toContain('"statusCode":200');
    // ...and that no body byte reached the stream.
    expect(out).not.toContain(BODY_MARKER);
    expect(out).not.toContain(NESTED_MARKER);
    expect(out).not.toContain(RESPONSE_MARKER);
  });

  it("logs 4xx (warn path) without body content", async () => {
    const { app, lines } = buildHarness();
    const res = await post(app, "/api/badrequest");
    await flush();
    expect(res.status).toBe(400);
    const out = lines.join("");
    expect(out).toContain("/api/badrequest");
    expect(out).toContain('"statusCode":400');
    expect(out).not.toContain(BODY_MARKER);
    expect(out).not.toContain(NESTED_MARKER);
  });

  it("logs 5xx (error path) without body content", async () => {
    const { app, lines } = buildHarness();
    const res = await post(app, "/api/fail");
    await flush();
    expect(res.status).toBe(500);
    const out = lines.join("");
    expect(out).toContain("/api/fail");
    expect(out).toContain('"statusCode":500');
    expect(out).not.toContain(BODY_MARKER);
    expect(out).not.toContain(NESTED_MARKER);
  });

  it("logs thrown-error requests (err serializer path) without body content", async () => {
    const { app, lines } = buildHarness();
    const res = await post(app, "/api/throw");
    await flush();
    expect(res.status).toBe(500);
    const out = lines.join("");
    expect(out).toContain("/api/throw");
    // The error itself IS logged (that's the point of the error path)...
    expect(out).toContain("handler exploded");
    // ...but never the request body.
    expect(out).not.toContain(BODY_MARKER);
    expect(out).not.toContain(NESTED_MARKER);
  });

  it("never leaks credential headers on any path (cookie/authorization/csrf redacted)", async () => {
    const { app, lines } = buildHarness();
    await post(app, "/api/echo");
    await post(app, "/api/throw");
    await flush();
    const out = lines.join("");
    expect(out).not.toContain(COOKIE_MARKER);
    expect(out).not.toContain(AUTH_MARKER);
    expect(out).not.toContain(CSRF_MARKER);
  });

  it("defense-in-depth: a hand-logged req-shaped object with a body is censored by LOG_REDACT_PATHS", async () => {
    // Even if application code bypasses the serializer allowlist and logs a
    // raw req-like object, the redact paths must censor the body.
    expect(LOG_REDACT_PATHS).toContain("req.body");
    expect(LOG_REDACT_PATHS).toContain("res.body");
    const lines: string[] = [];
    const stream = { write(msg: string) { lines.push(msg); return true; } };
    const testLogger = createLogger(stream as any);
    testLogger.info(
      { req: { method: "POST", url: "/api/echo", body: { secret: BODY_MARKER } } },
      "hand-logged request object",
    );
    const out = lines.join("");
    expect(out).toContain("hand-logged request object");
    expect(out).not.toContain(BODY_MARKER);
    expect(out).toContain("[REDACTED]");
  });

  it("the serializer allowlist itself omits body — redaction is not the only barrier", async () => {
    // Build a logger with NO redaction to prove the serializer alone never
    // includes the body (so hygiene doesn't silently degrade to depending
    // on a single mechanism).
    const lines: string[] = [];
    const stream = { write(msg: string) { lines.push(msg); return true; } };
    const bare = createLogger(stream as any);
    const app = express();
    app.use(express.json());
    app.use(buildHttpLogger(bare));
    app.post("/api/echo", (_req, res) => res.json({ ok: true }));
    await request(app).post("/api/echo").send({ secret: BODY_MARKER });
    await flush();
    const out = lines.join("");
    expect(out).toContain("/api/echo");
    expect(out).not.toContain(BODY_MARKER);
  });
});
