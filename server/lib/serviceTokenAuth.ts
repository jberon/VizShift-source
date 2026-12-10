/**
 * Guarded reader for the `Authorization: Bearer <token>` header used
 * by the sidecar service-token routes (postprocess + visual-fidelity).
 *
 * Pre-Task #116 each route called `req.get("authorization") || ""`
 * directly. If a future caller (test harness, internal dispatcher,
 * framework upgrade) ever passed a partial request object without
 * `.get`, the route would throw a TypeError and surface as an opaque
 * 500 to the sidecar — which then has no clear failure signal to act
 * on and may retry indefinitely.
 *
 * This helper routes the read through `safeReqHeader` (which is
 * already guarded against missing/throwing `.get`) and folds the
 * constant-time compare in one place so both sidecar routes share
 * a single tested path.
 */
import type { Request } from "express";
import { timingSafeEqual } from "crypto";
import { safeReqHeader } from "./reqContext";

export const SERVICE_TOKEN_MIN_LEN = 32;

/**
 * Extracts a bearer token from a guarded `safeReqHeader` read.
 * Returns `null` for any malformed / missing header instead of
 * throwing — callers map `null` → 401.
 */
export function extractBearerToken(req: Request): string | null {
  const header = safeReqHeader(req, "authorization");
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/.exec(header);
  if (!m) return null;
  const supplied = m[1].trim();
  return supplied.length > 0 ? supplied : null;
}

/**
 * Constant-time compare of the request's bearer token against the
 * expected service-token value. Returns `false` when:
 *   - the expected token is unset or shorter than `SERVICE_TOKEN_MIN_LEN`
 *   - the request has no usable Authorization header (incl. a bare
 *     request object with no `.get`)
 *   - the supplied token is the wrong length (length leak prevention)
 *   - the bytes differ
 */
export function checkServiceBearer(
  req: Request,
  expected: string | undefined,
): boolean {
  if (!expected || expected.length < SERVICE_TOKEN_MIN_LEN) return false;
  const supplied = extractBearerToken(req);
  if (!supplied) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Guarded `Content-Length` reader. Returns:
 *   - `{ ok: true, value: number }` on a non-negative integer
 *   - `{ ok: true, value: 0 }` when the header is absent (callers
 *     that need the body length will fall back to streaming the
 *     payload and counting bytes).
 *   - `{ ok: false, code: "INVALID_CONTENT_LENGTH" }` on a malformed
 *     header (non-numeric, fractional, negative).
 *
 * Routes use this to short-circuit oversize uploads before opening
 * the stream, while still surfacing a typed 400 instead of an opaque
 * 500 if a caller sends `Content-Length: not-a-number`.
 */
export type ContentLengthResult =
  | { ok: true; value: number }
  | { ok: false; code: "INVALID_CONTENT_LENGTH"; error: string };

export function parseContentLength(req: Request): ContentLengthResult {
  const raw = safeReqHeader(req, "content-length");
  if (!raw) return { ok: true, value: 0 };
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    return {
      ok: false,
      code: "INVALID_CONTENT_LENGTH",
      error: "invalid Content-Length header (expected non-negative integer)",
    };
  }
  return { ok: true, value: parsed };
}
