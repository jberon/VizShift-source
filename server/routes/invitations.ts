/**
 * Task #279 — admin-managed one-time invite links.
 *
 * Replaces open self-registration (`POST /api/auth/register`, removed): the
 * only ways to get an account are first-run bootstrap, an admin invite, or
 * SSO JIT provisioning.
 *
 * Security model:
 *   • The raw token is ≥32 random bytes (hex) generated server-side and
 *     returned exactly ONCE to the creating admin as a full URL. Only the
 *     SHA-256 hash is persisted, so a DB leak cannot resurrect live links.
 *   • Lookup is by hash (indexed, unique) followed by a constant-time
 *     `timingSafeEqual` re-compare as defense in depth.
 *   • Accept is atomic (transaction + exclusive applock in the storage
 *     layer) — a double-submit or an accept racing a revoke can never mint
 *     two accounts from one link.
 *   • The public status probe exposes only status/role/email/department —
 *     never who created the invite.
 *   • Every lifecycle event lands in the tamper-evident audit chain
 *     (`user_invited` / `user_invite_accepted` / `user_invite_revoked`).
 */
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/errorHandler";
import { hashPassword, requireAuth, requireRole } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { storage } from "../storage";
import { appendAuditLog } from "../audit/chain";
import { stampSessionLogin } from "../middleware/sessionPolicy";
import { getClientInfo } from "./clientInfo";

const INVITE_TTL_DAYS = 7;
/** 32 random bytes → 64 hex chars. */
const TOKEN_BYTES = 32;

const createInviteBody = z.object({
  role: z.enum(["viewer", "analyst", "admin"]),
  email: z.string().email("Invalid email format").max(255).optional().nullable(),
  department: z.string().max(100).optional().nullable(),
});

