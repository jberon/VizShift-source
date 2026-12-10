import type { Request, Response, NextFunction } from "express";
import session from "express-session";
import MSSQLStore from "connect-mssql-v2";
import { isDbUnreachableError } from "./errorHandler";
import { loadMssqlConfig } from "../db.mssql";
import { getDbProvider } from "../db";
import { SqliteSessionStore } from "../db/sqliteSessionStore";
import { loadOrCreateLocalSessionSecret } from "../db/sqliteBoot";
import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import { scrypt, randomBytes, timingSafeEqual } from "crypto";
import { promisify } from "util";
import { storage } from "../storage";
import { getSecretSync } from "../services/secrets/provider";
import { getSessionPolicy } from "./sessionPolicy";
import type { User } from "@shared/schema";
import type { Express } from "express";

const scryptAsync = promisify(scrypt);

declare global {
  namespace Express {
    interface User {
      id: string;
      username: string;
      role: string;
      email: string | null;
      department: string | null;
      /**
       * Task #77 — ABAC allowlists. `null` = no restriction
       * (admin-equivalent). Populated from SSO claims at login;
       * persisted on the `users` row so deserializeUser sees it.
       */
      departmentAllowlist: string[] | null;
      dataClassAllowlist: ("deidentified" | "limited_dataset" | "phi")[] | null;
    }
  }
}

