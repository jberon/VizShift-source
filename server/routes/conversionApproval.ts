/**
 * Task #77 — Approval workflow REST surface.
 *
 *   POST /api/conversions/:id/submit   analyst+  draft|rejected → submitted
 *   POST /api/conversions/:id/review   analyst+  submitted     → reviewed
 *   POST /api/conversions/:id/approve  admin     reviewed      → approved
 *   POST /api/conversions/:id/reject   analyst+  submitted|reviewed → rejected
 *   GET  /api/conversions/:id/approvals  any auth (scope-checked)
 *
 * Every mutating route is gated by `requireScope` (ABAC). The state
 * machine itself enforces transition validity — routes only enforce
 * the role floor.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { requireScope } from "../middleware/scope";
import { getClientInfo } from "./clientInfo";
import {
  transition,
  listHistory,
  ApprovalNotFoundError,
  ApprovalTransitionError,
} from "../services/conversionApproval";

const transitionBodySchema = z.object({
  reason: z.string().max(2000).optional(),
});

function actorFromReq(req: Request): { userId: string; username: string } | null {
  if (!req.user) return null;
  return { userId: req.user.id, username: req.user.username };
}

async function handleTransition(
  req: Request,
  res: Response,
  to: "submitted" | "reviewed" | "approved" | "rejected",
) {
  const id = String(req.params.id ?? "");
  if (!id) return res.status(400).json({ error: "id required" });
  const body = transitionBodySchema.safeParse(req.body ?? {});
  if (!body.success) {
    return res.status(400).json({ error: "Invalid body", issues: body.error.issues });
  }
  const clientInfo = getClientInfo(req);
  try {
    const result = await transition({
      jobId: id,
      to,
      actor: actorFromReq(req),
      reason: body.data.reason ?? null,
      ipAddress: clientInfo.ipAddress,
      userAgent: clientInfo.userAgent,
    });
    return res.json(result);
  } catch (err) {
    if (err instanceof ApprovalNotFoundError) {
      return res.status(404).json({ error: err.message, code: err.code });
    }
    if (err instanceof ApprovalTransitionError) {
      return res.status(409).json({
        error: err.message,
        code: err.code,
        from: err.from,
        to: err.to,
        allowedFrom: err.allowedFrom,
      });
    }
    throw err;
  }
}

export function registerConversionApprovalRoutes(app: Express): void {
  app.post(
    "/api/conversions/:id/submit",
    requireAuth,
    requireMinRole("analyst"),
    requireScope({ action: "abac_scope_denied" }),
    asyncHandler((req, res) => handleTransition(req, res, "submitted")),
  );

  app.post(
    "/api/conversions/:id/review",
    requireAuth,
    requireMinRole("analyst"),
    requireScope({ action: "abac_scope_denied" }),
    asyncHandler((req, res) => handleTransition(req, res, "reviewed")),
  );

  app.post(
    "/api/conversions/:id/approve",
    requireAuth,
    requireMinRole("admin"),
    requireScope({ action: "abac_scope_denied" }),
    asyncHandler((req, res) => handleTransition(req, res, "approved")),
  );

  app.post(
    "/api/conversions/:id/reject",
    requireAuth,
    requireMinRole("analyst"),
    requireScope({ action: "abac_scope_denied" }),
    asyncHandler((req, res) => handleTransition(req, res, "rejected")),
  );

  app.get(
    "/api/conversions/:id/approvals",
    requireAuth,
    requireScope({ action: "abac_scope_denied" }),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id ?? "");
      const history = await listHistory(id);
      return res.json({ jobId: id, history });
    }),
  );
}
