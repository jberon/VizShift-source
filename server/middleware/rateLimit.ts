/**
 * Sprint #10: per-IP rate limiting with stricter buckets on auth + admin.
 *
 * Three named limiters, intentionally separate so one noisy endpoint
 * (e.g. a chatty job-poller) cannot starve another (e.g. an SSO login
 * attempt):
 *
 *   - `globalLimiter`  — wide guardrail: any /api path
 *   - `authLimiter`    — narrow + slower: /api/auth/* and /api/login
 *   - `adminLimiter`   — narrow + slower: /api/admin/*
 *
 * Defaults are tuned for the on-prem footprint (one app instance, ~50
 * concurrent migration users, polling UI ~1 req/sec). They are
 * **environment-tunable** so an integrator can loosen them for a load
 * test or tighten them after seeing real traffic — see
 * `docs/production-readiness.md` for the env table.
 *
 * IP attribution honors `X-Forwarded-For` because the deployment sits
 * behind a reverse proxy (nginx, F5). `app.set("trust proxy", 1)` is
 * configured in `server/index.ts`; here we use express-rate-limit's
 * default `keyGenerator` which respects that setting.
 *
 * Rate-limit *responses* (HTTP 429) are themselves audited so a
 * sustained attack leaves a forensic trail in the hash chain.
 */
import rateLimit, { type Options } from "express-rate-limit";
import { logger } from "./logger";
import { safeReqIp } from "../lib/reqContext";

function intEnv(name: string, def: number): number {
  const raw = process.env[name];
  if (!raw) return def;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : def;
}

/**
 * Build the shared option block, binding the bucket name into the handler
 * closure rather than smuggling it through the options object.
 *
 * Sprint #11 fix: a previous version stored the name as `_bucketName` on
 * the options object and read it back via `(options as any)._bucketName`.
 * `express-rate-limit` v7 enforces a strict allow-list and threw
 * `ERR_ERL_UNKNOWN_OPTION` at module load, polluting boot logs and
 * test runs. Closure-binding eliminates the unknown option without
 * losing the structured-log field.
 */
function makeBaseOpts(bucket: string): Partial<Options> {
  return {
    standardHeaders: "draft-7",
    legacyHeaders: false,
    // Skip OPTIONS preflights — a misconfigured CORS client can otherwise
    // burn its quota before the real request lands.
    skip: (req) => req.method === "OPTIONS",
    handler: (req, res, _next, options) => {
      logger.warn(
        {
          ip: safeReqIp(req),
          path: req.path,
          userId: (req as any).user?.id ?? null,
          limit: options.max,
          windowMs: options.windowMs,
          bucket,
        },
        "rate limit exceeded",
      );
      res.status(options.statusCode).json({
        error: "Too many requests, please slow down.",
        retryAfterSeconds: Math.ceil(options.windowMs / 1000),
      });
    },
  };
}

export const globalLimiter = rateLimit({
  ...makeBaseOpts("global"),
  windowMs: intEnv("RATE_LIMIT_GLOBAL_WINDOW_MS", 60_000),
  max: intEnv("RATE_LIMIT_GLOBAL_MAX", 600), // 10/sec average per IP
});

export const authLimiter = rateLimit({
  ...makeBaseOpts("auth"),
  windowMs: intEnv("RATE_LIMIT_AUTH_WINDOW_MS", 15 * 60_000),
  max: intEnv("RATE_LIMIT_AUTH_MAX", 20), // 20 login attempts per 15min per IP
  // Don't count successful logins toward the bucket — only failures
  // should burn quota, otherwise legitimate users get locked out.
  skipSuccessfulRequests: true,
});

export const adminLimiter = rateLimit({
  ...makeBaseOpts("admin"),
  windowMs: intEnv("RATE_LIMIT_ADMIN_WINDOW_MS", 60_000),
  max: intEnv("RATE_LIMIT_ADMIN_MAX", 60), // 1/sec — chain verify + force ops are deliberate
});

/**
 * AI chat limiter — much stricter than the global limiter because
 * each request burns OpenAI tokens (cost) and CPU on the streaming
 * upstream. The shared-password gate (`requireGate`) is the primary
 * defense against unauthorized calls; this limiter is the
 * defense-in-depth bound on cost if the password leaks.
 *
 * 30 req/min/IP at default — generous enough for a power user typing
 * follow-ups but caps the OpenAI bill at a predictable max even under
 * a token-burner attack from a single egress IP.
 */
export const aiLimiter = rateLimit({
  ...makeBaseOpts("ai"),
  windowMs: intEnv("RATE_LIMIT_AI_WINDOW_MS", 60_000),
  max: intEnv("RATE_LIMIT_AI_MAX", 30),
});
