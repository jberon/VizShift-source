/**
 * Task #77 — Conversion approval state machine.
 *
 * Four-state forward path:
 *   draft → submitted → reviewed → approved
 *
 * Plus a `rejected` terminal state reachable from `submitted` or
 * `reviewed`. Rejection is non-destructive — the job moves to `rejected`
 * and a fresh `submit` from analyst returns it to `submitted` (i.e.
 * `rejected → submitted` is allowed). `approved → *` is forbidden;
 * an approved job that needs changes must be cloned via the existing
 * requeue path.
 *
 * Authorization (enforced in routes/conversionApproval.ts):
 *   submit:   analyst+ AND in-scope          (draft|rejected → submitted)
 *   review:   analyst+ AND in-scope          (submitted     → reviewed)
 *   approve:  admin+   AND in-scope          (reviewed      → approved)
 *   reject:   analyst+ AND in-scope          (submitted|reviewed → rejected)
 *
 * Every transition writes ONE row to `conversion_approvals` AND ONE row
 * to `audit_logs` (via the SHA-256 chain). Both writes are best-effort
 * in the sense that a chain blip on the audit row never wedges the
 * approval move — but the `conversion_approvals` history row IS in the
 * same Kysely transaction as the `conversion_jobs.approval_state`
 * UPDATE so the two cannot drift apart.
 */
import { randomUUID } from "crypto";
import type { ApprovalState, ConversionApproval } from "@shared/schema";
import { sql } from "kysely";
import { db } from "../db";
import { executeTriggerSafeReturningOne } from "../db/sqlCompat";
import { appendAuditLog, appendAuditLogsInTrx } from "../audit/chain";

export class ApprovalTransitionError extends Error {
  readonly code = "APPROVAL_INVALID_TRANSITION";
  readonly statusCode = 409;
  constructor(
    public from: ApprovalState,
    public to: ApprovalState,
    public allowedFrom: ApprovalState[],
  ) {
    super(
      `Cannot transition from "${from}" to "${to}"; allowed prior states: ${allowedFrom.join(", ")}`,
    );
  }
}

export class ApprovalNotFoundError extends Error {
  readonly code = "APPROVAL_JOB_NOT_FOUND";
  readonly statusCode = 404;
  constructor(public jobId: string) {
    super(`Conversion job ${jobId} not found`);
  }
}

/** Allowed predecessors per target state. */
const TRANSITION_TABLE: Record<ApprovalState, ApprovalState[]> = {
  draft: [], // initial only — never transitioned to
  submitted: ["draft", "rejected"],
  reviewed: ["submitted"],
  approved: ["reviewed"],
  rejected: ["submitted", "reviewed"],
};

/** Pure predicate — true iff `from → to` is a valid transition. */
export function canTransition(from: ApprovalState, to: ApprovalState): boolean {
  return TRANSITION_TABLE[to].includes(from);
}

/** Map transition target → audit action. */
function auditActionFor(
  to: ApprovalState,
):
  | "conversion_submitted"
  | "conversion_reviewed"
  | "conversion_approved"
  | "conversion_rejected"
  | null {
  switch (to) {
    case "submitted":
      return "conversion_submitted";
    case "reviewed":
      // Review is now a first-class audit event (was previously only
      // persisted in conversion_approvals — validator flagged the gap).
      return "conversion_reviewed";
    case "approved":
      return "conversion_approved";
    case "rejected":
      return "conversion_rejected";
    case "draft":
      return null;
  }
}

export interface TransitionInput {
  jobId: string;
  to: ApprovalState;
  actor: { userId: string | null; username: string } | null;
  reason?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  /** Worker-only fence: require this still-terminal conversion generation. */
  expectedGeneration?: number;
}

export interface TransitionResult {
  job: { id: string; approvalState: ApprovalState };
  history: ConversionApproval;
}

/**
 * Execute a state transition. Acquires the job row inside a Kysely
 * transaction, validates the move against the transition table, writes
 * the history row, updates `approval_state`, then writes the audit
 * row OUTSIDE the transaction (the audit chain has its own applock).
 */
