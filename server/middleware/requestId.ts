/**
 * Sprint #10: per-request correlation ID.
 *
 * Honors an inbound `X-Request-Id` header (load balancers, frontends,
 * downstream callers may set their own) when it looks like a sane UUID
 * or short opaque token; otherwise generates a fresh UUIDv4.
 *
 * The id is exposed in three places so it ties together log lines,
 * error responses, and the tamper-evident audit chain:
 *
 *   - `req.id`             → consumed by pino-http (auto-included in
 *                            every structured log line for the request)
 *   - `res.setHeader(...)` → echoed back so the client can include it
 *                            in a bug report
 *   - `req.requestId`      → convenience alias for route handlers that
 *                            want to stuff it into `audit_logs.details`
 *                            for forensic trace-back
 *
 * Why bound the inbound value: an attacker who controls
 * `X-Request-Id` could otherwise inject newlines/control chars into
 * structured logs (log forging) or balloon the value to bloat storage.
 */
import type { Request, Response, NextFunction } from "express";
import { randomUUID } from "node:crypto";

// `id` is required (not optional) because the middleware unconditionally
// sets it before any downstream handler runs. Keeping it non-optional
// also satisfies pino-http's `ReqId` constraint.
declare module "express-serve-static-core" {
  interface Request {
    id: string;
    requestId: string;
  }
}

const SAFE_ID = /^[A-Za-z0-9_.\-:]{8,128}$/;

export function requestId(req: Request, res: Response, next: NextFunction) {
  const inbound = req.header("x-request-id");
  const id = inbound && SAFE_ID.test(inbound) ? inbound : randomUUID();
  req.id = id;
  req.requestId = id;
  res.setHeader("X-Request-Id", id);
  next();
}
