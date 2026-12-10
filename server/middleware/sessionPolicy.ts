import type { Request, Response, NextFunction } from "express";
import { isPublicApiRoute } from "./apiAuthGate";

/**
 * Task #292 — healthcare-grade session lifetime policy.
 *
 * Two independent, server-side-enforced limits on every authenticated
 * session (HIPAA workstation-security baseline):
 *
 *  - **Idle timeout** (`SESSION_IDLE_TIMEOUT_MS`, default 30 min): the
 *    session dies when no *user activity* has been seen for the window.
 *    Activity is deliberately NOT "any request" — the SPA polls several
 *    endpoints every 3–5 s (Queue, NotificationBell, WorkerHealth), so an
 *    abandoned open tab would otherwise keep its session alive forever and
 *    the idle timeout would be dead code. Instead, `lastSeenAt` refreshes
 *    only on requests that are user-initiated by nature:
 *      (a) `POST /api/auth/heartbeat` — sent by the client's activity
 *          tracker (SessionTimeoutWarning) while the user is genuinely
 *          active (mouse/keyboard/touch), and
 *      (b) any state-changing (POST/PUT/PATCH/DELETE) request to a
 *          NON-public `/api` route (mutations don't fire on a timer).
 *    Read-only GETs and public probes only *check* expiry.
 *
 *  - **Absolute cap** (`SESSION_ABSOLUTE_TIMEOUT_MS`, default 12 h): the
 *    session dies this long after login regardless of activity, forcing a
 *    fresh sign-in (and a fresh IdP round-trip under SSO).
 *
 * Setting a knob to `0` disables that check. Setting BOTH to `0` is the
 * documented opt-out that restores the legacy behavior (24 h cookie, no
 * server-side expiry).
 *
 * Enforcement notes:
 *  - `loginAt` / `lastSeenAt` / `loginMethod` are stamped inside every
 *    `req.login` callback (local login, first-run bootstrap, invite accept,
 *    OIDC callback, SAML callback) because passport 0.7 regenerates the
 *    session on login — anything stamped before `req.login` is wiped. The
 *    lazy stamp below is a fallback for sessions created before this
 *    feature deployed: they get one fresh window from first sight.
 *  - On expiry we `req.logout()` (clears `req.user` AND regenerates the
 *    session row, so `req.session` stays defined for downstream handlers
 *    like the gate), then return `401 { code: SESSION_EXPIRED_* }` only for
 *    `/api` paths that are not on the public allowlist — public probes,
 *    SSO callbacks, and page loads must keep working with a stale cookie.
 *    The client's global 401 interceptor turns that 401 into a clean
 *    `/login?returnTo=…` redirect.
 *  - `AUTH_DISABLED` / `PORTAL_ONLY` dev/demo mode is unaffected: the
 *    bypass never authenticates a passport session, so
 *    `req.isAuthenticated()` is false and this middleware is a no-op.
 */

export interface SessionPolicy {
  /** Idle window in ms; 0 = idle check disabled. */
  idleMs: number;
  /** Absolute session lifetime in ms; 0 = absolute check disabled. */
  absoluteMs: number;
}

export const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
export const DEFAULT_ABSOLUTE_TIMEOUT_MS = 12 * 60 * 60 * 1000; // 12 hours

function parseTimeoutEnv(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  // 0 is the documented opt-out; anything unparsable or negative falls back
  // to the safe default rather than silently disabling a security control.
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.floor(n);
}

export function getSessionPolicy(): SessionPolicy {
  return {
    idleMs: parseTimeoutEnv(process.env.SESSION_IDLE_TIMEOUT_MS, DEFAULT_IDLE_TIMEOUT_MS),
    absoluteMs: parseTimeoutEnv(process.env.SESSION_ABSOLUTE_TIMEOUT_MS, DEFAULT_ABSOLUTE_TIMEOUT_MS),
  };
}

/**
 * Stamp the freshly-regenerated session with its policy fields. MUST be
 * called inside the `req.login` callback (passport 0.7 regenerates the
 * session on login, wiping anything stamped earlier). Call sites: local
 * login, first-run bootstrap, invite accept, OIDC callback, SAML callback.
 */
export function stampSessionLogin(req: Request, method: "local" | "oidc" | "saml"): void {
  if (!req.session) return;
  const now = Date.now();
  req.session.loginAt = now;
  req.session.lastSeenAt = now;
  req.session.loginMethod = method;
}

/** True when this request counts as user activity for the idle window. */
function isActivityRequest(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method !== "POST" && method !== "PUT" && method !== "PATCH" && method !== "DELETE") {
    return false;
  }
  const path = req.path.toLowerCase();
  if (!path.startsWith("/api/")) return false;
  // Public mutating routes (login/logout/gate/bootstrap) are excluded: they
  // either mint fresh stamps themselves or are reachable without a session.
  // The heartbeat is NOT public (fail-closed gate requires a session), so it
  // naturally qualifies here.
  return !isPublicApiRoute(method, path);
}

function expireSession(
  req: Request,
  res: Response,
  next: NextFunction,
  code: "SESSION_EXPIRED_IDLE" | "SESSION_EXPIRED_ABSOLUTE",
): void {
  const path = req.path.toLowerCase();
  const gatedApiPath = path.startsWith("/api/") && !isPublicApiRoute(req.method, path);
  const finish = () => {
    if (gatedApiPath) {
      res.status(401).json({ error: "Session expired — please sign in again.", code });
      return;
    }
    next();
  };
  try {
    // req.logout clears req.user and regenerates the session (passport 0.7),
    // so the old session row is gone but req.session stays usable downstream.
    req.logout((err) => {
      if (err) {
        console.warn(
          `[sessionPolicy] req.logout failed during ${code} — continuing best-effort: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      finish();
    });
  } catch (err) {
    console.warn(
      `[sessionPolicy] req.logout threw during ${code} — continuing best-effort: ${err instanceof Error ? err.message : String(err)}`,
    );
    finish();
  }
}

export function sessionPolicy(req: Request, res: Response, next: NextFunction): void {
  if (typeof req.isAuthenticated !== "function" || !req.isAuthenticated() || !req.session) {
    return next();
  }
  const { idleMs, absoluteMs } = getSessionPolicy();
  if (idleMs === 0 && absoluteMs === 0) return next();

  const sess = req.session;
  const now = Date.now();

  if (sess.loginAt === undefined) {
    // Session predates this feature (or a login path missed its stamp):
    // grant one fresh window from first sight rather than instantly killing
    // every session on deploy.
    sess.loginAt = now;
    sess.lastSeenAt = now;
    return next();
  }

  if (absoluteMs > 0 && now - sess.loginAt > absoluteMs) {
    return expireSession(req, res, next, "SESSION_EXPIRED_ABSOLUTE");
  }
  if (idleMs > 0 && now - (sess.lastSeenAt ?? sess.loginAt) > idleMs) {
    return expireSession(req, res, next, "SESSION_EXPIRED_IDLE");
  }

  if (isActivityRequest(req)) {
    sess.lastSeenAt = now;
  }
  return next();
}