export async function transition(input: TransitionInput): Promise<TransitionResult> {
  const action = auditActionFor(input.to);
  const result = await db.transaction().execute(async (trx) => {
    // Task #77 — this read must hold the row until the txn commits, so the
    // submitted-vs-rejected race two analysts can otherwise win
    // simultaneously serializes: the second transition waits behind the
    // first and re-reads the just-written `approval_state`. A FROM-side
    // UPDLOCK hint can't be expressed through Kysely (`modifyEnd` appends
    // AFTER the WHERE clause — invalid T-SQL; the retired `withRowLock`
    // helper had exactly that flaw), so the lock is a same-value UPDATE:
    // its exclusive row lock is held to COMMIT under READ COMMITTED, and
    // On MSSQL the row is selected after the UPDATE inside this transaction
    // (bare OUTPUT is incompatible with the retention trigger); SQLite uses
    // RETURNING. The database-wide SQLite writer lock serializes the two
    // transactions the same way.
    const job = await trx
      .updateTable("conversion_jobs")
      .set({ approval_state: sql.ref("approval_state") } as any)
      .where("id", "=", input.jobId);
    const guardedJob = input.expectedGeneration === undefined
      ? job
      : job
          .where("attempt_generation", "=", input.expectedGeneration)
          .where("status", "in", ["completed", "completed_unverified"]);
    const lockedJob = await executeTriggerSafeReturningOne(
      trx, "conversion_jobs", input.jobId, guardedJob,
    );
    if (!lockedJob) throw new ApprovalNotFoundError(input.jobId);

    const from = lockedJob.approval_state as ApprovalState;
    if (!canTransition(from, input.to)) {
      throw new ApprovalTransitionError(from, input.to, TRANSITION_TABLE[input.to]);
    }

    const id = randomUUID();
    const createdAt = new Date();
    // Kysely's `Timestamp` brand on `Generated<Timestamp>` doesn't
    // structurally accept `Date` even though `tedious` happily binds
    // a JS Date to a `datetime2` column. Cast at the boundary.
    await trx
      .insertInto("conversion_approvals")
      .values({
        id,
        job_id: input.jobId,
        from_state: from,
        to_state: input.to,
        actor_user_id: input.actor?.userId ?? null,
        actor_username: input.actor?.username ?? null,
        reason: input.reason ?? null,
        created_at: createdAt as unknown as never,
      })
      .execute();

    if (input.expectedGeneration !== undefined && action) {
      await appendAuditLogsInTrx(trx, [{
        jobId: input.jobId,
        action,
        details: {
          from,
          to: input.to,
          reason: input.reason ?? null,
        },
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        userId: input.actor?.userId ?? null,
        username: input.actor?.username ?? null,
      }]);
    }

    await trx
      .updateTable("conversion_jobs")
      .set({
        approval_state: input.to,
        updated_at: createdAt as unknown as never,
      })
      .where("id", "=", input.jobId)
      .execute();

    return {
      from,
      history: {
        id,
        jobId: input.jobId,
        fromState: from,
        toState: input.to,
        actorUserId: input.actor?.userId ?? null,
        actorUsername: input.actor?.username ?? null,
        reason: input.reason ?? null,
        createdAt,
      } as ConversionApproval,
    };
  });

  if (action && input.expectedGeneration === undefined) {
    try {
      await appendAuditLog({
        jobId: input.jobId,
        action,
        details: {
          from: result.from,
          to: input.to,
          reason: input.reason ?? null,
        },
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        userId: input.actor?.userId ?? null,
        username: input.actor?.username ?? null,
      });
    } catch {
      // Audit chain blip must not wedge the state machine. The
      // `conversion_approvals` row is the durable record of the move;
      // the audit chain is the cross-table forensic anchor.
    }
  }

  return {
    job: { id: input.jobId, approvalState: input.to },
    history: result.history,
  };
}

/** Public read — full transition history for a job, oldest-first. */
export async function listHistory(jobId: string): Promise<ConversionApproval[]> {
  const rows = await db
    .selectFrom("conversion_approvals")
    .selectAll()
    .where("job_id", "=", jobId)
    .orderBy("created_at", "asc")
    .execute();
  return rows.map((r) => ({
    id: r.id,
    jobId: r.job_id,
    fromState: r.from_state as ApprovalState,
    toState: r.to_state as ApprovalState,
    actorUserId: r.actor_user_id,
    actorUsername: r.actor_username,
    reason: r.reason,
    createdAt: r.created_at as unknown as Date,
  }));
}
