/**
 * Admin routes for the organization Power BI theme (Task #56).
 *
 * GET    /api/admin/branding/theme   → metadata snapshot (no payload echo)
 * PUT    /api/admin/branding/theme   → upload / replace theme JSON
 * DELETE /api/admin/branding/theme   → clear theme (revert to PBI default)
 *
 * The theme JSON is stored encrypted; PUT/DELETE are audited via the
 * tamper-evident chain. Admin-only.
 */
import type { Express, Request, Response } from "express";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { appendAuditLog } from "../audit/chain";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import {
  clearBrandingTheme,
  loadBrandingThemeMeta,
  saveBrandingTheme,
  validateThemePayload,
} from "../services/brandingTheme";

function actor(req: Request): { userId: string | null; username: string | null } {
  const u = req.user as { id?: string; username?: string } | undefined;
  return { userId: u?.id ?? null, username: u?.username ?? null };
}

export function registerBrandingRoutes(app: Express): void {
  app.get(
    "/api/admin/branding/theme",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const meta = await loadBrandingThemeMeta();
      if (!meta) return res.json({ configured: false });
      return res.json(meta);
    }),
  );

  app.put(
    "/api/admin/branding/theme",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const validated = validateThemePayload(req.body);
      if (!validated.ok) {
        return res.status(400).json({ error: validated.error, code: "INVALID_THEME" });
      }
      const who = actor(req);
      await saveBrandingTheme(validated.theme, who.userId);
      await appendAuditLog({
        jobId: null,
        userId: who.userId,
        username: who.username,
        action: "branding_theme_updated",
        details: {
          name: validated.theme.name,
          size: JSON.stringify(validated.theme.json).length,
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      return res.json({ ok: true, name: validated.theme.name });
    }),
  );

  app.delete(
    "/api/admin/branding/theme",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      await clearBrandingTheme();
      const who = actor(req);
      await appendAuditLog({
        jobId: null,
        userId: who.userId,
        username: who.username,
        action: "branding_theme_cleared",
        details: {},
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      return res.json({ ok: true });
    }),
  );
}
