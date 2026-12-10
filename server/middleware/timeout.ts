/**
 * Sprint #10: per-request timeout middleware.
 *
 * Without this, a slow upstream (Qlik Cloud import, Power BI deploy)
 * can pin an Express worker indefinitely while the client has long
 * since walked away. Under load that quietly exhausts the libuv pool
 * and the whole API stalls.
 *
 * We set a default of 30s which is plenty for any synchronous API
 * call. Long-running work (file uploads, conversion jobs) bypasses
 * the timeout because conversion runs on the worker, not in-request.
 *
 * On timeout we 503 with a clear body and log structured context, so
 * the operator sees *which* endpoint is timing out rather than a
 * generic "client closed connection" error.
 */
import type { Request, Response, NextFunction } from "express";
import { logger } from "./logger";

export interface TimeoutOptions {
  defaultMs?: number;
  /** Path prefixes that should NOT be timed out (e.g. uploads). */
  bypass?: string[];
  /**
   * Single regex applied to req.path. Lets callers exempt a *specific*
   * sub-route (e.g. /api/postprocess/jobs/:id/validated-pbix) without
   * exempting the entire prefix the route lives under.
   */
  bypassPattern?: RegExp;
}

export function requestTimeout(opts: TimeoutOptions = {}) {
  const ms = opts.defaultMs ?? 30_000;
  const bypass = opts.bypass ?? [];
  const bypassPattern = opts.bypassPattern;

  return function timeoutMiddleware(req: Request, res: Response, next: NextFunction) {
    if (bypass.some((p) => req.path.startsWith(p))) return next();
    if (bypassPattern && bypassPattern.test(req.path)) return next();

    const t = setTimeout(() => {
      if (res.headersSent) return; // already responded — nothing to do
      logger.warn(
        {
          requestId: req.id,
          method: req.method,
          path: req.path,
          timeoutMs: ms,
        },
        "request timeout — aborting",
      );
      res.status(503).json({
        error: "Request timed out on the server.",
        timeoutMs: ms,
        requestId: req.id,
      });
    }, ms);

    res.on("finish", () => clearTimeout(t));
    res.on("close", () => clearTimeout(t));
    next();
  };
}
