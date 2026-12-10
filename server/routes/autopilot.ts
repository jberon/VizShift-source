/**
 * Auto-pilot configuration endpoints.
 *
 *   GET  /api/autopilot/status   any auth — non-sensitive {enabled, target}
 *   GET  /api/admin/autopilot    admin    — full stored config
 *   PUT  /api/admin/autopilot    admin    — set config (tamper-evident audited)
 *
 * The status endpoint is intentionally open to any authenticated user so the
 * Queue's zero-touch banner can show whether auto-pilot is on. Mutations are
 * admin-only and audited via `autopilot_config_changed`.
 */
import type { Express, Request, Response } from "express";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { appendAuditLog } from "../audit/chain";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import {
  loadAutopilotConfig,
  saveAutopilotConfig,
  autopilotConfigSchema,
} from "../services/autopilotSettings";

function actor(req: Request): { userId: string | null; username: string | null } {
  const u = req.user as { id?: string; username?: string } | undefined;
  return { userId: u?.id ?? null, username: u?.username ?? null };
}

export function registerAutopilotRoutes(app: Express): void {
  app.get(
    "/api/autopilot/status",
    requireAuth,
    asyncHandler(async (_req: Request, res: Response) => {
      const { config, configured, updatedAt } = await loadAutopilotConfig();
      res.json({ enabled: config.enabled, target: config.target, configured, updatedAt });
    }),
  );

  app.get(
    "/api/admin/autopilot",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      res.json(await loadAutopilotConfig());
    }),
  );

  app.put(
    "/api/admin/autopilot",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = autopilotConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: parsed.error.issues[0]?.message ?? "Invalid config",
          code: "INVALID_AUTOPILOT_CONFIG",
        });
      }
      const who = actor(req);
      await saveAutopilotConfig(parsed.data, who.userId);
      await appendAuditLog({
        jobId: null,
        userId: who.userId,
        username: who.username,
        action: "autopilot_config_changed",
        details: { ...parsed.data },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      return res.json({ ok: true, ...(await loadAutopilotConfig()) });
    }),
  );
}
