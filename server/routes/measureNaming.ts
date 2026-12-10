/**
 * Admin routes for the measure naming convention (Task #59).
 *
 *   GET    /api/admin/measure-naming   → active convention metadata
 *   PUT    /api/admin/measure-naming   → save / replace convention
 *   DELETE /api/admin/measure-naming   → revert to built-in default
 *
 * Plus the per-job override route (analyst+):
 *
 *   PUT    /api/jobs/:id/measure-overrides → patch conversionReport
 *                                            .measureOverrides
 *
 * Admin endpoints are audited via the tamper-evident chain. Override
 * edits are not individually audited — they're previewed-only state
 * that takes effect on the next regenerate (download path), and the
 * regenerate is itself audited.
 */
import type { Express, Request, Response } from "express";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { appendAuditLog } from "../audit/chain";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import { storage } from "../storage";
import {
  loadMeasureNamingMeta,
  saveMeasureNamingConfig,
  clearMeasureNamingConfig,
} from "../services/measureNamingSettings";
import {
  validateMeasureNamingConfig,
  computeMeasureNamingPlan,
} from "../services/measureNamingConvention";
import type { ConversionReport } from "@shared/schema";

function actor(req: Request): { userId: string | null; username: string | null } {
  const u = req.user as { id?: string; username?: string } | undefined;
  return { userId: u?.id ?? null, username: u?.username ?? null };
}

export function registerMeasureNamingRoutes(app: Express): void {
  app.get(
    "/api/admin/measure-naming",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      res.json(await loadMeasureNamingMeta());
    }),
  );

  app.put(
    "/api/admin/measure-naming",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const validated = validateMeasureNamingConfig(req.body);
      if (!validated.ok) {
        return res.status(400).json({ error: validated.error, code: "INVALID_CONFIG" });
      }
      const who = actor(req);
      await saveMeasureNamingConfig(validated.config, who.userId);
      await appendAuditLog({
        jobId: null,
        userId: who.userId,
        username: who.username,
        action: "measure_naming_updated",
        details: {
          pattern: validated.config.pattern,
          folderRuleCount: validated.config.folderRules.length,
          hasDefaultFolder: !!validated.config.defaultFolder,
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      return res.json({ ok: true, ...(await loadMeasureNamingMeta()) });
    }),
  );

  app.delete(
    "/api/admin/measure-naming",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      await clearMeasureNamingConfig();
      const who = actor(req);
      await appendAuditLog({
        jobId: null,
        userId: who.userId,
        username: who.username,
        action: "measure_naming_cleared",
        details: {},
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      return res.json({ ok: true, ...(await loadMeasureNamingMeta()) });
    }),
  );

  // ─── Per-job overrides ────────────────────────────────────────────
  app.put(
    "/api/jobs/:id/measure-overrides",
    requireAuth,
    requireMinRole("analyst"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const job = await storage.getConversionJob(id);
      if (!job) return res.status(404).json({ error: "Job not found" });

      const body = req.body as {
        overrides?: Record<string, { name?: string; displayFolder?: string }>;
      };
      if (!body || typeof body.overrides !== "object" || body.overrides === null) {
        return res.status(400).json({ error: "overrides must be an object" });
      }
      // Sanitize: reject obviously-bad keys / values; cap object sizes.
      const cleaned: Record<string, { name?: string; displayFolder?: string }> = {};
      let count = 0;
      for (const [origName, ov] of Object.entries(body.overrides)) {
        count += 1;
        if (count > 500) break; // hard cap
        if (typeof origName !== "string" || origName.length > 200) continue;
        if (!ov || typeof ov !== "object") continue;
        const entry: { name?: string; displayFolder?: string } = {};
        if (typeof ov.name === "string" && ov.name.length <= 200) {
          const trimmed = ov.name.trim();
          if (trimmed) entry.name = trimmed;
        }
        if (typeof ov.displayFolder === "string" && ov.displayFolder.length <= 200) {
          // Empty string is valid (= top-level / clear folder).
          entry.displayFolder = ov.displayFolder;
        }
        if (entry.name !== undefined || entry.displayFolder !== undefined) {
          cleaned[origName] = entry;
        }
      }

      const report = (job.conversionReport ?? {}) as ConversionReport;

      // Recompute the measureNaming.applied preview so the UI reflects
      // the saved overrides without waiting for a re-conversion. We
      // reuse the originalName list from the existing applied block;
      // the worker's fresh stamp is still authoritative on next run.
      let nextNaming = report.measureNaming;
      if (report.measureNaming?.applied?.length) {
        try {
          const meta = await loadMeasureNamingMeta();
          const inputs = report.measureNaming.applied.map((row) => ({
            sourceTable: row.sourceTable ?? "Unknown",
            originalName: row.originalName,
          }));
          const plan = computeMeasureNamingPlan(inputs, meta.config, cleaned);
          nextNaming = {
            convention: { configured: meta.configured, version: meta.version },
            applied: plan.map((p, idx) => ({
              originalName: p.originalName,
              sourceTable: inputs[idx]!.sourceTable,
              name: p.name,
              ...(p.displayFolder ? { displayFolder: p.displayFolder } : {}),
              source: p.source,
              ...(p.reason ? { reason: p.reason } : {}),
            })),
          };
        } catch {
          // Best-effort — keep the prior applied block if recompute fails.
        }
      }

      const nextReport: ConversionReport = {
        ...report,
        measureOverrides: cleaned,
        ...(nextNaming ? { measureNaming: nextNaming } : {}),
      };
      await storage.updateConversionJob(String(req.params.id), { conversionReport: nextReport });
      return res.json({ ok: true, count: Object.keys(cleaned).length });
    }),
  );
}
