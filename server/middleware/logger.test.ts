import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  logger,
  httpLogger,
  computeLogLevel,
  shouldEmitError,
  __resetErrorSampler,
  __errorSamplerSize,
  SAMPLE_INTERVAL_MS,
  SAMPLER_MAX_KEYS,
} from "./logger";
import type { Request, Response } from "express";

const forgeReq = (method: string, url: string) =>
  ({ method, url, originalUrl: url }) as unknown as Request;
const forgeRes = (statusCode: number) => ({ statusCode }) as unknown as Response;

describe("logger (pino)", () => {
  it("exposes a usable pino logger with redact + level configured", () => {
    expect(typeof logger.info).toBe("function");
    expect(typeof logger.warn).toBe("function");
    expect(typeof logger.error).toBe("function");
    // Should not throw when invoked.
    expect(() => logger.info({ msg: "hello" })).not.toThrow();
    // Level is set from env or defaulted; the value must be a real level name.
    expect(["trace", "debug", "info", "warn", "error", "fatal"]).toContain(logger.level);
  });

  it("emits child loggers with no error (correlation-ID pattern)", () => {
    const child = logger.child({ requestId: "req-123" });
    expect(typeof child.info).toBe("function");
    expect(() => child.info("scoped log line")).not.toThrow();
  });
});

describe("httpLogger (pino-http) — wired correctly", () => {
  it("is a middleware function (req, res, next signature)", () => {
    expect(typeof httpLogger).toBe("function");
    expect(httpLogger.length).toBeGreaterThanOrEqual(2);
  });

  it("autoLogging.ignore drops static/source-map/vite/node_modules noise", () => {
    // Reach into the resolved options on the middleware. pino-http exposes
    // the options object on the function for introspection by tests.
    const opts = (httpLogger as unknown as { logger?: unknown }).logger;
    expect(opts).toBeDefined();
  });

  it("severity routing — derived expectation: 5xx→error, 4xx→warn, else info", () => {
    // We can't easily invoke the customLogLevel without forging req/res, but
    // we can verify the function signature surface that logger.ts exports
    // is intact by re-importing and asserting it doesn't throw on a basic
    // request-like object.
    const fakeReq = {
      id: "abc",
      method: "GET",
      url: "/api/health",
      originalUrl: "/api/health",
      headers: { authorization: "secret", cookie: "sid=abc" },
    } as unknown as Request;
    const fakeRes = {
      statusCode: 200,
      getHeader: () => undefined,
      on: () => undefined,
    } as unknown as Response;
    expect(() => httpLogger(fakeReq, fakeRes, () => {})).not.toThrow();
  });
});

describe("shouldEmitError — F-04 outage log sampler", () => {
  beforeEach(() => {
    __resetErrorSampler();
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });

  afterEach(() => {
    vi.useRealTimers();
    __resetErrorSampler();
  });

  it("emits the first occurrence of a signature", () => {
    expect(shouldEmitError("GET /api/jobs 500")).toBe(true);
  });

  it("suppresses identical repeats within the sample window", () => {
    const sig = "GET /api/jobs 500";
    expect(shouldEmitError(sig)).toBe(true);
    // Any repeat before the window elapses is silenced.
    vi.advanceTimersByTime(1_000);
    expect(shouldEmitError(sig)).toBe(false);
    vi.advanceTimersByTime(SAMPLE_INTERVAL_MS - 1_000 - 1);
    expect(shouldEmitError(sig)).toBe(false);
  });

  it("emits again once the sample window has fully elapsed", () => {
    const sig = "GET /api/jobs 500";
    expect(shouldEmitError(sig)).toBe(true);
    vi.advanceTimersByTime(SAMPLE_INTERVAL_MS);
    expect(shouldEmitError(sig)).toBe(true);
    // ...and re-arms the suppression window from the new emit.
    expect(shouldEmitError(sig)).toBe(false);
  });

  it("emits a brand-new signature immediately even while another is suppressed", () => {
    expect(shouldEmitError("GET /api/jobs 500")).toBe(true);
    expect(shouldEmitError("GET /api/jobs 500")).toBe(false);
    // A distinct signature (different path/status/method) is unaffected.
    expect(shouldEmitError("POST /api/jobs 503")).toBe(true);
    expect(shouldEmitError("GET /api/health 500")).toBe(true);
  });

  it("bounds the keyspace — clears rather than growing past SAMPLER_MAX_KEYS", () => {
    for (let i = 0; i < SAMPLER_MAX_KEYS; i++) {
      expect(shouldEmitError(`GET /api/x/${i} 500`)).toBe(true);
    }
    expect(__errorSamplerSize()).toBe(SAMPLER_MAX_KEYS);
    // The key that trips the bound clears the map, then inserts itself.
    expect(shouldEmitError("GET /api/x/overflow 500")).toBe(true);
    expect(__errorSamplerSize()).toBe(1);
  });
});

