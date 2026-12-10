/**
 * Task #128 — admin endpoints for live measure-fidelity comparator.
 *
 *   GET    /api/admin/measure-fidelity   — non-secret status snapshot
 *   PUT    /api/admin/measure-fidelity   — set sampling + XMLA + Qlik
 *
 * XMLA bearer token is AES-256-GCM encrypted via secretCrypto; the
 * status payload only exposes `hasToken`. Mirrors the AI-credentials
 * route's structure intentionally so admins reading both pages see
 * one consistent shape.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/errorHandler";
import { requireRole } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { storage } from "../storage";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import {
  loadMeasureFidelitySettingsStatus,
  saveMeasureFidelitySettings,
  SAMPLING_DENSITY_VALUES,
} from "../services/measureFidelitySettings";

const putSchema = z.object({
  samplingDensity: z.enum(SAMPLING_DENSITY_VALUES as unknown as [string, ...string[]]),
  xmla: z.object({
    endpoint: z
      .string()
      .trim()
      .url("XMLA endpoint must be a full URL")
      .max(500)
      .nullable()
      .or(z.literal("").transform(() => null)),
    datasetId: z
      .string()
      .trim()
      .max(120)
      .nullable()
      .or(z.literal("").transform(() => null))
      .optional(),
    /**
     * `null` → leave token untouched (UI omitted the field).
     * `""`   → explicit clear.
     * else   → encrypt + replace.
     */
    token: z.string().max(2000).nullable().optional(),
  }),
  qlikEngine: z.object({
    appId: z
      .string()
      .trim()
      .max(120)
      .nullable()
      .or(z.literal("").transform(() => null))
      .optional(),
    url: z
      .string()
      .trim()
      .max(500)
      .regex(
        /^(wss?|https?):\/\/.+/i,
        "Engine URL must start with wss://, ws://, https://, or http://",
      )
      .nullable()
      .or(z.literal("").transform(() => null))
      .optional(),
    /**
     * `null` → leave token untouched (UI omitted the field).
     * `""`   → explicit clear.
     * else   → encrypt + replace.
     */
    token: z.string().max(2000).nullable().optional(),
  }),
});

type PutBody = z.infer<typeof putSchema>;

export function registerMeasureFidelitySettingsRoutes(app: Express): void {
  app.get(
    "/api/admin/measure-fidelity",
    requireRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      res.json(await loadMeasureFidelitySettingsStatus());
    }),
  );

  app.put(
    "/api/admin/measure-fidelity",
    requireRole("admin"),
    validate(putSchema),
    asyncHandler(async (req: Request, res: Response) => {
      const body = req.body as PutBody;
      const userId = (req.user as { id?: string } | undefined)?.id ?? null;
      await saveMeasureFidelitySettings(
        {
          samplingDensity: body.samplingDensity as never,
          xmla: {
            endpoint: body.xmla.endpoint ?? null,
            datasetId: body.xmla.datasetId ?? null,
            token: body.xmla.token ?? null,
          },
          qlikEngine: {
            appId: body.qlikEngine.appId ?? null,
            url: body.qlikEngine.url ?? null,
            token: body.qlikEngine.token ?? null,
          },
        },
        userId,
      );
      await storage.createAuditLog({
        userId: userId ?? undefined,
        action: "measure_fidelity_settings_updated",
        details: {
          samplingDensity: body.samplingDensity,
          hasXmlaEndpoint: !!body.xmla.endpoint,
          hasXmlaDatasetId: !!body.xmla.datasetId,
          xmlaTokenChanged:
            body.xmla.token === ""
              ? "cleared"
              : body.xmla.token
                ? "set"
                : "unchanged",
          qlikAppId: body.qlikEngine.appId ?? null,
          qlikUrlChanged: !!body.qlikEngine.url,
          qlikTokenChanged:
            body.qlikEngine.token === ""
              ? "cleared"
              : body.qlikEngine.token
                ? "set"
                : "unchanged",
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent") ?? undefined,
      });
      res.json({ ok: true, ...(await loadMeasureFidelitySettingsStatus()) });
    }),
  );
}
