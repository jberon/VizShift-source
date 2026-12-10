import type { Request, Response, NextFunction } from "express";
import { requireAuth } from "./auth";

/**
 * Global fail-closed auth gate for the entire `/api` surface (threat_model
 * **G1 — Auth required**).
 *
 * Historically VizShift enforced authentication strictly per-route, so any
 * new `/api` handler shipped OPEN unless a developer remembered to add
 * `requireAuth`. This middleware inverts that default: every `/api/*` request
 * that is NOT on {@link PUBLIC_API_ALLOWLIST} must carry a valid session, so a
 * forgotten `requireAuth` now fails CLOSED (401) instead of leaking data.
 *
 * The allowlist below is the single canonical mirror of the "Public surfaces"
 * and "Token-authed machine endpoints" lists in `threat_model.md`. Adding a
 * route here is a deliberate security decision — it removes G1 protection for
 * that path, so the handler MUST provide its own protection (a token/HMAC
 * check, or it must be genuinely public).
 */

type AllowMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS" | "*";

export interface AllowlistEntry {
  /** HTTP method this entry applies to, or `"*"` for any method. */
  method: AllowMethod;
  /**
   * Either an EXACT full-path string (e.g. `/api/auth/login`) or a RegExp
   * tested against the full `req.path`. Regexes are used only where a path
   * component is a route param (`:id`, `:token`) and are anchored + scoped so
   * they can never match a sibling route that must stay authenticated.
   */
  match: string | RegExp;
}