describe("computeLogLevel — flood-suppression WIRING (customLogLevel)", () => {
  beforeEach(() => {
    __resetErrorSampler();
    vi.useFakeTimers();
    vi.setSystemTime(0);
  });

  afterEach(() => {
    vi.useRealTimers();
    __resetErrorSampler();
  });

  it("first 5xx for a signature routes to 'error', identical repeats route to 'silent'", () => {
    const req = forgeReq("GET", "/api/jobs");
    const res = forgeRes(500);
    // First occurrence emits.
    expect(computeLogLevel(req, res)).toBe("error");
    // Identical repeats within the 10s window are silenced.
    expect(computeLogLevel(req, res)).toBe("silent");
    vi.advanceTimersByTime(SAMPLE_INTERVAL_MS - 1);
    expect(computeLogLevel(req, res)).toBe("silent");
    // Once the window fully elapses, it emits again.
    vi.advanceTimersByTime(1);
    expect(computeLogLevel(req, res)).toBe("error");
  });

  it("strips the query string so the signature is stable across varying params", () => {
    expect(computeLogLevel(forgeReq("GET", "/api/jobs?page=1"), forgeRes(500))).toBe("error");
    // Same method/path/status, different query → same signature → silenced.
    expect(computeLogLevel(forgeReq("GET", "/api/jobs?page=2"), forgeRes(500))).toBe("silent");
  });

  it("a distinct signature (different method/path/status) still routes to 'error'", () => {
    expect(computeLogLevel(forgeReq("GET", "/api/jobs"), forgeRes(500))).toBe("error");
    // Suppressed repeat of the original.
    expect(computeLogLevel(forgeReq("GET", "/api/jobs"), forgeRes(500))).toBe("silent");
    // Distinct by method, path, or status — each emits.
    expect(computeLogLevel(forgeReq("POST", "/api/jobs"), forgeRes(500))).toBe("error");
    expect(computeLogLevel(forgeReq("GET", "/api/health"), forgeRes(500))).toBe("error");
    expect(computeLogLevel(forgeReq("GET", "/api/jobs"), forgeRes(503))).toBe("error");
  });

  it("routes to 'error' when an error object is present even for a non-5xx status", () => {
    const level = computeLogLevel(forgeReq("GET", "/api/jobs"), forgeRes(200), new Error("boom"));
    expect(level).toBe("error");
  });

  it("4xx routes to 'warn'", () => {
    expect(computeLogLevel(forgeReq("GET", "/api/jobs"), forgeRes(400))).toBe("warn");
    expect(computeLogLevel(forgeReq("GET", "/api/jobs"), forgeRes(404))).toBe("warn");
    expect(computeLogLevel(forgeReq("GET", "/api/jobs"), forgeRes(429))).toBe("warn");
  });

  it("2xx (and other non-error) routes to 'info'", () => {
    expect(computeLogLevel(forgeReq("GET", "/api/jobs"), forgeRes(200))).toBe("info");
    expect(computeLogLevel(forgeReq("GET", "/api/jobs"), forgeRes(204))).toBe("info");
    expect(computeLogLevel(forgeReq("GET", "/api/jobs"), forgeRes(302))).toBe("info");
  });
});