declare module "express-session" {
  interface SessionData {
    passport: { user: string };
    gatePassed?: boolean;
    /**
     * Task #292 — session lifetime policy stamps. Set inside every
     * `req.login` callback (passport regenerates the session on login, so
     * pre-login stamps are wiped); `server/middleware/sessionPolicy.ts`
     * lazily backfills them for sessions that predate the feature.
     */
    loginAt?: number;
    lastSeenAt?: number;
    /** How this session authenticated — the local-login disable toggle
     * requires the disabling admin to be SSO-signed-in as proof SSO works. */
    loginMethod?: "local" | "oidc" | "saml";
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const buf = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${buf.toString("hex")}.${salt}`;
}

export async function comparePasswords(supplied: string, stored: string): Promise<boolean> {
  const [hashed, salt] = stored.split(".");
  const buf = (await scryptAsync(supplied, salt, 64)) as Buffer;
  return timingSafeEqual(Buffer.from(hashed, "hex"), buf);
}

/**
 * Runs the session/passport middleware chain, but keeps the portal reachable
 * during a database outage: when the MSSQL session store (or passport's
 * user deserialization) fails with a connection-level DB error on a plain
 * browser navigation (GET/HEAD outside /api), the request continues WITHOUT a
 * session instead of 503ing. The SPA shell and static assets are already
 * public — authorization is enforced at the /api layer, which deliberately
 * keeps failing loudly (structured 503 DB_UNAVAILABLE) so XHR panels show an
 * honest retryable error while the page itself still loads.
 *
 * Rationale: on-prem SQL Server patch-reboots are routine; before this, every
 * route (including GET / and /favicon.ico) returned raw JSON 503 the moment a
 * session cookie was present, making the whole portal look dead.
 *
 * Notes:
 * - Non-DB errors are never swallowed, for any route.
 * - The /api prefix check lowercases the path first: Express routing is
 *   case-insensitive, so "/API/jobs" reaches API handlers and must get the
 *   same strict treatment (skipping session there would only make the caller
 *   LESS authenticated, but keep the semantics uniform anyway).
 * - On a tolerated failure the REST of the chain is skipped: without a loaded
 *   session there is nothing for passport to deserialize.
 *
 * Exported for tests.
 */
export function dbOutageTolerantChain(
  chain: Array<(req: Request, res: Response, next: NextFunction) => void>,
): (req: Request, res: Response, next: NextFunction) => void {
  let lastWarnAt = 0;
  return (req, res, next) => {
    const tolerant =
      (req.method === "GET" || req.method === "HEAD") &&
      !req.path.toLowerCase().startsWith("/api");
    let i = 0;
    const step = (err?: unknown): void => {
      if (err) {
        if (tolerant && err instanceof Error && isDbUnreachableError(err)) {
          const now = Date.now();
          if (now - lastWarnAt > 30_000) {
            lastWarnAt = now;
            console.warn(
              `[auth] session store unavailable (database unreachable) — serving ${req.method} ${req.path} without a session so the app shell stays up`,
            );
          }
          return next();
        }
        return next(err as Error);
      }
      const mw = chain[i++];
      if (!mw) return next();
      try {
        mw(req, res, step);
      } catch (syncErr) {
        step(syncErr);
      }
    };
    step();
  };
}

export function setupAuth(app: Express): Promise<void> {
  // Provider-matched session store. SQLite (local mode): sessions live in
  // the same embedded file as everything else — the `sessions` table ships
  // in the baseline schema and boot auto-migrate guarantees it exists
  // before the first request. MSSQL (enterprise): connect-mssql-v2 against
  // the same SQL Server; mandatory in production, while dev boot without
  // MSSQL_CONNECTION_STRING falls back to express-session's in-memory
  // MemoryStore (express-session emits its own console warning). The MSSQL
  // branch mirrors the lazy-Proxy pattern in `server/db.mssql.ts` so the
  // HTTP server can come up for static-route validation without a real
  // SQL Server endpoint. A misconfigured provider (MSSQL config present
  // but DB_PROVIDER unset) throws here — refusing to boot on ambiguity is
  // the provider contract, not a bug.
  let store: session.Store | undefined;
  if (getDbProvider() === "sqlite") {
    store = new SqliteSessionStore();
  } else try {
    const cfg = loadMssqlConfig();
    store = new MSSQLStore(
      {
        user: cfg.user,
        password: cfg.password,
        server: cfg.server,
        database: cfg.database,
        port: cfg.port,
        options: {
          encrypt: cfg.encrypt,
          trustServerCertificate: cfg.trustServerCertificate,
        },
      },
      { table: "sessions", autoRemove: true },
    );
  } catch (err) {
    // PORTAL_ONLY=true lets the Replit deployment boot as a download portal
    // (gate-protected source-zip download) without a real SQL Server. The
    // in-memory MemoryStore is single-process only — fine for the portal use
    // case where autoscale runs one container and the only session state is
    // the gate-passed flag. DB-backed routes (jobs, audit, AI history) will
    // still throw on first call — that is intentional, the portal is not the
    // running app.
    const portalOnly = process.env.PORTAL_ONLY === "true";
    if (process.env.NODE_ENV === "production" && !portalOnly) throw err;
    console.warn(
      portalOnly
        ? "[auth] PORTAL_ONLY=true — using in-memory session store. DB-backed routes will fail; only the gate-protected source download is supported."
        : "[auth] MSSQL_CONNECTION_STRING not set — falling back to in-memory session store (dev only).",
    );
  }
  const sessionMiddleware = session({
    store,
    secret: (() => {
      const secret = getSecretSync("SESSION_SECRET");
      if (secret) return secret;
      // Local (SQLite) mode zero-config: mint a persistent secret into the
      // data directory on first boot and reuse it afterwards, so sessions
      // survive restarts without any operator setup. An explicitly
      // configured SESSION_SECRET (checked above) always wins.
      if (getDbProvider() === "sqlite") {
        return loadOrCreateLocalSessionSecret();
      }
      // PORTAL_ONLY mode (Replit-hosted public download portal): the
      // session store is in-memory and only carries the gate-passed
      // flag — there's nothing to protect across restarts. Auto-mint a
      // 32-byte random secret rather than refusing to boot. Real
      // on-prem installs leave PORTAL_ONLY unset and the production
      // guard below fires.
      if (process.env.PORTAL_ONLY === "true") {
        const ephemeral = randomBytes(32).toString("hex");
        console.warn("[auth] PORTAL_ONLY=true and SESSION_SECRET unset — minted an ephemeral random secret (sessions reset on restart, which is fine for the in-memory portal store).");
        return ephemeral;
      }
      if (process.env.NODE_ENV === "production") {
        throw new Error("SESSION_SECRET environment variable is required in production");
      }
      return "vizshift-dev-secret-local";
    })(),
    resave: false,
    saveUninitialized: false,
    // Task #292 — when the idle timeout is enabled, the cookie's maxAge
    // mirrors the idle window and `rolling: true` re-sends it on every
    // response, so the browser-side cookie expiry slides with activity just
    // like the server-side check. (The cookie is a UX hint only — the
    // authoritative idle/absolute enforcement is server-side in
    // middleware/sessionPolicy.ts, which deliberately does NOT count
    // background query polling as activity.) With the idle check opted out
    // (SESSION_IDLE_TIMEOUT_MS=0) the legacy fixed 24h cookie returns.
    rolling: getSessionPolicy().idleMs > 0,
    cookie: {
      maxAge: getSessionPolicy().idleMs > 0 ? getSessionPolicy().idleMs : 24 * 60 * 60 * 1000,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
    },
  });

  // Mounted through the outage-tolerant runner (order preserved: session →
  // passport.initialize → passport.session) so a SQL Server outage cannot
  // take down the app shell — see dbOutageTolerantChain above.
  app.use(
    dbOutageTolerantChain([
      sessionMiddleware,
      passport.initialize(),
      passport.session(),
    ]),
  );

  // Sprint #9: optionally bolt on OIDC SSO. The dynamic import keeps
  // `passport-openidconnect` out of the cold-start path for installs
  // that don't use SSO. Local username/password remains available as
  // a break-glass path for incident response.
  //
  // The registration promise is captured (not fire-and-forget): callers must
  // be able to await it so SSO routes finish mounting BEFORE the /api
  // catch-all 404 in registerRoutes — otherwise configured SSO 404s forever.
  const oidcReady = (async () => {
    try {
      const { readOidcConfigFromEnv, setupOidc } = await import("../auth/oidc");
      const cfg = readOidcConfigFromEnv();
      if (cfg) await setupOidc(app, cfg);
    } catch (err) {
      console.warn(
        "OIDC setup skipped:",
        err instanceof Error ? err.message : String(err),
      );
    }
  })();

  // Sprint #11: optionally bolt on SAML 2.0 SSO as a peer to OIDC. Some
  // healthcare IdPs (older ADFS, Cerner Millennium IDS, Epic Hyperdrive)
  // expose only SAML 2.0. The dynamic import keeps `passport-saml` out of
  // the cold-start path for installs that don't use it. The SAML callback
  // is a POST binding, so express.urlencoded() must be mounted in
  // server/index.ts before routes are registered (it already is).
  const samlReady = (async () => {
    try {
      const { readSamlConfigFromEnv, setupSaml } = await import("../auth/saml");
      const cfg = readSamlConfigFromEnv();
      if (cfg) await setupSaml(app, cfg);
    } catch (err) {
      console.warn(
        "SAML setup skipped:",
        err instanceof Error ? err.message : String(err),
      );
    }
  })();

  passport.use(
    new LocalStrategy(async (username, password, done) => {
      try {
        const user = await storage.getUserByUsername(username);
        if (!user) {
          return done(null, false, { message: "Invalid username or password" });
        }
        const isValid = await comparePasswords(password, user.password);
        if (!isValid) {
          return done(null, false, { message: "Invalid username or password" });
        }
        return done(null, {
          id: user.id,
          username: user.username,
          role: user.role,
          email: user.email,
          department: user.department,
          departmentAllowlist: user.departmentAllowlist,
          dataClassAllowlist: user.dataClassAllowlist,
        });
      } catch (err) {
        return done(err);
      }
    })
  );

  passport.serializeUser((user: Express.User, done) => {
    done(null, user.id);
  });

  passport.deserializeUser(async (id: string, done) => {
    try {
      const user = await storage.getUser(id);
      if (!user) {
        return done(null, false);
      }
      done(null, {
        id: user.id,
        username: user.username,
        role: user.role,
        email: user.email,
        department: user.department,
        departmentAllowlist: user.departmentAllowlist,
        dataClassAllowlist: user.dataClassAllowlist,
      });
    } catch (err) {
      done(err);
    }
  });

  // Both SSO registrations catch internally (log-and-skip on failure), so
  // this promise never rejects; awaiting it only guarantees route-mount
  // ORDER. Callers that ignore the promise (e.g. unit tests without SSO
  // config) keep the old fire-and-forget semantics safely.
  return Promise.all([oidcReady, samlReady]).then(() => undefined);
}

/**
 * Opt-in auth bypass for the Replit-hosted demo / public portal. When
 * `AUTH_DISABLED=true` (or the broader `PORTAL_ONLY=true` portal mode is
 * set), `requireAuth`/`requireRole`/`requireMinRole` short-circuit allow
 * with a synthetic admin user. The shared-password gate on
 * `/api/download/source` is **unaffected** — `gatePassed` still has to be
 * set on the session by `POST /api/gate/unlock`. Hospital on-prem
 * deployments leave both env vars unset and keep the full G1/G2 guarantees
 * documented in `threat_model.md`.
 */
export function isAuthBypassed(): boolean {
  return (
    process.env.AUTH_DISABLED === "true" ||
    process.env.PORTAL_ONLY === "true" ||
    isLocalSingleUserMode()
  );
}

/**
 * Local single-user mode: the SQLite provider IS the mode switch. A local
 * install (one analyst, one machine, embedded DB) gets no login screen and
 * acts as a persistent synthetic admin ("local-admin") — the audit trail
 * stays fully intact, attributed to that identity (audit_logs.user_id has
 * no FK, so no users row is required). Enterprise installs run MSSQL and
 * keep the complete RBAC/SSO surface. An ambiguous provider config throws
 * inside resolveDbProvider — treat that as NOT local (fail closed to full
 * auth) and let the DB layer surface the misconfiguration loudly.
 */
export function isLocalSingleUserMode(): boolean {
  try {
    return getDbProvider() === "sqlite";
  } catch {
    return false;
  }
}

const ANONYMOUS_USER: Express.User = {
  id: "anonymous",
  username: "anonymous",
  role: "admin",
  email: null,
  department: null,
  departmentAllowlist: null,
  dataClassAllowlist: null,
};

const LOCAL_ADMIN_USER: Express.User = {
  id: "local-admin",
  username: "local-admin",
  role: "admin",
  email: null,
  department: null,
  departmentAllowlist: null,
  dataClassAllowlist: null,
};

/** Which synthetic identity a bypassed request runs as: the local admin in
 *  single-user mode (stable audit attribution), the demo-portal anonymous
 *  admin otherwise. */
function syntheticBypassUser(): Express.User {
  return isLocalSingleUserMode() ? LOCAL_ADMIN_USER : ANONYMOUS_USER;
}

export function getEffectiveUser(req: Request): Express.User | null {
  if (req.isAuthenticated() && req.user) return req.user;
  if (isAuthBypassed()) return syntheticBypassUser();
  return null;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (req.isAuthenticated()) return next();
  if (isAuthBypassed()) {
    (req as Request & { user?: Express.User }).user = syntheticBypassUser();
    return next();
  }
  res.status(401).json({ error: "Authentication required" });
}

type Role = "admin" | "analyst" | "viewer";
const ROLE_HIERARCHY: Record<Role, number> = {
  admin: 3,
  analyst: 2,
  viewer: 1,
};

export function requireRole(...allowedRoles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = getEffectiveUser(req);
    if (!user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (!req.user) (req as Request & { user?: Express.User }).user = user;
    const userRole = user.role as Role;
    if (!allowedRoles.includes(userRole)) {
      return res.status(403).json({ error: "Insufficient permissions" });
    }
    next();
  };
}

export function requireMinRole(minRole: Role) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = getEffectiveUser(req);
    if (!user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (!req.user) (req as Request & { user?: Express.User }).user = user;
    const userRole = user.role as Role;
    const userLevel = ROLE_HIERARCHY[userRole] || 0;
    const requiredLevel = ROLE_HIERARCHY[minRole] || 0;
    if (userLevel < requiredLevel) {
      return res.status(403).json({ error: "Insufficient permissions" });
    }
    next();
  };
}

/**
 * Restrict a `:userId`-scoped route to the resource owner or an admin.
 * MUST run after `requireAuth` so the effective user is resolvable. Honors the
 * `AUTH_DISABLED`/`PORTAL_ONLY` bypass via `getEffectiveUser` (which yields a
 * synthetic admin, so dev/portal mode is unaffected). Reads the target id from
 * `req.params[param]` (default `"userId"`). Prevents authenticated IDOR: a
 * non-admin cannot read or mutate another user's resource by changing the id.
 */
export function requireSelfOrAdmin(param: string = "userId") {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = getEffectiveUser(req);
    if (!user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (!req.user) (req as Request & { user?: Express.User }).user = user;
    if (user.role !== "admin" && user.id !== String(req.params[param])) {
      return res.status(403).json({ error: "Insufficient permissions" });
    }
    next();
  };
}
