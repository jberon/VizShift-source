/**
 * Task #77 — ABAC scope middleware.
 *
 * RBAC (`requireMinRole`) answers "is this user the right rank?". This
 * module answers "is this *this* row in this user's permitted scope?".
 * Scope is two-dimensional:
 *   - department: free-text (cardiology, behavioral_health, oncology, …)
 *   - data_class: enum (deidentified | limited_dataset | phi)
 *
 * `null` allowlist = no restriction (admin-equivalent). An empty array =
 * deny-all (deliberate; an SSO claim that resolves to "no allowed
 * departments" should NOT silently fall through to "any department").
 *
 * Admins bypass scope checks entirely. Local accounts created before
 * Task #77 land here with `null` allowlists for backwards-compat.
 *
 * Closes assessment gap G9.
 */
import type { Request, Response, NextFunction } from "express";
import type { ApprovalState, DataClass } from "@shared/schema";
import { storage } from "../storage";
import { appendAuditLog } from "../audit/chain";
import { getClientInfo } from "../routes/clientInfo";

export interface ScopeContext {
  /** Current user role; admins bypass scope checks. */
  role: "admin" | "analyst" | "viewer";
  /** `null` = unrestricted; empty array = deny-all. */
  departmentAllowlist: string[] | null;
  /** `null` = unrestricted; empty array = deny-all. */
  dataClassAllowlist: DataClass[] | null;
}

/**
 * Pure predicate — true if `(department, dataClass)` is inside the user's
 * scope. Used by middleware AND by list-endpoint filters (so a viewer
 * sees only the rows they could individually GET).
 */
export function isInScope(
  ctx: ScopeContext,
  target: { department: string | null; dataClass: DataClass },
): boolean {
  if (ctx.role === "admin") return true;
  // Empty allowlist = deny-all on that axis, regardless of the row's
  // value. Without this, a user with `departmentAllowlist=[]` could
  // still read legacy NULL-department rows through the dept-NULL
  // fall-through below. Aligns the in-memory predicate with the SQL
  // pushdown in `getConversionJobs` (which uses `WHERE 1=0`).
  if (ctx.departmentAllowlist !== null && ctx.departmentAllowlist.length === 0) return false;
  if (ctx.dataClassAllowlist !== null && ctx.dataClassAllowlist.length === 0) return false;
  // Department: a row with no department is treated as "open" — viewable
  // by every non-empty allowlist. Operators who want to lock down
  // NULL-department rows should backfill from a default-deny project
  // field. (Empty-allowlist deny-all is handled above.)
  if (ctx.departmentAllowlist !== null && target.department !== null) {
    if (!ctx.departmentAllowlist.includes(target.department)) return false;
  }
  if (ctx.dataClassAllowlist !== null) {
    if (!ctx.dataClassAllowlist.includes(target.dataClass)) return false;
  }
  return true;
}

/**
 * Build a scope context from the request session. Pulls allowlists from
 * the deserialized Express.User (which the SSO strategies populate from
 * IdP claims on every login).
 */
export function scopeFromRequest(req: Request): ScopeContext {
  const user = req.user;
  const role = (user?.role ?? "viewer") as "admin" | "analyst" | "viewer";
  return {
    role,
    departmentAllowlist:
      role === "admin"
        ? null
        : (user?.departmentAllowlist ?? null),
    dataClassAllowlist:
      role === "admin"
        ? null
        : ((user?.dataClassAllowlist ?? null) as DataClass[] | null),
  };
}

/**
 * Express middleware factory. Resolves the target job by `:id` (or via
 * a custom resolver), checks scope, audits the denial, and 403s.
 *
 * @example
 *   app.post("/api/conversions/:id/approve",
 *     requireAuth, requireMinRole("analyst"),
 *     requireScope({ action: "conversion_approve" }),
 *     handler);
 */
export function requireScope(opts: {
  /** Audit-row tag if the check fails. Defaults to `abac_scope_denied`. */
  action?: string;
  /**
   * Custom resolver — for routes whose job-id isn't `req.params.id`.
   * Default: `req.params.id` against `storage.getConversionJob`.
   */
  resolveJob?: (req: Request) => Promise<
    | { id: string; department: string | null; dataClass: DataClass }
    | null
  >;
}) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!req.isAuthenticated() || !req.user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    const ctx = scopeFromRequest(req);
    if (ctx.role === "admin") return next();

    const resolver =
      opts.resolveJob ??
      (async (r: Request) => {
        const id = String(r.params.id ?? "");
        if (!id) return null;
        const job = await storage.getConversionJob(id);
        if (!job) return null;
        return { id: job.id, department: job.department, dataClass: job.dataClass };
      });

    let target: { id: string; department: string | null; dataClass: DataClass } | null = null;
    try {
      target = await resolver(req);
    } catch {
      target = null;
    }
    if (!target) return res.status(404).json({ error: "Not found" });

    if (!isInScope(ctx, target)) {
      // Best-effort audit row; don't wedge the request on a chain blip.
      try {
        const clientInfo = getClientInfo(req);
        await appendAuditLog({
          jobId: target.id,
          action: opts.action ?? "abac_scope_denied",
          details: {
            reason: "out_of_scope",
            role: ctx.role,
            department: target.department,
            dataClass: target.dataClass,
            // Don't echo the full allowlist into details (PHI-adjacent
            // org structure); count + presence is enough for forensics.
            departmentAllowlistCount: ctx.departmentAllowlist?.length ?? null,
            dataClassAllowlistCount: ctx.dataClassAllowlist?.length ?? null,
          },
          ipAddress: clientInfo.ipAddress,
          userAgent: clientInfo.userAgent,
          userId: req.user.id,
          username: req.user.username,
        });
      } catch {
        /* swallowed — audit-chain blip must not wedge ABAC */
      }
      return res.status(403).json({
        error: "Out of scope",
        code: "ABAC_SCOPE_DENIED",
      });
    }
    return next();
  };
}

/**
 * Approval-state guard — requires the job to be in one of the allowed
 * states. Used by promote-to-workspace handlers ("must be approved
 * before promote can fire"). Pairs with `requireScope`.
 */
export function requireApprovalState(allowed: ApprovalState[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const id = String(req.params.id ?? "");
    if (!id) return res.status(400).json({ error: "id required" });
    const job = await storage.getConversionJob(id);
    if (!job) return res.status(404).json({ error: "Not found" });
    if (!allowed.includes(job.approvalState)) {
      return res.status(409).json({
        error: "Conflict",
        code: "APPROVAL_STATE_REQUIRED",
        currentState: job.approvalState,
        requiredStates: allowed,
      });
    }
    return next();
  };
}
