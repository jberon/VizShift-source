/**
 * Task #412 — QVD name-collision endpoints.
 *
 * GET  /api/qvd-collisions                      — all collision groups (active +
 *      dismissed, flagged), each annotated with the registry entries whose
 *      pattern matches the colliding basename. Any authenticated user: the
 *      supply-chain page shows the same warning.
 * POST /api/admin/qvd-collisions/dismiss        — admin dismisses one file's
 *      warning. Optional `signature` is a concurrency token: when it no
 *      longer matches the current evidence, 409 — the admin must see the new
 *      origins before waving them off.
 * DELETE /api/admin/qvd-collisions/dismiss/:basenameLower — undo a dismissal.
 *
 * Both mutations append to the tamper-evident audit chain as
 * `qvd_registry_changed` with details.op collision_dismissed /
 * collision_undismissed (details.op variant per the audit-action convention —
 * the action list is CHECK-constrained in the sqlite baseline).
 */

import type { Express } from "express";
import { z } from "zod";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { appendAuditLog } from "../audit/chain";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import { storage } from "../storage";
import { buildQvdCollisionGroups } from "../services/qvdCollisionDetector";

const MAX_BASENAME_LENGTH = 450;

const dismissSchema = z.object({
  basenameLower: z.string().trim().min(1).max(MAX_BASENAME_LENGTH),
  /** sha256 hex of the evidence set the admin saw (optional concurrency token). */
  signature: z
    .string()
    .regex(/^[0-9a-f]{64}$/i)
    .optional(),
  note: z.string().trim().max(1000).optional(),
});

export function registerQvdCollisionRoutes(app: Express): void {
  app.get(
    "/api/qvd-collisions",
    requireAuth,
    asyncHandler(async (_req, res) => {
      const collisions = await buildQvdCollisionGroups();
      res.json({ collisions });
    }),
  );

  app.post(
    "/api/admin/qvd-collisions/dismiss",
    requireMinRole("admin"),
    asyncHandler(async (req, res) => {
      const parsed = dismissSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid dismissal request" });
        return;
      }
      const basenameLower = parsed.data.basenameLower.toLowerCase();
      const groups = await buildQvdCollisionGroups();
      const group = groups.find((g) => g.basenameLower === basenameLower);
      if (!group) {
        res.status(404).json({ error: "No active name collision for that file" });
        return;
      }
      if (parsed.data.signature && parsed.data.signature.toLowerCase() !== group.signature) {
        res.status(409).json({
          error:
            "The collision evidence for this file changed since the warning was loaded — review the new origins before dismissing.",
          currentSignature: group.signature,
        });
        return;
      }
      await storage.upsertQvdCollisionDismissal({
        basenameLower: group.basenameLower,
        signature: group.signature,
        dismissedBy: (req.user as any)?.id ?? null,
        note: parsed.data.note ?? null,
      });
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: {
          op: "collision_dismissed",
          basename: group.basename,
          basenameLower: group.basenameLower,
          reasons: group.reasons,
          signature: group.signature,
          ...(parsed.data.note ? { note: parsed.data.note } : {}),
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ ok: true, basenameLower: group.basenameLower, signature: group.signature });
    }),
  );

  app.delete(
    "/api/admin/qvd-collisions/dismiss/:basenameLower",
    requireMinRole("admin"),
    asyncHandler(async (req, res) => {
      const raw = String(req.params.basenameLower ?? "").trim().toLowerCase();
      if (!raw || raw.length > MAX_BASENAME_LENGTH) {
        res.status(400).json({ error: "Invalid file name" });
        return;
      }
      const removed = await storage.deleteQvdCollisionDismissal(raw);
      if (!removed) {
        res.status(404).json({ error: "No dismissal recorded for that file" });
        return;
      }
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "qvd_registry_changed",
        details: { op: "collision_undismissed", basenameLower: raw },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ ok: true });
    }),
  );
}
