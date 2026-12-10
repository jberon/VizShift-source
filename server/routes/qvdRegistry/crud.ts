/**
 * Admin CRUD for the QVD source registry. Read access is open to any
 * authenticated user (the conversion report surfaces these to analysts);
 * write access is admin-only and audited.
 */
import type { Express, Request, Response } from "express";
import { requireAuth, requireMinRole } from "../../middleware/auth";
import { asyncHandler } from "../../middleware/errorHandler";
import { parsePageParams } from "../pagination";
import { storage } from "../../storage";
import { logSafeError } from "../../services/logSafeError";
import {
  qvdRegistryInsertSchema,
  validateUpstreamConfig,
  type QvdUpstreamConfig,
} from "../../services/qvdRegistry";
import type { QvdUpstreamKind } from "@shared/schema";
import { normalizeQvdDir } from "@shared/qvdPatternMatch";
import {
  auditedRegistryMutation,
  currentActor,
  reject,
  type ProbeCredentialImpact,
} from "./shared";
import { probeCredentialImpactFor } from "./retarget";
import { classifyConnectionStatus } from "@shared/connectionStatus";

const updateSchema = qvdRegistryInsertSchema.partial();

/**
 * Task #417 — composite-identity conflict check for create/update.
 * Two entries conflict only when pattern AND both pins coincide (after
 * normalization); same pattern with different pins is the point of
 * composite identity (finance/Sales.qvd vs marketing/Sales.qvd).
 * Mirrors the DB unique index `ux_qsr_identity`, but returns a friendly
 * 409 with the conflicting row instead of a driver error.
 */
function findIdentityConflict(
  entries: Array<{
    id: string;
    filenamePattern: string;
    sourceDirPath?: string | null;
    contentSha256?: string | null;
  }>,
  identity: {
    filenamePattern: string;
    sourceDirPath?: string | null;
    contentSha256?: string | null;
  },
  excludeId?: string,
): { id: string; filenamePattern: string } | null {
  const dir = identity.sourceDirPath ? normalizeQvdDir(identity.sourceDirPath) : "";
  const sha = identity.contentSha256 ? identity.contentSha256.toLowerCase() : "";
  for (const e of entries) {
    if (excludeId && e.id === excludeId) continue;
    if (e.filenamePattern.toLowerCase() !== identity.filenamePattern.toLowerCase()) continue;
    const eDir = e.sourceDirPath ? normalizeQvdDir(e.sourceDirPath) : "";
    const eSha = e.contentSha256 ? e.contentSha256.toLowerCase() : "";
    if (eDir === dir && eSha === sha) return { id: e.id, filenamePattern: e.filenamePattern };
  }
  return null;
}

export function registerQvdRegistryCrudRootRoutes(app: Express): void {
  app.get(
    "/api/admin/qvd-registry",
    requireAuth,
    asyncHandler(async (_req: Request, res: Response) => {
      const entries = await storage.listQvdRegistry();
      res.json({
        entries: entries.map((e) => ({
          ...e,
          statusDisplay: classifyConnectionStatus(e.lastStatus, e.lastVerification),
        })),
      });
    }),
  );

  app.post(
    "/api/admin/qvd-registry",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = qvdRegistryInsertSchema.safeParse(req.body);
      if (!parsed.success) {
        return reject(res, 400, parsed.error.issues[0]?.message ?? "invalid body");
      }
      const cfgCheck = validateUpstreamConfig(
        parsed.data.upstreamKind,
        parsed.data.upstreamConfig,
      );
      if (!cfgCheck.ok) return reject(res, 400, cfgCheck.error);
      const conflict = findIdentityConflict(await storage.listQvdRegistry(), parsed.data);
      if (conflict) {
        return reject(
          res,
          409,
          `a mapping for '${conflict.filenamePattern}' with the same origin pins already exists — edit it instead, or add a directory/fingerprint pin to tell the two origins apart`,
          "IDENTITY_CONFLICT",
        );
      }
      const created = await auditedRegistryMutation(
        req,
        (s) => s.createQvdRegistryEntry({
          ...parsed.data,
          createdBy: currentActor(req).username,
        }),
        (row) => ({
          op: "create",
          id: row.id,
          pattern: row.filenamePattern,
          ...(row.sourceDirPath ? { dirPin: row.sourceDirPath } : {}),
          ...(row.contentSha256 ? { hashPin: row.contentSha256.slice(0, 12) } : {}),
        }),
      );
      res.status(201).json({ entry: created });
    }),
  );
}

