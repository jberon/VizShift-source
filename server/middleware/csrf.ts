import type { Request, Response, NextFunction } from "express";
import { logger } from "./logger";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Routes that authenticate via a single-use HMAC-signed URL token instead of
// the session cookie. CSRF does not apply (no ambient cookie auth involved)
// and clients (including Uppy and arbitrary HTTP PUTs to a presigned URL)
// cannot be expected to send the X-Requested-With header.
// `/api/auth/saml/callback` is the SAML 2.0 ACS endpoint. The IdP performs
// an HTTP-POST binding with a form-encoded SAMLResponse from the user's
// browser; it cannot send X-Requested-With and the request never carries
// our session cookie at the moment of the assertion. Anti-replay is
// handled by passport-saml (signed assertion + InResponseTo validation),
// not by CSRF — see docs/sso.md.
const CSRF_EXEMPT_PREFIXES = ["/api/local-uploads/", "/api/auth/saml/callback"];

/**
 * Same-origin lock (Task #250) — defense-in-depth alongside the
 * X-Requested-With custom-header check below.
 *
 * Why the custom-header check is already sound: the app mounts NO CORS
 * middleware anywhere (helmet only; the sole `Access-Control-Allow-Origin`
 * in the codebase is `*` on the credential-less public GET `/api/health`).
 * A browser therefore cannot read cross-origin authenticated responses,
 * and a cross-origin request carrying our custom `X-Requested-With` header
 * would first trigger a CORS preflight that the app never grants — so the
 * custom-header check is an effective CSRF defense on its own. "CORS is
 * locked to same-origin" is thus a property of *absence* (no permissive
 * CORS is ever configured), verified by the tests below.
 *
 * As belt-and-suspenders we ALSO reject any state-changing request whose
 * `Origin` header is present and cross-origin. This layer is *fail-open on
 * ambiguity*: when `Origin` is absent (server-to-server callers, older
 * clients), is the opaque literal `null`, or the request host can't be
 * determined, we fall through to the X-Requested-With gate rather than
 * risk 403-ing legitimate traffic behind a proxy. If a proxy misconfig
 * mis-sets Host/X-Forwarded-Host, operators can disable this layer with
 * `CSRF_ORIGIN_CHECK=off` (the X-Requested-With gate still stands).
 */
function originCheckEnabled(): boolean {
  return (process.env.CSRF_ORIGIN_CHECK ?? "on").trim().toLowerCase() !== "off";
}

/** Public hostname of the request as seen by the browser. Prefers
 *  X-Forwarded-Host (set by the reverse proxy; `trust proxy` is on) and
 *  falls back to the Host header. Port-stripped so an nginx upstream on a
 *  different port still matches. Returns null when undeterminable. */
function requestHostname(req: Request): string | null {
  const raw = req.headers["x-forwarded-host"] ?? req.headers.host;
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (!first || typeof first !== "string") return null;
  // X-Forwarded-Host may be a comma-separated hop list; take the first.
  const host = first.split(",")[0].trim().toLowerCase();
  if (!host) return null;
  return host.split(":")[0];
}

/** True only when the Origin can be POSITIVELY determined to be
 *  cross-origin. Any uncertainty returns false (fail open). */
function isCrossOrigin(originHeader: string, req: Request): boolean {
  let originHostname: string;
  try {
    originHostname = new URL(originHeader).hostname.toLowerCase();
  } catch {
    return false; // unparseable / "null" opaque origin — fail open
  }
  if (!originHostname) return false;
  const reqHostname = requestHostname(req);
  if (!reqHostname) return false; // can't determine host — fail open
  return originHostname !== reqHostname;
}

export function csrfProtection(req: Request, res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  const path = (req.baseUrl || "") + (req.path || "");
  for (const prefix of CSRF_EXEMPT_PREFIXES) {
    if (path.startsWith(prefix)) {
      return next();
    }
  }

  // Defense-in-depth same-origin lock. Runs AFTER the exempt loop so the
  // SAML ACS — a legitimate cross-origin browser POST from the IdP — is
  // never rejected here.
  const originHeader = req.headers.origin;
  if (
    originCheckEnabled() &&
    typeof originHeader === "string" &&
    originHeader.length > 0 &&
    isCrossOrigin(originHeader, req)
  ) {
    logger.warn(
      {
        event: "csrf_cross_origin_rejected",
        origin: originHeader,
        host: requestHostname(req),
        path,
        method: req.method,
      },
      "Rejected cross-origin state-changing request",
    );
    return res.status(403).json({ error: "Cross-origin request rejected" });
  }

  const requestedWith = req.headers["x-requested-with"];
  if (requestedWith === "XMLHttpRequest") {
    return next();
  }

  res.status(403).json({ error: "CSRF validation failed" });
}
