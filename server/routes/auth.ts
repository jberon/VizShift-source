import { Router, type Request, type Response, type NextFunction } from "express";
import passport from "passport";
import { z } from "zod";
import { asyncHandler } from "../middleware/errorHandler";
import { hashPassword, requireAuth, requireRole, getEffectiveUser, isAuthBypassed } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { storage } from "../storage";
import { insertUserSchema } from "@shared/schema";
import { isOidcReady } from "../auth/oidc";
import { isSamlReady } from "../auth/saml";
import { appendAuditLog } from "../audit/chain";
import { getSessionPolicy, stampSessionLogin } from "../middleware/sessionPolicy";
import { isLocalLoginEnabled } from "../services/authSettings";

const router = Router();

// First-run bootstrap: create the very first administrator on an otherwise-
// empty install. FORCES role=admin
// and is only ever honored when zero users exist (enforced in the handler).
const bootstrapSchema = z.object({
  username: z.string().min(3, "Username must be at least 3 characters").max(50).regex(/^[a-zA-Z0-9_.-]+$/, "Username can only contain letters, numbers, underscores, dots, and hyphens"),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
  email: z.string().email("Invalid email format").optional().nullable(),
});

// Public: does this install still need its first administrator? Drives the
// in-app first-run setup wizard. Returns false the instant any user exists,
// so it can never be used to enumerate accounts or re-trigger setup.
router.get(
  "/api/auth/bootstrap-status",
  asyncHandler(async (_req: Request, res: Response) => {
    const users = await storage.getUsers();
    return res.json({ needsBootstrap: users.length === 0 });
  })
);

// Public, but self-closing: creates the first admin ONLY when the users table
// is empty. Once any account exists this returns 409 forever — the same
// fail-closed property the create-admin CLI relies on. Rate-limited by the
// /api/auth authLimiter mounted in server/index.ts; CSRF-guarded by the
// global X-Requested-With check on mutating requests.
router.post(
  "/api/auth/bootstrap",
  validate(bootstrapSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { username, password, email } = req.body;
    const hashedPassword = await hashPassword(password);
    // Atomic check-and-create under an exclusive applock: returns null if any
    // user already exists, so concurrent bootstrap requests can never mint two
    // initial admins and the endpoint stays fail-closed forever after setup.
    const user = await storage.bootstrapFirstAdmin({
      username,
      password: hashedPassword,
      email: email || null,
      department: null,
      role: "admin",
    });
    if (!user) {
      return res.status(409).json({
        error: "Setup already complete — an administrator account already exists. Sign in instead.",
      });
    }

    // Genesis of the trust chain — record the first admin in the tamper-
    // evident audit log. Non-fatal if it fails (the account is already
    // created and the operator must be able to sign in); we log and proceed.
    try {
      await appendAuditLog({
        jobId: null,
        action: "admin_created",
        details: { username: user.username, via: "first_run_wizard" },
        ipAddress: req.ip ?? null,
        userAgent: req.get("user-agent") ?? null,
        userId: user.id,
        username: user.username,
      });
    } catch (auditErr) {
      console.error("admin_created audit write failed (non-fatal):", auditErr);
    }

    req.login(
      {
        id: user.id,
        username: user.username,
        role: user.role,
        email: user.email,
        department: user.department,
        departmentAllowlist: user.departmentAllowlist,
        dataClassAllowlist: user.dataClassAllowlist,
      },
      (err) => {
        if (err) {
          return res.status(500).json({ error: "Account created, but automatic sign-in failed. Please sign in." });
        }
        stampSessionLogin(req, "local");
        return res.status(201).json({
          id: user.id,
          username: user.username,
          role: user.role,
          email: user.email,
          department: user.department,
        });
      }
    );
  })
);

// Task #279 — open self-registration (`POST /api/auth/register`) has been
// REMOVED. Accounts are now created only via first-run bootstrap (above),
// admin-issued one-time invite links (server/routes/invitations.ts), or SSO
// JIT provisioning. The allowlist entry in apiAuthGate.ts was removed in the
// same change, so any stray request to the old path fails closed (401).

router.post("/api/auth/login", asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
  // Task #292 — local-login disable toggle. Checked BEFORE credentials are
  // even looked at so a disabled form can't be bypassed with a direct POST.
  // isLocalLoginEnabled() carries its own fail-safes (env break-glass,
  // force-enable when no SSO provider is ready, fail-open on read errors).
  if (!(await isLocalLoginEnabled())) {
    return res.status(403).json({
      error: "Password sign-in is disabled on this install — use single sign-on.",
      code: "LOCAL_LOGIN_DISABLED",
    });
  }
  passport.authenticate("local", (err: Error | null, user: Express.User | false, info: { message: string } | undefined) => {
    if (err) {
      return next(err);
    }
    if (!user) {
      return res.status(401).json({ error: info?.message || "Invalid credentials" });
    }
    req.login(user, (loginErr) => {
      if (loginErr) {
        return next(loginErr);
      }
      stampSessionLogin(req, "local");
      return res.json({
        id: user.id,
        username: user.username,
        role: user.role,
        email: user.email,
        department: user.department,
      });
    });
  })(req, res, next);
}));

