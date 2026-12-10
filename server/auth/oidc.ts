import { getSecretSync } from "../services/secrets/provider";

/**
 * Sprint #9 — Optional OIDC Single Sign-On.
 *
 * When `OIDC_ISSUER_URL` is set in the environment, this module registers a
 * Passport strategy named `"oidc"` and exposes login/callback handlers.
 * Local username/password login remains available as a break-glass path
 * (controlled by `LOCAL_AUTH_ENABLED`, default `true`).
 *
 * Just-in-time provisioning: on first sign-in we create a local `users`
 * row keyed by the IdP-supplied `sub`-derived username (or email). Role
 * assignment is driven by a configurable claim — typically a group/role
 * claim from Entra ID, ADFS, Okta, etc.
 *
 * Why this is a separate module:
 *  - Keeps the optional dependency (`passport-openidconnect`) out of the
 *    hot import path for installations that don't need SSO.
 *  - Lets us test the role-mapping logic in isolation.
 */
import type { Express, Request, Response, NextFunction } from "express";
import passport from "passport";
import { storage } from "../storage";
import { hashPassword } from "../middleware/auth";
import { stampSessionLogin } from "../middleware/sessionPolicy";
import { randomBytes } from "crypto";

const log = (msg: string, level: "info" | "warn" | "error" = "info") =>
  console[level === "error" ? "error" : level === "warn" ? "warn" : "log"](`[oidc] ${msg}`);

/**
 * Sanitize a user-supplied `returnTo` to prevent open-redirect.
 * Allows only same-origin relative paths starting with a single `/`,
 * and never lands the user back on `/login`.
 */
export function sanitizeReturnTo(raw: string | undefined | null): string {
  if (!raw || typeof raw !== "string") return "/";
  if (!raw.startsWith("/")) return "/";
  if (raw.startsWith("//")) return "/";
  if (raw === "/login" || raw.startsWith("/login?") || raw.startsWith("/login#") || raw.startsWith("/login/")) return "/";
  return raw;
}

/**
 * Reports whether OIDC SSO is fully configured and *would* set up
 * successfully. Catches the "partially configured" Error thrown by
 * `readOidcConfigFromEnv` so the UI never advertises a broken button.
 */
export function isOidcReady(): boolean {
  try {
    return readOidcConfigFromEnv() !== null;
  } catch {
    return false;
  }
}

export interface OidcConfig {
  issuerUrl: string;
  authorizationURL: string;
  tokenURL: string;
  userInfoURL: string;
  clientId: string;
  clientSecret: string;
  callbackURL: string;
  scope: string[];
  /** Claim name carrying group/role info from the IdP. */
  rolesClaim: string;
  /** Mapping from IdP role/group strings to VizShift roles. */
  roleMap: Record<string, "admin" | "analyst" | "viewer">;
  /** Default role when no mapped claim matches. */
  defaultRole: "admin" | "analyst" | "viewer";
}

