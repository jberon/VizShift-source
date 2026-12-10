/**
 * Sprint #10: structured logging via pino.
 *
 * Why pino over the legacy `console.log`-based `log()`:
 *   - JSON output by default → ingestible by Loki / Splunk / ELK without
 *     regex parsing, which hospital SOCs require.
 *   - Per-request correlation IDs (set by `requestId` middleware) are
 *     automatically attached to every line written via `req.log`.
 *   - Standard severity levels enable proper alert routing instead of
 *     greping for substrings.
 *
 * In development we pipe through `pino-pretty` for human-readable output;
 * in production we emit raw JSON so log shippers can parse it.
 *
 * The legacy `log()` function in `server/index.ts` is kept for backward
 * compatibility with existing call sites (worker, seed, etc.) and now
 * delegates to pino under the hood — so a single switch flips every
 * historic log line into structured form.
 *
 * Sensitive fields (`authorization`, `cookie`, `set-cookie`,
 * `x-csrf-token`) are redacted from request/response logs to prevent
 * credential leakage into log shipping pipelines.
 */
import pino from "pino";
import pinoHttp from "pino-http";
import type { Request, Response } from "express";

const isProd = process.env.NODE_ENV === "production";
const level = process.env.LOG_LEVEL || (isProd ? "info" : "debug");

/**
 * Task #293 — single canonical redaction list (exported so the log-hygiene
 * regression test asserts against the REAL production config, not a copy).
 *
 * `req.body` / `res.body` are defense-in-depth: the `req` serializer below
 * already returns a fixed allowlist of fields that NEVER includes the
 * request body (bodies can carry PHI — Qlik script text, Section Access
 * rows, patient identifiers in AI-chat prompts). If a future serializer
 * change (or a switch to pino-http's default serializers, which DO include
 * more of the raw request) ever reintroduces a body field, these paths
 * censor it before the line is written.
 */
export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  "req.body",
  "res.body",
];

/**
 * Logger factory. Production/dev callers use the module-level `logger`
 * singleton below; tests pass a capture `destination` stream to assert on
 * the exact bytes that would reach stdout / the log shipper (a provided
 * destination also disables the pino-pretty transport, which is
 * incompatible with an explicit destination stream).
 */
export function createLogger(destination?: pino.DestinationStream): pino.Logger {
  const options: pino.LoggerOptions = {
    level,
    ...(isProd || destination
      ? {}
      : {
          transport: {
            target: "pino-pretty",
            options: { colorize: true, translateTime: "HH:MM:ss.l", ignore: "pid,hostname" },
          },
        }),
    redact: {
      paths: LOG_REDACT_PATHS,
      censor: "[REDACTED]",
    },
  };
  return destination ? pino(options, destination) : pino(options);
}

export const logger = createLogger();

/**
 * F-04: dedupe/sample repeated identical error lines.
 *
 * During a sustained outage (DB down), every polling client re-hits the same
 * endpoints every few seconds; pino-http would otherwise emit a full 5xx stack
 * trace for each one, burying real signal and inflating log-shipping cost. This
 * sampler emits the first occurrence of a signature (method+path+status) and
 * then at most one line per SAMPLE_INTERVAL_MS, silencing the identical repeats
 * in between. The map is bounded so a large distinct-error keyspace can't leak.
 */
export const SAMPLE_INTERVAL_MS = 10_000;
export const SAMPLER_MAX_KEYS = 500;
const errorSampler = new Map<string, number>();

// Exported for tests: reset the module-scoped error sampler + report its size.
export function __resetErrorSampler(): void {
  errorSampler.clear();
}
export function __errorSamplerSize(): number {
  return errorSampler.size;
}

export function shouldEmitError(signature: string): boolean {
  const now = Date.now();
  const lastEmit = errorSampler.get(signature);
  if (lastEmit === undefined) {
    if (errorSampler.size >= SAMPLER_MAX_KEYS) errorSampler.clear();
    errorSampler.set(signature, now);
    return true;
  }
  if (now - lastEmit >= SAMPLE_INTERVAL_MS) {
    errorSampler.set(signature, now);
    return true;
  }
  return false;
}

/**
 * Maps a completed request to a pino level. Extracted (and exported) from the
 * pino-http config so the flood-suppression WIRING — not just the pure
 * `shouldEmitError` sampler — is unit-testable:
 *   - 5xx / errors: first occurrence of a `method path status` signature emits
 *     at `error`; identical repeats within the window drop to `silent`.
 *   - 4xx: `warn`. Everything else: `info`.
 */
export function computeLogLevel(
  req: Pick<Request, "method" | "originalUrl" | "url">,
  res: Pick<Response, "statusCode">,
  err?: Error,
): "error" | "silent" | "warn" | "info" {
  if (err || res.statusCode >= 500) {
    const url = req.originalUrl || req.url || "";
    const path = url.split("?")[0];
    const sig = `${req.method} ${path} ${res.statusCode}`;
    return shouldEmitError(sig) ? "error" : "silent";
  }
  if (res.statusCode >= 400) return "warn";
  return "info";
}

/**
 * HTTP-logger factory (Task #293). Production uses the `httpLogger`
 * singleton below; the log-hygiene regression test builds one against a
 * capture-stream logger so the assertion covers the EXACT serializer +
 * redaction configuration that ships — not a test-local copy.
 *
 * Body-hygiene contract: the `req` serializer returns a fixed allowlist
 * (`id`, `method`, `url`, `userId`) and the `res` serializer returns only
 * `statusCode`. Request/response BODIES are never serialized — on every
 * path, including 4xx/5xx and thrown-error requests. `LOG_REDACT_PATHS`
 * additionally censors `req.body`/`res.body` should a future change ever
 * reintroduce them.
 */
export function buildHttpLogger(l: pino.Logger = logger) {
  return pinoHttp({
    logger: l,
    // requestId middleware already set req.id; honor it.
    genReqId: (req) => (req as Request).id ?? "unknown",
    // Quiet successful asset/SSE noise; keep all /api at info. Error/5xx lines are
    // sampled (see shouldEmitError) so an outage can't flood identical stacks —
    // duplicates within the window are dropped to "silent".
    customLogLevel: (req, res, err) => computeLogLevel(req as Request, res, err),
    // Static asset traffic is high-volume + low-value — drop to trace.
    autoLogging: {
      ignore: (req) => {
        const url = (req as Request).originalUrl || (req as Request).url || "";
        return (
          url.startsWith("/@") || // vite
          url.startsWith("/src/") || // vite source
          url.startsWith("/node_modules/") ||
          url.endsWith(".map") ||
          url.endsWith(".ico")
        );
      },
    },
    serializers: {
      req(req: Request) {
        return {
          id: req.id,
          method: req.method,
          url: req.url,
          userId: (req as any).user?.id ?? null,
        };
      },
      res(res: Response) {
        return { statusCode: res.statusCode };
      },
    },
  });
}

export const httpLogger = buildHttpLogger();
