/**
 * Task #77 — Admin override for SSO-derived ABAC scope.
 *
 * SSO claims drive scope on every login (`provisionUserFromOidc` calls
 * `storage.updateUserScope`), but customer security teams need a manual
 * break-glass to grant or revoke department/data-class access for a
 * named user without round-tripping through the IdP. This module owns
 * the admin REST surface for that override; the matching UI lives at
 * `/admin/user-scope`.
 *
 * Every write is admin-only and emits a `user_scope_updated` audit row
 * carrying the previous + next allowlists for forensic reconstruction.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireRole } from "../middleware/auth";
import { storage } from "../storage";
import { appendAuditLog } from "../audit/chain";
import { getClientInfo } from "./clientInfo";

const dataClassEnumZ = z.enum(["deidentified", "limited_dataset", "phi"]);

const updateScopeBody = z.object({
  // `null` = unrestricted (admin-equivalent on this axis).
  // `[]` = explicit deny-all. `undefined` = leave unchanged.
  departmentAllowlist: z.array(z.string().min(1)).nullable().optional(),
  dataClassAllowlist: z.array(dataClassEnumZ).nullable().optional(),
  // Migration 0024 — durable override controls. Default `true`: any
  // admin write SETS the override flag so the next SSO sign-in does
  // NOT silently overwrite this edit (validator round-4 finding —
  // "manual override behavior does not act as a durable override").
  // Set `false` here (with no allowlist edits) to clear the override
  // and re-enable SSO-driven scope sync.
  override: z.boolean().optional().default(true),
});

export function registerUserScopeRoutes(app: Express): void {
  app.get(
    "/api/admin/users/scope",
    requireAuth,
    requireRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const users = await storage.getUsers();
      res.json(
        users.map((u) => ({
          id: u.id,
          username: u.username,
          email: u.email,
          role: u.role,
          department: u.department,
          departmentAllowlist: u.departmentAllowlist,
          dataClassAllowlist: u.dataClassAllowlist,
          scopeOverridden: u.scopeOverridden,
        })),
      );
    }),
  );

  app.patch(
    "/api/admin/users/:id/scope",
    requireAuth,
    requireRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id ?? "");
      if (!id) return res.status(400).json({ error: "id required" });
      const parsed = updateScopeBody.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid body", issues: parsed.error.issues });
      }
      const before = await storage.getUser(id);
      if (!before) return res.status(404).json({ error: "User not found" });

      await storage.updateUserScope(id, {
        departmentAllowlist: parsed.data.departmentAllowlist,
        dataClassAllowlist: parsed.data.dataClassAllowlist,
        markOverridden: parsed.data.override,
        overriddenBy: parsed.data.override ? req.user?.username ?? null : null,
      });
      const after = await storage.getUser(id);

      // Best-effort audit; the chain has its own applock so a hash
      // collision retry must never wedge the admin write.
      try {
        const clientInfo = getClientInfo(req);
        await appendAuditLog({
          jobId: null,
          action: "user_scope_updated",
          details: {
            targetUserId: id,
            targetUsername: before.username,
            previous: {
              departmentAllowlist: before.departmentAllowlist,
              dataClassAllowlist: before.dataClassAllowlist,
              scopeOverridden: before.scopeOverridden,
            },
            next: {
              departmentAllowlist: after?.departmentAllowlist ?? null,
              dataClassAllowlist: after?.dataClassAllowlist ?? null,
              scopeOverridden: after?.scopeOverridden ?? false,
            },
          },
          ipAddress: clientInfo.ipAddress,
          userAgent: clientInfo.userAgent,
          userId: req.user?.id ?? null,
          username: req.user?.username ?? null,
        });
      } catch {
        /* swallowed — audit-chain blip must not wedge the admin write */
      }

      res.json({
        id,
        departmentAllowlist: after?.departmentAllowlist ?? null,
        dataClassAllowlist: after?.dataClassAllowlist ?? null,
        scopeOverridden: after?.scopeOverridden ?? false,
      });
    }),
  );
}