export function readOidcConfigFromEnv(): OidcConfig | null {
  const issuerUrl = process.env.OIDC_ISSUER_URL;
  if (!issuerUrl) return null;

  const required = ["OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "OIDC_CALLBACK_URL"];
  for (const k of required) {
    // Routes through SecretsProvider sync cache so OIDC_CLIENT_SECRET
    // resolution honors Vault sourcing; falls through to env for the
    // non-secret keys (OIDC_CLIENT_ID, OIDC_CALLBACK_URL).
    if (!getSecretSync(k)) {
      throw new Error(`OIDC is partially configured: ${k} is required when OIDC_ISSUER_URL is set`);
    }
  }

  const roleMap: Record<string, "admin" | "analyst" | "viewer"> = {};
  for (const [k, v] of Object.entries(process.env)) {
    const m = k.match(/^OIDC_ROLE_MAP_(.+)$/);
    if (m && (v === "admin" || v === "analyst" || v === "viewer")) {
      roleMap[m[1]] = v;
    }
  }

  return {
    issuerUrl,
    authorizationURL: process.env.OIDC_AUTHORIZATION_URL ?? `${issuerUrl.replace(/\/$/, "")}/authorize`,
    tokenURL: process.env.OIDC_TOKEN_URL ?? `${issuerUrl.replace(/\/$/, "")}/token`,
    userInfoURL: process.env.OIDC_USERINFO_URL ?? `${issuerUrl.replace(/\/$/, "")}/userinfo`,
    clientId: process.env.OIDC_CLIENT_ID!,
    clientSecret: getSecretSync("OIDC_CLIENT_SECRET") ?? "",
    callbackURL: process.env.OIDC_CALLBACK_URL!,
    scope: (process.env.OIDC_SCOPE ?? "openid profile email").split(/\s+/).filter(Boolean),
    rolesClaim: process.env.OIDC_ROLES_CLAIM ?? "groups",
    roleMap,
    defaultRole: (process.env.OIDC_DEFAULT_ROLE as "admin" | "analyst" | "viewer") ?? "viewer",
  };
}

/**
 * Resolve a VizShift role from the IdP claim payload. Picks the *highest*
 * privilege role any matching claim entry maps to, falling back to the
 * configured default.
 */
export function resolveRoleFromClaims(
  claims: Record<string, unknown>,
  cfg: OidcConfig,
): "admin" | "analyst" | "viewer" {
  const raw = claims[cfg.rolesClaim];
  const values: string[] = Array.isArray(raw)
    ? raw.filter((x): x is string => typeof x === "string")
    : typeof raw === "string"
      ? [raw]
      : [];

  const ranked = { admin: 3, analyst: 2, viewer: 1 } as const;
  let best: "admin" | "analyst" | "viewer" | null = null;
  for (const v of values) {
    const mapped = cfg.roleMap[v];
    if (mapped && (!best || ranked[mapped] > ranked[best])) best = mapped;
  }
  return best ?? cfg.defaultRole;
}

/**
 * Task #77 — pull ABAC allowlists out of an IdP claim payload.
 *   - `OIDC_DEPARTMENT_CLAIM` / `SAML_DEPARTMENT_ATTRIBUTE` → string list.
 *   - `OIDC_DATA_CLASS_CLAIM` / `SAML_DATA_CLASS_ATTRIBUTE`  → enum list.
 * Both default to NOT being read if the env var is unset, in which case
 * the allowlist remains `null` (no restriction). An empty IdP claim
 * value (`[]` or `""`) yields an empty array — explicit deny-all.
 *
 * Admins always evaluate as `null` (handled in `scopeFromRequest`); we
 * still persist the allowlists from claims so a role downgrade in a
 * later session takes effect immediately.
 */
export function resolveScopeFromClaims(
  claims: Record<string, unknown>,
  /**
   * Task #77 — SAML attribute names are typically distinct from OIDC
   * claim names (e.g. `http://schemas.xmlsoap.org/ws/2005/05/identity/
   * claims/department`). The SAML strategy passes its own env-driven
   * keys here so SAML installs don't have to alias the OIDC names.
   */
  override?: { departmentKey?: string; dataClassKey?: string },
): {
  departmentAllowlist: string[] | null;
  dataClassAllowlist: ("deidentified" | "limited_dataset" | "phi")[] | null;
} {
  const deptClaimKey = override?.departmentKey ?? process.env.OIDC_DEPARTMENT_CLAIM;
  const dataClassClaimKey =
    override?.dataClassKey ?? process.env.OIDC_DATA_CLASS_CLAIM;

  function pull(key: string | undefined): string[] | null {
    if (!key) return null;
    const raw = claims[key];
    if (raw === undefined) return null;
    if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === "string");
    if (typeof raw === "string") {
      // Comma- or semicolon-separated lists are common in SAML.
      const parts = raw.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
      return parts;
    }
    return [];
  }

  const dept = pull(deptClaimKey);
  const dcRaw = pull(dataClassClaimKey);
  const allowedDc: Array<"deidentified" | "limited_dataset" | "phi"> = ["deidentified", "limited_dataset", "phi"];
  const dataClass = dcRaw === null
    ? null
    : (dcRaw.filter((v): v is "deidentified" | "limited_dataset" | "phi" =>
        (allowedDc as string[]).includes(v),
      ));
  return { departmentAllowlist: dept, dataClassAllowlist: dataClass };
}

/** JIT-provision (or update) a local user from an OIDC profile. */
export async function provisionUserFromOidc(
  profile: { id: string; username?: string; email?: string | null; displayName?: string },
  role: "admin" | "analyst" | "viewer",
  scope?: {
    departmentAllowlist: string[] | null;
    dataClassAllowlist: ("deidentified" | "limited_dataset" | "phi")[] | null;
  },
) {
  const username = profile.username ?? profile.email ?? `oidc:${profile.id}`;
  const existing = await storage.getUserByUsername(username);
  if (existing) {
    // Keep role in sync with current IdP claim on every login. An admin
    // removed from the IdP group is downgraded on their next sign-in;
    // a newly-promoted user is upgraded. This is the documented contract
    // (see docs/sso.md → "Removing a user").
    if (existing.role !== role) {
      log(`OIDC: role sync for ${username}: ${existing.role} → ${role}`, "info");
      await storage.updateUserRole(existing.id, role);
    }
    // Task #77 — sync ABAC allowlists on every login UNLESS an admin
    // has set a durable override (migration 0024). The override is the
    // documented break-glass for customer security to grant or
    // revoke department/data-class access without round-tripping
    // through the IdP; respecting it here is what makes the override
    // *durable* (validator round-4 finding).
    if (scope && !existing.scopeOverridden) {
      await storage.updateUserScope(existing.id, scope);
      return {
        ...existing,
        role,
        departmentAllowlist: scope.departmentAllowlist,
        dataClassAllowlist: scope.dataClassAllowlist,
      };
    }
    if (scope && existing.scopeOverridden) {
      log(
        `OIDC: scope sync SKIPPED for ${username} (admin override is set)`,
        "info",
      );
    }
    return existing.role !== role ? { ...existing, role } : existing;
  }

  // First-time login: create with a random password (never used; OIDC only).
  const randomPw = await hashPassword(randomBytes(32).toString("hex"));
  return storage.createUser({
    username,
    password: randomPw,
    email: profile.email ?? null,
    department: null,
    role,
    departmentAllowlist: scope?.departmentAllowlist ?? null,
    dataClassAllowlist: scope?.dataClassAllowlist ?? null,
  });
}

