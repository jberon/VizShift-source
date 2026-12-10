import { getSecretSync } from "../services/secrets/provider";

/**
 * Sprint #11 — Optional SAML 2.0 Single Sign-On.
 *
 * Sibling of `oidc.ts`. When `SAML_ENTRY_POINT` is set in the environment,
 * this module registers a Passport strategy named `"saml"` and exposes
 * login/callback handlers at `/api/auth/saml/login` and
 * `/api/auth/saml/callback` (POST, IdP-initiated form-POST binding).
 *
 * Why a separate module from OIDC:
 *  - Some healthcare IdPs (older ADFS, Cerner Millennium IDS, Epic
 *    Hyperdrive) expose only SAML 2.0; OIDC is not always offered.
 *  - Different protocol, different config surface (entityId, signing cert,
 *    metadata URL), different binding (POST vs redirect).
 *  - Lets ops enable one or the other (or both) without a code change.
 *
 * Role mapping & JIT provisioning re-use the OIDC helpers
 * (`resolveRoleFromClaims`, `provisionUserFromOidc`) so behavior is
 * identical across the two protocols and the audited contract documented
 * in docs/sso.md ("Removing a user") holds for both.
 */
import type { Express, Request, Response, NextFunction } from "express";
import passport from "passport";
import {
  resolveRoleFromClaims,
  resolveScopeFromClaims,
  provisionUserFromOidc,
  sanitizeReturnTo,
  type OidcConfig,
} from "./oidc";
import { PostgresSamlCacheProvider } from "./samlCacheProvider";
import { stampSessionLogin } from "../middleware/sessionPolicy";

const log = (msg: string, level: "info" | "warn" | "error" = "info") =>
  console[level === "error" ? "error" : level === "warn" ? "warn" : "log"](`[saml] ${msg}`);

/**
 * Reports whether SAML SSO is fully configured. Catches the "partially
 * configured" Error from `readSamlConfigFromEnv` so the UI never
 * advertises a broken button.
 */
export function isSamlReady(): boolean {
  try {
    return readSamlConfigFromEnv() !== null;
  } catch {
    return false;
  }
}

export interface SamlConfig {
  /** IdP SSO URL (where we POST/redirect the AuthnRequest). */
  entryPoint: string;
  /** Our SP entity ID (audience the IdP asserts to). */
  issuer: string;
  /** ACS URL — must match what's registered with the IdP. */
  callbackUrl: string;
  /** IdP signing certificate (PEM, base64 inside BEGIN/END or raw base64). */
  idpCert: string;
  /** Optional SP private key for signed AuthnRequests / encrypted assertions. */
  privateKey?: string;
  /** Optional SP certificate (matching `privateKey`) for assertion encryption. */
  decryptionPvk?: string;
  /** Attribute name carrying group/role info from the IdP. */
  rolesAttribute: string;
  /** Mapping from IdP group strings to VizShift roles. */
  roleMap: Record<string, "admin" | "analyst" | "viewer">;
  /** Default role when no mapped attribute matches. */
  defaultRole: "admin" | "analyst" | "viewer";
  /** Signature algorithm — defaults to sha256 (sha1 is rejected by modern IdPs). */
  signatureAlgorithm: "sha256" | "sha512";
  /** Whether to require signed assertions from the IdP (default true). */
  wantAssertionsSigned: boolean;
}

export function readSamlConfigFromEnv(): SamlConfig | null {
  const entryPoint = process.env.SAML_ENTRY_POINT;
  if (!entryPoint) return null;

  const required = ["SAML_ISSUER", "SAML_CALLBACK_URL", "SAML_IDP_CERT"];
  for (const k of required) {
    // Routes through SecretsProvider sync cache (falls through to env
    // for non-managed keys). Keeps the guard test happy and makes any
    // future SAML_* secret addition pick up Vault sourcing for free.
    if (!getSecretSync(k)) {
      throw new Error(`SAML is partially configured: ${k} is required when SAML_ENTRY_POINT is set`);
    }
  }

  const roleMap: Record<string, "admin" | "analyst" | "viewer"> = {};
  for (const [k, v] of Object.entries(process.env)) {
    const m = k.match(/^SAML_ROLE_MAP_(.+)$/);
    if (m && (v === "admin" || v === "analyst" || v === "viewer")) {
      roleMap[m[1]] = v;
    }
  }

  const sigAlg = process.env.SAML_SIGNATURE_ALGORITHM === "sha512" ? "sha512" : "sha256";
  const wantAssertionsSigned =
    (process.env.SAML_WANT_ASSERTIONS_SIGNED ?? "true").toLowerCase() !== "false";

  return {
    entryPoint,
    issuer: process.env.SAML_ISSUER!,
    callbackUrl: process.env.SAML_CALLBACK_URL!,
    idpCert: process.env.SAML_IDP_CERT!,
    privateKey: getSecretSync("SAML_PRIVATE_KEY") ?? undefined,
    decryptionPvk: getSecretSync("SAML_DECRYPTION_PVK") ?? undefined,
    rolesAttribute: process.env.SAML_ROLES_ATTRIBUTE ?? "groups",
    roleMap,
    defaultRole: (process.env.SAML_DEFAULT_ROLE as "admin" | "analyst" | "viewer") ?? "viewer",
    signatureAlgorithm: sigAlg,
    wantAssertionsSigned,
  };
}