export const PUBLIC_API_ALLOWLIST: AllowlistEntry[] = [
  // --- Public auth / first-run setup (server/routes/auth.ts) ---
  { method: "GET", match: "/api/auth/bootstrap-status" },
  { method: "POST", match: "/api/auth/bootstrap" },
  { method: "POST", match: "/api/auth/login" },
  { method: "POST", match: "/api/auth/logout" },
  { method: "GET", match: "/api/auth/sso-providers" },
  // /api/auth/me returns its own 401 when unauthenticated (and reports the
  // AUTH_DISABLED bypass state), so it stays public.
  { method: "GET", match: "/api/auth/me" },
  // Task #279 — one-time invite links. The recipient has no session yet, so
  // the token-status probe and the accept endpoint are public by design; the
  // handlers authenticate via the single-use invite token itself (SHA-256
  // lookup + constant-time compare, atomic single-use accept). Anchored,
  // method-scoped regexes so sibling /api/admin/invitations stays gated.
  { method: "GET", match: /^\/api\/invitations\/[^/]+\/status$/ },
  { method: "POST", match: /^\/api\/invitations\/[^/]+\/accept$/ },
  // OIDC + SAML SSO handshake (server/auth/{oidc,saml}.ts). registerRoutes
  // awaits setupAuth, so these attach BEFORE this gate in the middleware
  // stack; the allowlist entry is defense in depth so a future mount-order
  // change can't silently lock the IdP handshake out. GET for the login
  // redirect, GET/POST for the IdP callback.
  { method: "*", match: /^\/api\/auth\/(oidc|saml)\// },

  // --- Public infrastructure / status probes (no secrets) ---
  { method: "GET", match: "/api/health" },
  { method: "OPTIONS", match: "/api/health" },
  { method: "GET", match: "/api/portal-status" },
  { method: "GET", match: "/api/config" },
  { method: "GET", match: "/api/ai/status" },
  // The shared-password gate itself must be reachable pre-auth on the public
  // download portal; on-prem it is an additional factor, never a bypass.
  { method: "GET", match: "/api/gate/status" },
  { method: "POST", match: "/api/gate/unlock" },
  { method: "POST", match: "/api/gate/lock" },

  // --- AI-chat share links (Task #532) ---
  // GET-only resolve endpoints for shared chat conversations. The handler
  // (server/routes/aiChat.ts, resolveSharedTokenForRead) is the auth
  // boundary: the unguessable UUID share token selects the share, and a
  // share minted with is_public=0 STILL requires a signed-in session
  // in-handler (anonymous callers get 401 SHARE_SIGNIN_REQUIRED). Anchored
  // to exactly one token segment so the session-authed siblings — mint
  // (POST /api/chat/share, POST /api/chat/conversations/:id/share), list
  // (GET /api/chat/conversations/:id/shares) and revoke
  // (DELETE /api/chat/shares/:id) — stay gated.
  { method: "GET", match: /^\/api\/chat\/shared\/[^/]+$/ },
  { method: "GET", match: /^\/api\/shared\/chat\/[^/]+$/ },

  // --- Token-authed machine endpoints ---
  // These carry NO browser session; each handler performs its own constant-
  // time bearer-token check (WATCHER_/POSTPROCESS_/VISUAL_FIDELITY_SERVICE_
  // TOKEN) or verifies a signed one-time upload token. The gate must let them
  // through so their in-handler token check runs.
  { method: "POST", match: "/api/uploads/from-watcher" },
  { method: "POST", match: "/api/postprocess/jobs/claim" },
  { method: "POST", match: /^\/api\/postprocess\/evaluate\/[^/]+\/pbix$/ },
  { method: "POST", match: /^\/api\/postprocess\/jobs\/[^/]+\/(pbix|result|validated-pbix)$/ },
  { method: "POST", match: "/api/visual-fidelity/jobs/claim" },
  { method: "POST", match: /^\/api\/visual-fidelity\/jobs\/[^/]+\/(pbix|page|result)$/ },
  { method: "PUT", match: /^\/api\/s3-uploads\/[^/]+$/ },
  { method: "PUT", match: /^\/api\/local-uploads\/[^/]+$/ },
];

/** True when `method`+`path` matches an explicit public allowlist entry. */
export function isPublicApiRoute(method: string, path: string): boolean {
  for (const entry of PUBLIC_API_ALLOWLIST) {
    if (entry.method !== "*" && entry.method !== method) continue;
    if (typeof entry.match === "string") {
      if (entry.match === path) return true;
    } else if (entry.match.test(path)) {
      return true;
    }
  }
  return false;
}

/**
 * Express middleware. Non-`/api` paths (Vite assets, `/login`, `/metrics`)
 * pass through untouched. Allowlisted `/api` paths pass through. Everything
 * else is delegated to {@link requireAuth}, which preserves the exact 401
 * response shape and the `AUTH_DISABLED` / `PORTAL_ONLY` bypass semantics.
 *
 * The path is lowercased before both the `/api/` prefix check and the
 * allowlist match. Express routing is **case-insensitive by default** (no
 * `case sensitive routing` is set), so `GET /API/data-sources` reaches the
 * same handler as `/api/data-sources`. Without normalization, the raw-case
 * prefix check (`/API/…` does not start with `/api/`) would treat such a
 * request as a non-`/api` path and let it through un-gated — a fail-OPEN
 * bypass. Lowercasing keeps case variants of gated routes fail-CLOSED while
 * keeping case variants of allowlisted routes public (string entries are
 * lowercase; regexes use lowercase literals + `[^/]+` param captures, so a
 * lowercased path still matches).
 */
export function apiAuthGate(req: Request, res: Response, next: NextFunction): void {
  const path = req.path.toLowerCase();
  if (!path.startsWith("/api/")) {
    next();
    return;
  }
  if (isPublicApiRoute(req.method, path)) {
    next();
    return;
  }
  // Shared-portal posture (user decision 2026-08-14, superseding the
  // same-day whole-API posture): the shared password guards ONLY the
  // download endpoints (`requireGate` on the download routes — the
  // source-zip leak boundary). Portal browsing deliberately rides the
  // anonymous-admin auth bypass: the public demo shows labeled sample data
  // and visitors explore without a password wall. Do NOT re-add a
  // whole-API GATE_LOCKED branch here without a new user decision. The
  // client still treats a GATE_LOCKED 401 as "open the gate dialog", never
  // a login redirect — after this narrowing that fires only for downloads.
  requireAuth(req, res, next);
}