/**
 * Register the OIDC strategy on Passport and mount /api/auth/oidc routes.
 * Safe to call multiple times during process lifetime — subsequent calls
 * replace the strategy.
 *
 * The `passport-openidconnect` import is dynamic so installations without
 * SSO need not have the package available at runtime.
 */
export async function setupOidc(app: Express, cfg: OidcConfig): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Strategy: OpenIDStrategy } = await import("passport-openidconnect");

  passport.use(
    "oidc",
    new OpenIDStrategy(
      {
        issuer: cfg.issuerUrl,
        authorizationURL: cfg.authorizationURL,
        tokenURL: cfg.tokenURL,
        userInfoURL: cfg.userInfoURL,
        clientID: cfg.clientId,
        clientSecret: cfg.clientSecret,
        callbackURL: cfg.callbackURL,
        scope: cfg.scope,
        passReqToCallback: false,
      },
      async (
        _issuer: string,
        profile: { id: string; username?: string; emails?: { value: string }[]; displayName?: string; _json?: Record<string, unknown> },
        done: (err: Error | null | undefined, user?: Express.User) => void,
      ) => {
        try {
          const claims = profile._json ?? {};
          // Task #137 — fold the admin-managed DB override on top of the
          // env-driven cfg.roleMap so the latest /admin/group-role-mapping
          // edits take effect on the next sign-in without a process
          // restart. Best-effort: a load failure logs and falls back to
          // env-only resolution rather than wedging the SSO callback.
          let mergedCfg = cfg;
          try {
            const { loadMergedRoleMap } = await import("../services/groupRoleMappingSettings");
            const merged = await loadMergedRoleMap();
            mergedCfg = { ...cfg, roleMap: merged.map, defaultRole: merged.defaultRole };
          } catch (mergeErr) {
            log(
              `group-role-mapping merge failed; falling back to env-only: ${String(mergeErr)}`,
              "warn",
            );
          }
          const role = resolveRoleFromClaims(claims, mergedCfg);
          const scope = resolveScopeFromClaims(claims);
          const email = profile.emails?.[0]?.value ?? null;
          const user = await provisionUserFromOidc(
            { id: profile.id, username: profile.username, email, displayName: profile.displayName },
            role,
            scope,
          );
          done(null, {
            id: user.id,
            username: user.username,
            role: user.role,
            email: user.email,
            department: user.department,
            departmentAllowlist: (user as Express.User).departmentAllowlist ?? scope.departmentAllowlist,
            dataClassAllowlist: (user as Express.User).dataClassAllowlist ?? scope.dataClassAllowlist,
          });
        } catch (err) {
          done(err instanceof Error ? err : new Error(String(err)));
        }
      },
    ),
  );

  // Initiate — stash a sanitized returnTo on the session so the callback
  // can land the user on their intended page. We do not pass it as an
  // OIDC `state` parameter because the strategy already uses `state` for
  // CSRF protection.
  app.get("/api/auth/oidc/login", (req: Request, res: Response, next: NextFunction) => {
    if (req.session) {
      (req.session as unknown as { ssoReturnTo?: string }).ssoReturnTo = sanitizeReturnTo(
        typeof req.query.returnTo === "string" ? req.query.returnTo : undefined,
      );
    }
    return passport.authenticate("oidc")(req, res, next);
  });

  // Callback
  app.get(
    "/api/auth/oidc/callback",
    (req: Request, res: Response, next: NextFunction) => {
      passport.authenticate("oidc", (err: Error | null, user: Express.User | false) => {
        if (err) return next(err);
        if (!user) return res.redirect("/login?sso_error=1");
        req.login(user, (loginErr) => {
          if (loginErr) return next(loginErr);
          stampSessionLogin(req, "oidc");
          const session = req.session as unknown as { ssoReturnTo?: string } | undefined;
          const returnTo = sanitizeReturnTo(session?.ssoReturnTo);
          if (session) delete session.ssoReturnTo;
          res.redirect(returnTo);
        });
      })(req, res, next);
    },
  );

  log(`OIDC SSO enabled (issuer=${cfg.issuerUrl})`, "info");
}
