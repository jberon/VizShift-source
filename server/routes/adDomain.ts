/**
 * Admin routes for the AD domain config used by the Section
 * Access → RLS translator (Task #60).
 *
 *   GET    /api/admin/ad-domain   → active config metadata
 *   PUT    /api/admin/ad-domain   → save / replace config
 *   DELETE /api/admin/ad-domain   → revert to built-in default
 *
 * Mirrors the measureNaming admin shape (Task #59).
 */
import type { Express, Request, Response } from "express";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { appendAuditLog } from "../audit/chain";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import {
  loadAdDomainMeta,
  saveAdDomainConfig,
  clearAdDomainConfig,
  validateAdDomainConfig,
} from "../services/adDomainSettings";

function actor(req: Request): { userId: string | null; username: string | null } {
  const u = req.user as { id?: string; username?: string } | undefined;
  return { userId: u?.id ?? null, username: u?.username ?? null };
}

export function registerAdDomainRoutes(app: Express): void {
  app.get(
    "/api/admin/ad-domain",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      res.json(await loadAdDomainMeta());
    }),
  );

  app.put(
    "/api/admin/ad-domain",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const validated = validateAdDomainConfig(req.body);
      if (!validated.ok) {
        return res.status(400).json({ error: validated.error, code: "INVALID_CONFIG" });
      }
      const who = actor(req);
      await saveAdDomainConfig(validated.config, who.userId);
      await appendAuditLog({
        jobId: null,
        userId: who.userId,
        username: who.username,
        action: "ad_domain_updated",
        details: {
          defaultDomain: validated.config.defaultDomain,
          aliasCount: Object.keys(validated.config.aliasMap).length,
          hasUpnSuffix: validated.config.upnSuffix !== null,
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      return res.json({ ok: true, ...(await loadAdDomainMeta()) });
    }),
  );

  app.delete(
    "/api/admin/ad-domain",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      await clearAdDomainConfig();
      const who = actor(req);
      await appendAuditLog({
        jobId: null,
        userId: who.userId,
        username: who.username,
        action: "ad_domain_cleared",
        details: {},
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      return res.json({ ok: true, ...(await loadAdDomainMeta()) });
    }),
  );
}
