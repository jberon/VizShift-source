/**
 * Task #279 — admin-managed one-time invite links.
 *
 * Only the SHA-256 hash of the raw invite token is ever persisted
 * (`token_hash`); the raw token is shown exactly once to the creating
 * admin. Status is DERIVED at read time from the timestamp columns:
 *   revoked_at set            → "revoked"
 *   accepted_at set           → "accepted"
 *   expires_at in the past    → "expired"
 *   otherwise                 → "pending"
 *
 * `acceptUserInvitation` is the security-critical path: check-and-create
 * runs inside ONE transaction guarded by an exclusive `sp_getapplock`
 * (mirroring `bootstrapFirstAdmin`) so two concurrent accepts of the same
 * link — or an accept racing a revoke — can never mint two accounts or
 * resurrect a dead invite.
 */
import type {
  User,
  UserInvitation,
  InsertUserInvitation,
  InvitationStatus,
} from "@shared/schema";
import { sql } from "kysely";
import type { AppDatabase } from "../db";
import { returnAll, isMssql } from "../db/sqlCompat";

function deriveStatus(r: {
  revoked_at: Date | null;
  accepted_at: Date | null;
  expires_at: Date;
}, now: Date = new Date()): InvitationStatus {
  if (r.revoked_at) return "revoked";
  if (r.accepted_at) return "accepted";
  if (new Date(r.expires_at).getTime() <= now.getTime()) return "expired";
  return "pending";
}

function toInvitation(r: any): UserInvitation {
  return {
    id: r.id,
    tokenHash: r.token_hash,
    role: r.role,
    email: r.email,
    department: r.department,
    invitedByUserId: r.invited_by_user_id,
    invitedByUsername: r.invited_by_username,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    acceptedAt: r.accepted_at,
    acceptedByUserId: r.accepted_by_user_id,
    revokedAt: r.revoked_at,
    status: deriveStatus(r),
  };
}

export type AcceptInvitationResult =
  | { ok: true; user: User }
  | { ok: false; reason: "not_found" | "revoked" | "accepted" | "expired" | "username_taken" };

/**
 * Thrown inside the accept transaction when the final conditional stamp
 * matches 0 rows (the invite's state changed underneath us despite the
 * applock — defense in depth). Triggers a full rollback of the user insert.
 */
class InviteStateChangedError extends Error {
  constructor() {
    super("invitation state changed during accept");
  }
}

/** Both accept AND revoke serialize on this applock so they can never interleave. */
async function acquireInviteLock(trx: { executeQuery?: unknown }) {
  // sp_getapplock is SQL Server-only. SQLite needs no applock: the single
  // writer plus the wrapping transaction already serialize accept/revoke,
  // and the conditional stamp (InviteStateChangedError) stays as defense
  // in depth on both providers.
  if (!isMssql()) return;
  const lockResult = await sql<{ result: number }>`
    DECLARE @r INT;
    EXEC @r = sp_getapplock
      @Resource = 'user_invitation_accept',
      @LockMode = 'Exclusive',
      @LockOwner = 'Transaction',
      @LockTimeout = 15000;
    SELECT @r AS result;
  `.execute(trx as any);
  const code = lockResult.rows[0]?.result ?? -999;
  if (code < 0) {
    throw new Error(`user_invitation_accept sp_getapplock failed: code=${code}`);
  }
}