/**
 * Normalize a SAML profile into the same `{claims}` shape OIDC produces so
 * we can reuse `resolveRoleFromClaims`. SAML attributes can be a single
 * string or an array; passport-saml gives us either depending on the IdP,
 * so we coerce to an array consistently before lookup.
 */
export function samlProfileToClaims(profile: Record<string, unknown>, attrName: string): Record<string, unknown> {
  // passport-saml puts attributes either at the top level or under
  // `attributes`. Some IdPs (Entra ID) use the long-form claim URI as the
  // key (e.g. "http://schemas.microsoft.com/ws/2008/06/identity/claims/role").
  // We honor whichever form is present.
  const attrs = (profile.attributes && typeof profile.attributes === "object")
    ? (profile.attributes as Record<string, unknown>)
    : profile;
  const raw = attrs[attrName];
  if (raw === undefined || raw === null) return {};
  return { [attrName]: raw };
}

export function samlConfigToOidcShape(cfg: SamlConfig): Pick<OidcConfig, "rolesClaim" | "roleMap" | "defaultRole"> {
  return {
    rolesClaim: cfg.rolesAttribute,
    roleMap: cfg.roleMap,
    defaultRole: cfg.defaultRole,
  };
}

/**
 * Register the SAML strategy on Passport and mount /api/auth/saml routes.
 * The `@node-saml/passport-saml` import is dynamic so installations without
 * SAML need not have the package available at runtime.
 *
 * Security note (2026-05-07 sweep): migrated from `passport-saml@3.x` (no
 * upstream fix for the Node-SAML signature-verification CVE) to the
 * maintained `@node-saml/passport-saml@^5` track which has the patch. The
 * production CVE guard from the prior sweep is no longer required.
 */