export function registerQvdRegistryCrudCoreRoutes(app: Express): void {
  app.get(
    "/api/admin/qvd-registry/health-trend",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const daysRaw = Number.parseInt(String(req.query.days ?? "30"), 10);
      const bucketHoursRaw = Number.parseInt(
        String(req.query.bucketHours ?? "24"),
        10,
      );
      const trend = await storage.getRegistryHealthTrend({
        days: Number.isFinite(daysRaw) ? daysRaw : 30,
        bucketHours: Number.isFinite(bucketHoursRaw) ? bucketHoursRaw : 24,
      });
      res.json({ trend });
    }),
  );

  app.get(
    "/api/admin/qvd-registry/:id/history",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const existing = await storage.getQvdRegistryEntry(id);
      if (!existing) return reject(res, 404, "registry entry not found");
      const { limit } = parsePageParams(req.query as Record<string, unknown>, { defaultLimit: 30 });
      const history = await storage.listRegistryProbeHistory(id, limit);
      res.json({
        history: history.map((h) => ({
          ...h,
          display: classifyConnectionStatus(h.status, h.verification),
        })),
      });
    }),
  );

  app.put(
    "/api/admin/qvd-registry/:id",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = updateSchema.safeParse(req.body);
      if (!parsed.success) {
        return reject(res, 400, parsed.error.issues[0]?.message ?? "invalid body");
      }
      const existing = await storage.getQvdRegistryEntry(String(req.params.id));
      if (!existing) return reject(res, 404, "registry entry not found");
      if (parsed.data.upstreamKind !== undefined || parsed.data.upstreamConfig !== undefined) {
        const effectiveKind = parsed.data.upstreamKind ?? existing.upstreamKind;
        const effectiveConfig = parsed.data.upstreamConfig ?? existing.upstreamConfig;
        const cfgCheck = validateUpstreamConfig(effectiveKind, effectiveConfig);
        if (!cfgCheck.ok) return reject(res, 400, cfgCheck.error);
      }
      const resulting = {
        filenamePattern: parsed.data.filenamePattern ?? existing.filenamePattern,
        sourceDirPath:
          parsed.data.sourceDirPath === undefined
            ? (existing.sourceDirPath ?? null)
            : parsed.data.sourceDirPath,
        contentSha256:
          parsed.data.contentSha256 === undefined
            ? (existing.contentSha256 ?? null)
            : parsed.data.contentSha256,
      };
      const conflict = findIdentityConflict(
        await storage.listQvdRegistry(),
        resulting,
        existing.id,
      );
      if (conflict) {
        return reject(
          res,
          409,
          `another mapping for '${conflict.filenamePattern}' with the same origin pins already exists — edit that one, or keep the pins different`,
          "IDENTITY_CONFLICT",
        );
      }
      let probeCredential: ProbeCredentialImpact | null = null;
      try {
        probeCredential = await probeCredentialImpactFor(
          existing.upstreamKind as QvdUpstreamKind,
          (existing.upstreamConfig ?? {}) as QvdUpstreamConfig,
          (parsed.data.upstreamKind ?? existing.upstreamKind) as QvdUpstreamKind,
          (parsed.data.upstreamConfig ?? existing.upstreamConfig ?? {}) as QvdUpstreamConfig,
        );
      } catch (err) {
        console.error("[qvdRegistry] probe-credential impact check failed:", logSafeError(err));
      }
      const mutation = await auditedRegistryMutation(
        req,
        async (s) => {
          const updated = await s.updateQvdRegistryEntry(String(req.params.id), parsed.data);
          if (!updated) return null;
          const rebindAutoDismissed =
            await s.dismissPendingRebindSuggestionsForRegistry(
              updated.id,
              currentActor(req).username,
            );
          return { updated, rebindAutoDismissed };
        },
        (result) => result ? {
          op: "update",
          id: result.updated.id,
          pattern: result.updated.filenamePattern,
          ...(parsed.data.upstreamKind && parsed.data.upstreamKind !== existing.upstreamKind
            ? { retarget: { from: existing.upstreamKind, to: parsed.data.upstreamKind } }
            : {}),
          ...(result.rebindAutoDismissed > 0
            ? { rebindAutoDismissed: result.rebindAutoDismissed }
            : {}),
          ...(probeCredential?.credentialLost ? { probeCredentialLost: true } : {}),
          ...((existing.sourceDirPath ?? null) !== (result.updated.sourceDirPath ?? null)
            ? { dirPinChange: { from: existing.sourceDirPath ?? null, to: result.updated.sourceDirPath ?? null } }
            : {}),
          ...((existing.contentSha256 ?? null) !== (result.updated.contentSha256 ?? null)
            ? { hashPinChange: {
                from: existing.contentSha256?.slice(0, 12) ?? null,
                to: result.updated.contentSha256?.slice(0, 12) ?? null,
              } }
            : {}),
        } : null,
      );
      if (!mutation) return reject(res, 404, "registry entry not found");
      const { updated } = mutation;
      res.json({ entry: updated, ...(probeCredential ? { probeCredential } : {}) });
    }),
  );
}