export function createInvitationMethods(db: AppDatabase) {
  return {
    async createUserInvitation(invite: InsertUserInvitation): Promise<UserInvitation> {
      const row = await db
        .insertInto("user_invitations")
        .values({
          token_hash: invite.tokenHash,
          role: invite.role,
          email: invite.email ?? null,
          department: invite.department ?? null,
          invited_by_user_id: invite.invitedByUserId ?? null,
          invited_by_username: invite.invitedByUsername ?? null,
          expires_at: invite.expiresAt,
        })
        .$call(returnAll)
        .executeTakeFirstOrThrow();
      return toInvitation(row);
    },

    async getUserInvitations(): Promise<UserInvitation[]> {
      const rows = await db
        .selectFrom("user_invitations")
        .selectAll()
        .orderBy("created_at", "desc")
        .execute();
      return rows.map(toInvitation);
    },

    async getUserInvitation(id: string): Promise<UserInvitation | undefined> {
      const row = await db
        .selectFrom("user_invitations")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? toInvitation(row) : undefined;
    },

    async getUserInvitationByTokenHash(tokenHash: string): Promise<UserInvitation | undefined> {
      const row = await db
        .selectFrom("user_invitations")
        .selectAll()
        .where("token_hash", "=", tokenHash)
        .executeTakeFirst();
      return row ? toInvitation(row) : undefined;
    },

    /**
     * Revoke a pending invite. Returns the updated invitation, or `null`
     * when the invite doesn't exist or is no longer pending (already
     * accepted/revoked/expired) — the route maps that to 404/409.
     *
     * Runs inside a transaction holding the SAME exclusive applock as
     * `acceptUserInvitation`, so a revoke can never interleave with an
     * in-flight accept: whichever acquires the lock first wins outright and
     * the loser observes the committed state.
     */
    async revokeUserInvitation(id: string): Promise<UserInvitation | null> {
      return db.transaction().execute(async (trx) => {
        await acquireInviteLock(trx);
        const row = await trx
          .updateTable("user_invitations")
          .set({ revoked_at: new Date() })
          .where("id", "=", id)
          .where("revoked_at", "is", null)
          .where("accepted_at", "is", null)
          .$call(returnAll)
          .executeTakeFirst();
        return row ? toInvitation(row) : null;
      });
    },

    /**
     * Atomically accept an invite: re-validate the invite (pending, not
     * expired), re-check username availability, create the user with the
     * invite's role, and stamp accepted_at/accepted_by_user_id — all inside
     * one transaction under an exclusive applock so a double-submit or a
     * concurrent revoke can never produce two accounts from one link.
     */
    async acceptUserInvitation(input: {
      tokenHash: string;
      username: string;
      /** Already scrypt-hashed by the route — never a plaintext password. */
      hashedPassword: string;
    }): Promise<AcceptInvitationResult> {
      const runAccept = (): Promise<AcceptInvitationResult> => db.transaction().execute(async (trx): Promise<AcceptInvitationResult> => {
        await acquireInviteLock(trx);

        const invite = await trx
          .selectFrom("user_invitations")
          .selectAll()
          .where("token_hash", "=", input.tokenHash)
          .executeTakeFirst();
        if (!invite) return { ok: false, reason: "not_found" };
        if (invite.revoked_at) return { ok: false, reason: "revoked" };
        if (invite.accepted_at) return { ok: false, reason: "accepted" };
        if (new Date(invite.expires_at).getTime() <= Date.now()) {
          return { ok: false, reason: "expired" };
        }

        const existing = await trx
          .selectFrom("users")
          .select(sql<number>`1`.as("one"))
          .where("username", "=", input.username)
          .executeTakeFirst();
        if (existing) return { ok: false, reason: "username_taken" };

        const userRow = await trx
          .insertInto("users")
          .values({
            username: input.username,
            password: input.hashedPassword,
            role: invite.role,
            email: invite.email ?? null,
            department: invite.department ?? null,
            department_allowlist: null,
            data_class_allowlist: null,
          })
          .$call(returnAll)
          .executeTakeFirstOrThrow();

        // Conditional stamp — defense in depth on top of the applock. If the
        // invite was revoked/accepted between our read and this write, 0 rows
        // match: throw so the ENTIRE transaction (including the user insert)
        // rolls back — a revoked link can never mint an account.
        const stamped = await trx
          .updateTable("user_invitations")
          .set({ accepted_at: new Date(), accepted_by_user_id: userRow.id as string })
          .where("id", "=", invite.id as string)
          .where("revoked_at", "is", null)
          .where("accepted_at", "is", null)
          .$call(returnAll)
          .executeTakeFirst();
        if (!stamped) throw new InviteStateChangedError();

        const user: User = {
          id: userRow.id as string,
          username: userRow.username as string,
          password: userRow.password as string,
          role: userRow.role as User["role"],
          email: (userRow.email as string | null) ?? null,
          department: (userRow.department as string | null) ?? null,
          departmentAllowlist: null,
          dataClassAllowlist: null,
          scopeOverridden: false,
          createdAt: userRow.created_at as unknown as Date,
        };
        return { ok: true, user };
      });

      try {
        return await runAccept();
      } catch (err) {
        if (!(err instanceof InviteStateChangedError)) throw err;
        // The transaction rolled back (no user was created). Re-read the
        // committed state to report the honest terminal reason.
        const now = await db
          .selectFrom("user_invitations")
          .selectAll()
          .where("token_hash", "=", input.tokenHash)
          .executeTakeFirst();
        if (!now) return { ok: false, reason: "not_found" };
        const status = deriveStatus(now);
        if (status === "revoked") return { ok: false, reason: "revoked" };
        if (status === "accepted") return { ok: false, reason: "accepted" };
        return { ok: false, reason: "expired" };
      }
    },
  };
}