export async function setupSaml(app: Express, cfg: SamlConfig): Promise<void> {
  // The @node-saml/passport-saml type definitions are too strict for our
  // use (the verify callback's profile shape varies by IdP). We import as
  // `any` at the dynamic-import boundary — the callback below is fully
  // validated at runtime and the config schema is covered by
  // server/auth/saml.test.ts.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const samlMod: any = await import("@node-saml/passport-saml");
  const SamlStrategy = samlMod.Strategy;

  // Sprint #13: Postgres-backed CacheProvider so multi-instance deployments
  // no longer require LB sticky sessions for SAML. Any node can validate an
  // InResponseTo issued by any other node because the cache is shared.
  // See server/auth/samlCacheProvider.ts and docs/sso.md.
  const cacheProvider = new PostgresSamlCacheProvider({
    keyExpirationPeriodMs: 8 * 60 * 60 * 1000, // 8h, matches default
  });

  const samlOptions = {
    entryPoint: cfg.entryPoint,
    issuer: cfg.issuer,
    callbackUrl: cfg.callbackUrl,
    // @node-saml/node-saml v5 renamed `cert` → `idpCert`. We pass the same
    // value either way for back-compat with mocks/older versions.
    idpCert: cfg.idpCert,
    cert: cfg.idpCert,
    privateKey: cfg.privateKey,
    decryptionPvk: cfg.decryptionPvk,
    signatureAlgorithm: cfg.signatureAlgorithm,
    wantAssertionsSigned: cfg.wantAssertionsSigned,
    // Always validate InResponseTo to prevent replay. Backed by a shared
    // Postgres cache (Sprint #13) so multi-instance deployments work
    // without sticky sessions. v5 prefers the ValidateInResponseTo enum
    // but accepts the string form too; we resolve to the enum value when
    // available so the runtime contract is unambiguous.
    validateInResponseTo: samlMod.ValidateInResponseTo?.always ?? "always",
    requestIdExpirationPeriodMs: 8 * 60 * 60 * 1000,
    cacheProvider,
    passReqToCallback: false,
  };

  passport.use(
    "saml",
    new SamlStrategy(
      samlOptions,
      async (
        profile: Record<string, unknown> | null,
        done: (err: Error | null | undefined, user?: Express.User) => void,
      ) => {
        try {
          if (!profile) return done(new Error("SAML returned an empty profile"));
          const claims = samlProfileToClaims(profile, cfg.rolesAttribute);
          // Task #137 — fold the admin-managed DB override on top of the
          // env-driven cfg.roleMap. Best-effort: failure falls back to
          // env-only so an outage of the settings store cannot wedge SSO.
          let oidcShapeCfg = samlConfigToOidcShape(cfg) as OidcConfig;
          try {
            const { loadMergedRoleMap } = await import("../services/groupRoleMappingSettings");
            const merged = await loadMergedRoleMap();
            oidcShapeCfg = { ...oidcShapeCfg, roleMap: merged.map, defaultRole: merged.defaultRole };
          } catch (mergeErr) {
            log(
              `group-role-mapping merge failed; falling back to env-only: ${String(mergeErr)}`,
              "warn",
            );
          }
          const role = resolveRoleFromClaims(claims, oidcShapeCfg);
          const nameId = String(profile.nameID ?? profile.nameId ?? "");
          const email =
            (typeof profile.email === "string" && profile.email) ||
            (typeof profile.mail === "string" && profile.mail) ||
            (nameId.includes("@") ? nameId : null);
          const username =
            (typeof profile.username === "string" && profile.username) ||
            email ||
            (nameId ? `saml:${nameId}` : null);
          if (!username) return done(new Error("SAML profile missing nameID/email/username"));
          const displayName =
            (typeof profile.displayName === "string" && profile.displayName) ||
            (typeof profile.cn === "string" && profile.cn) ||
            undefined;

          // Task #77 — pull ABAC allowlists from SAML attributes. We
          // reuse the OIDC claim helper after re-pivoting the SAML
          // attribute bag through `samlProfileToClaims` for each
          // configured attribute name. Falls back to env-driven
          // defaults; the helper returns `null` allowlists when the
          // configured env keys are unset.
          const attrs = (profile.attributes && typeof profile.attributes === "object")
            ? (profile.attributes as Record<string, unknown>)
            : profile;
          // Task #77 — honor SAML-specific attribute env vars first;
          // fall back to the OIDC names so an org that uses identical
          // claim names across both protocols only configures once.
          const scope = resolveScopeFromClaims(attrs, {
            departmentKey:
              process.env.SAML_DEPARTMENT_ATTRIBUTE ?? process.env.OIDC_DEPARTMENT_CLAIM,
            dataClassKey:
              process.env.SAML_DATA_CLASS_ATTRIBUTE ?? process.env.OIDC_DATA_CLASS_CLAIM,
          });
          const user = await provisionUserFromOidc(
            { id: nameId || username, username, email, displayName },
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

  // Initiate (SP-initiated, redirect binding). We pass the sanitized
  // returnTo as SAML RelayState — the IdP echoes it back on the ACS POST.
  app.get("/api/auth/saml/login", (req: Request, res: Response, next: NextFunction) => {
    const relayState = sanitizeReturnTo(
      typeof req.query.returnTo === "string" ? req.query.returnTo : undefined,
    );
    return passport.authenticate("saml", { additionalParams: { RelayState: relayState } } as never)(
      req,
      res,
      next,
    );
  });

  // ACS — POST binding (the IdP form-posts the SAMLResponse here).
  // We accept urlencoded form bodies. The route registration in
  // server/middleware/auth.ts ensures express.urlencoded() is mounted.
  app.post(
    "/api/auth/saml/callback",
    (req: Request, res: Response, next: NextFunction) => {
      passport.authenticate("saml", (err: Error | null, user: Express.User | false) => {
        if (err) {
          log(`SAML callback error: ${err.message}`, "error");
          return res.redirect("/login?sso_error=1");
        }
        if (!user) return res.redirect("/login?sso_error=1");
        req.login(user, (loginErr) => {
          if (loginErr) return next(loginErr);
          stampSessionLogin(req, "saml");
          const relayState =
            (typeof req.body?.RelayState === "string" && req.body.RelayState) ||
            (typeof req.query.RelayState === "string" && req.query.RelayState) ||
            undefined;
          res.redirect(sanitizeReturnTo(relayState));
        });
      })(req, res, next);
    },
  );

  log(`SAML SSO enabled (entryPoint=${cfg.entryPoint}, issuer=${cfg.issuer})`, "info");
}