// Same username/password rules as first-run bootstrap (and the old register).
const acceptInviteBody = z.object({
  username: z
    .string()
    .min(3, "Username must be at least 3 characters")
    .max(50)
    .regex(/^[a-zA-Z0-9_.-]+$/, "Username can only contain letters, numbers, underscores, dots, and hyphens"),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

function sha256Hex(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `invited_by_user_id` / audit `user_id` are UNIQUEIDENTIFIER columns. Under
 * the `AUTH_DISABLED`/`PORTAL_ONLY` bypass the synthetic user id is the string
 * "anonymous" — not a GUID — so persist NULL for the id (the username string
 * still records who acted).
 */
function guidOrNull(id: string | null | undefined): string | null {
  return id && GUID_RE.test(id) ? id : null;
}

/**
 * Resolve the invite record for a raw token. DB lookup is by SHA-256 hash
 * (unique index); the extra `timingSafeEqual` re-compare is defense in depth
 * so the code path cost does not vary with prefix-match length even if the
 * lookup strategy ever changes.
 */
async function findInviteByRawToken(rawToken: string) {
  if (!/^[a-f0-9]{64}$/i.test(rawToken)) return undefined;
  const hash = sha256Hex(rawToken);
  const invite = await storage.getUserInvitationByTokenHash(hash);
  if (!invite) return undefined;
  const a = Buffer.from(hash, "hex");
  const b = Buffer.from(invite.tokenHash, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return undefined;
  return invite;
}

/**
 * FAIL-CLOSED audit write: invite lifecycle events are part of the task's
 * security contract, so an audit-chain failure propagates (asyncHandler →
 * 500) rather than letting the operation report success without a recorded
 * audit row. Callers order this so a failure aborts the response.
 */
async function writeInviteAudit(req: Request, entry: {
  action: "user_invited" | "user_invite_accepted" | "user_invite_revoked";
  details: Record<string, unknown>;
  userId: string | null;
  username: string | null;
}): Promise<void> {
  const clientInfo = getClientInfo(req);
  await appendAuditLog({
    jobId: null,
    action: entry.action,
    details: entry.details,
    ipAddress: clientInfo.ipAddress,
    userAgent: clientInfo.userAgent,
    userId: entry.userId,
    username: entry.username,
  });
}

function inviteToJson(invite: {
  id: string;
  role: string;
  email: string | null;
  department: string | null;
  invitedByUsername: string | null;
  createdAt: Date;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  status: string;
}) {
  return {
    id: invite.id,
    role: invite.role,
    email: invite.email,
    department: invite.department,
    invitedByUsername: invite.invitedByUsername,
    createdAt: invite.createdAt,
    expiresAt: invite.expiresAt,
    acceptedAt: invite.acceptedAt,
    revokedAt: invite.revokedAt,
    status: invite.status,
  };
}

export function registerInvitationRoutes(app: Express): void {
  // ── Admin surface ─────────────────────────────────────────────────────────

  app.post(
    "/api/admin/invitations",
    requireAuth,
    requireRole("admin"),
    validate(createInviteBody),
    asyncHandler(async (req: Request, res: Response) => {
      const { role, email, department } = req.body as z.infer<typeof createInviteBody>;

      const rawToken = randomBytes(TOKEN_BYTES).toString("hex");
      const expiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
      const invite = await storage.createUserInvitation({
        tokenHash: sha256Hex(rawToken),
        role,
        email: email || null,
        department: department || null,
        invitedByUserId: guidOrNull(req.user?.id),
        invitedByUsername: req.user?.username ?? null,
        expiresAt,
      });

      await writeInviteAudit(req, {
        action: "user_invited",
        details: {
          invitationId: invite.id,
          role,
          email: email || null,
          department: department || null,
          expiresAt: expiresAt.toISOString(),
        },
        userId: guidOrNull(req.user?.id),
        username: req.user?.username ?? null,
      });

      // The raw token appears ONLY in this response — it is never stored.
      const origin = `${req.protocol}://${req.get("host")}`;
      return res.status(201).json({
        ...inviteToJson(invite),
        inviteUrl: `${origin}/invite/${rawToken}`,
      });
    }),
  );

  app.get(
    "/api/admin/invitations",
    requireAuth,
    requireRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const invites = await storage.getUserInvitations();
      return res.json(invites.map(inviteToJson));
    }),
  );

  app.post(
    "/api/admin/invitations/:id/revoke",
    requireAuth,
    requireRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id ?? "");
      if (!id) return res.status(400).json({ error: "id required" });

      const existing = await storage.getUserInvitation(id);
      if (!existing) return res.status(404).json({ error: "Invitation not found" });
      if (existing.status !== "pending") {
        return res.status(409).json({
          error: `Invitation is already ${existing.status} and cannot be revoked.`,
          status: existing.status,
        });
      }

      const revoked = await storage.revokeUserInvitation(id);
      if (!revoked) {
        // Lost a race with an accept/revoke between the read and the write.
        const now = await storage.getUserInvitation(id);
        return res.status(409).json({
          error: `Invitation is already ${now?.status ?? "gone"} and cannot be revoked.`,
          status: now?.status ?? "unknown",
        });
      }

      await writeInviteAudit(req, {
        action: "user_invite_revoked",
        details: { invitationId: id, role: revoked.role, email: revoked.email },
        userId: guidOrNull(req.user?.id),
        username: req.user?.username ?? null,
      });

      return res.json(inviteToJson(revoked));
    }),
  );

  // ── Public surface (on PUBLIC_API_ALLOWLIST — threat_model G1) ───────────
  // The recipient has no session; the single-use token IS the credential.

  app.get(
    "/api/invitations/:token/status",
    asyncHandler(async (req: Request, res: Response) => {
      const invite = await findInviteByRawToken(String(req.params.token ?? ""));
      if (!invite) {
        // Indistinguishable from a malformed token — never confirms existence.
        return res.status(404).json({ error: "Invitation not found", status: "not_found" });
      }
      // Deliberately minimal: status + what the account WILL be. Never the
      // inviter's identity.
      return res.json({
        status: invite.status,
        role: invite.role,
        email: invite.email,
        department: invite.department,
        expiresAt: invite.expiresAt,
      });
    }),
  );

  app.post(
    "/api/invitations/:token/accept",
    validate(acceptInviteBody),
    asyncHandler(async (req: Request, res: Response) => {
      const rawToken = String(req.params.token ?? "");
      const { username, password } = req.body as z.infer<typeof acceptInviteBody>;

      const invite = await findInviteByRawToken(rawToken);
      if (!invite) {
        return res.status(404).json({ error: "Invitation not found", status: "not_found" });
      }
      if (invite.status !== "pending") {
        return res.status(410).json({
          error:
            invite.status === "accepted"
              ? "This invite link has already been used."
              : invite.status === "revoked"
                ? "This invite link has been revoked."
                : "This invite link has expired.",
          status: invite.status,
        });
      }

      const hashedPassword = await hashPassword(password);
      // Atomic re-check + create + mark-accepted under an exclusive applock —
      // the pre-checks above are advisory UX only, THIS is the enforcement.
      const result = await storage.acceptUserInvitation({
        tokenHash: invite.tokenHash,
        username,
        hashedPassword,
      });

      if (!result.ok) {
        if (result.reason === "username_taken") {
          return res.status(409).json({ error: "Username already exists" });
        }
        if (result.reason === "not_found") {
          return res.status(404).json({ error: "Invitation not found", status: "not_found" });
        }
        return res.status(410).json({
          error:
            result.reason === "accepted"
              ? "This invite link has already been used."
              : result.reason === "revoked"
                ? "This invite link has been revoked."
                : "This invite link has expired.",
          status: result.reason,
        });
      }

      const user = result.user;
      await writeInviteAudit(req, {
        action: "user_invite_accepted",
        details: { invitationId: invite.id, role: user.role, newUserId: user.id },
        userId: user.id,
        username: user.username,
      });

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
            return res.status(500).json({
              error: "Account created, but automatic sign-in failed. Please sign in.",
            });
          }
          stampSessionLogin(req, "local");
          return res.status(201).json({
            id: user.id,
            username: user.username,
            role: user.role,
            email: user.email,
            department: user.department,
          });
        },
      );
    }),
  );
}