router.post("/api/auth/logout", (req: Request, res: Response) => {
  // Best-effort, idempotent logout. A session-store outage (e.g. SQL Server
  // unreachable) must never trap the user in a session: the cookie is ALWAYS
  // cleared and the response is always success. If the server-side destroy
  // fails, the session row may survive in the store until its natural expiry
  // — that is logged honestly server-side rather than surfaced as a 500 that
  // leaves the browser session cookie in place.
  const finish = () => {
    res.clearCookie("connect.sid");
    res.json({ message: "Logged out successfully" });
  };
  const destroySession = () => {
    if (!req.session) return finish();
    req.session.destroy((sessionErr) => {
      if (sessionErr) {
        console.warn(
          `[auth] Session destroy failed during logout (session store unreachable?) — cookie cleared anyway; the server-side session row persists until its expiry: ${sessionErr instanceof Error ? sessionErr.message : String(sessionErr)}`,
        );
      }
      finish();
    });
  };
  try {
    req.logout((err) => {
      if (err) {
        console.warn(
          `[auth] req.logout failed — continuing best-effort logout: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      destroySession();
    });
  } catch (err) {
    // e.g. passport not initialized on this request — logout stays idempotent.
    console.warn(
      `[auth] req.logout threw synchronously — continuing best-effort logout: ${err instanceof Error ? err.message : String(err)}`,
    );
    destroySession();
  }
});

router.get("/api/auth/sso-providers", asyncHandler(async (_req: Request, res: Response) => {
  // `local` reflects the Task #292 toggle (env override + DB setting +
  // no-lockout fail-safes) so Login.tsx only renders sign-in paths that
  // will actually work.
  return res.json({
    local: await isLocalLoginEnabled(),
    oidc: isOidcReady(),
    saml: isSamlReady(),
  });
}));

router.get("/api/auth/me", (req: Request, res: Response) => {
  const user = getEffectiveUser(req);
  if (!user) {
    return res.status(401).json({ error: "Not authenticated" });
  }
  const { idleMs, absoluteMs } = getSessionPolicy();
  return res.json({
    id: user.id,
    username: user.username,
    role: user.role,
    email: user.email,
    department: user.department,
    authBypassed: isAuthBypassed(),
    // Task #292 — lets the client idle-warning dialog mirror the exact
    // server-side windows (0 = that check disabled). Not secret.
    sessionPolicy: { idleMs, absoluteMs },
    // Server-side stamps for multi-tab resync: an idle tab checks these
    // (GET = read-only, never refreshes the idle clock) before forcing a
    // logout, so activity in another tab isn't thrown away. Null in
    // AUTH_DISABLED bypass mode, where no session exists.
    lastSeenAt: req.session?.lastSeenAt ?? null,
    loginAt: req.session?.loginAt ?? null,
  });
});

// Task #292 — session keep-alive. Deliberately NOT on PUBLIC_API_ALLOWLIST:
// the fail-closed /api gate (G1) requires a valid session, and the
// sessionPolicy middleware refreshes `lastSeenAt` for every authenticated
// mutating request, so by the time this handler runs the touch already
// happened. The client's activity tracker posts here every few minutes
// while the user is genuinely active (mouse/keyboard) — background query
// polling can never keep a session alive.
router.post("/api/auth/heartbeat", requireAuth, (req: Request, res: Response) => {
  const { idleMs, absoluteMs } = getSessionPolicy();
  return res.json({
    ok: true,
    idleMs,
    absoluteMs,
    // Echo the server-side stamps so the client can resync its countdown
    // (both are absent in AUTH_DISABLED bypass mode, where no session exists).
    lastSeenAt: req.session?.lastSeenAt ?? null,
    loginAt: req.session?.loginAt ?? null,
  });
});

router.get(
  "/api/auth/users",
  requireAuth,
  requireRole("admin"),
  asyncHandler(async (_req: Request, res: Response) => {
    const users = await storage.getUsers();
    return res.json(
      users.map((u) => ({
        id: u.id,
        username: u.username,
        role: u.role,
        email: u.email,
        department: u.department,
        createdAt: u.createdAt,
      }))
    );
  })
);

export default router;
