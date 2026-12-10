import type { Express, Request, Response } from "express";
import { classifyConnectionStatus } from "@shared/connectionStatus";
import { fabricSignInBlocker, normalizeFabricAuthMode } from "@shared/fabricProbeAuth";
import { requireAuth, requireMinRole } from "../../middleware/auth";
import { asyncHandler } from "../../middleware/errorHandler";
import { storage } from "../../storage";
import {
  deleteProbeCredential,
  extractCertificateNotAfter,
  fingerprintFor,
  isValidFingerprint,
  listProbeCredentials,
  setProbeCredential,
} from "../../services/qvdProbeCredentials";
import {
  currentActor,
  auditedRegistryMutation,
  reject,
} from "./shared";
import { probeCredSetSchema } from "./probeCredentialSchemas";

export function registerProbeCredentialStoreStartRoutes(app: Express): void {
  app.get(
    "/api/admin/qvd-registry/probe-credentials",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const credentials = await listProbeCredentials();
      const entries = await storage.listQvdRegistry();
      const counts = new Map<string, number>();
      const latestByFp = new Map<string, (typeof entries)[number]>();
      const undatedByFp = new Map<string, (typeof entries)[number]>();
      for (const e of entries) {
        const fp = fingerprintFor(e.upstreamKind, e.upstreamConfig);
        if (!fp) continue;
        counts.set(fp, (counts.get(fp) ?? 0) + 1);
        if (e.lastCheckedAt) {
          const prev = latestByFp.get(fp);
          if (
            !prev ||
            new Date(e.lastCheckedAt).getTime() >
              new Date(prev.lastCheckedAt as unknown as string | Date).getTime()
          ) {
            latestByFp.set(fp, e);
          }
        } else if (e.lastStatus && !undatedByFp.has(fp)) {
          undatedByFp.set(fp, e);
        }
      }
      res.json({
        credentials: credentials.map((c) => {
          const latest =
            latestByFp.get(c.fingerprint) ?? undatedByFp.get(c.fingerprint);
          return {
            ...c,
            coversRegistryEntries: counts.get(c.fingerprint) ?? 0,
            lastProbe: latest
              ? {
                  checkedAt: latest.lastCheckedAt ?? null,
                  display: classifyConnectionStatus(
                    latest.lastStatus,
                    latest.lastVerification,
                  ),
                }
              : {
                  checkedAt: null,
                  display: classifyConnectionStatus(null, null),
                },
          };
        }),
      });
    }),
  );

  app.put(
    "/api/admin/qvd-registry/probe-credentials",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = probeCredSetSchema.safeParse(req.body);
      if (!parsed.success) {
        return reject(res, 400, parsed.error.issues[0]?.message ?? "invalid body");
      }
      const putIsFabric = parsed.data.fingerprint
        .trim()
        .toLowerCase()
        .startsWith("fabric_warehouse:");
      if (putIsFabric) {
        const gap = fabricSignInBlocker(parsed.data);
        if (gap) {
          return reject(
            res,
            400,
            gap.code === "MISSING_CERTIFICATE"
              ? "fabric_warehouse certificate credentials require `certificatePem` (PEM certificate + private key)"
              : "fabric_warehouse credentials require `tenantId` (Entra service principal: tenant ID + client ID + client secret or certificate)",
          );
        }
      }
      let certificateNotAfter: string | null = null;
      if (parsed.data.certificatePem) {
        const extracted = extractCertificateNotAfter(parsed.data.certificatePem);
        if (!extracted.ok) {
          return reject(
            res,
            400,
            `certificatePem could not be parsed: ${extracted.error}. Export the app registration's certificate as PEM (base64, not binary DER/PFX) and paste the full bundle — certificate plus private key — unmodified.`,
            "UNPARSEABLE_CERTIFICATE",
          );
        }
        certificateNotAfter = extracted.notAfter;
      }
      await auditedRegistryMutation(
        req,
        (transactionalStorage) =>
          setProbeCredential(
            parsed.data.fingerprint,
            {
              user: parsed.data.user ?? "",
              password: parsed.data.password ?? "",
              ...(parsed.data.database ? { database: parsed.data.database } : {}),
              ...(parsed.data.trustServerCertificate
                ? { trustServerCertificate: true }
                : {}),
              ...(parsed.data.allowPlaintext ? { allowPlaintext: true } : {}),
              ...(parsed.data.tenantId ? { tenantId: parsed.data.tenantId } : {}),
              ...(putIsFabric
                ? { authMode: normalizeFabricAuthMode(parsed.data.authMode) }
                : {}),
              ...(parsed.data.certificatePem
                ? { certificatePem: parsed.data.certificatePem }
                : {}),
            },
            currentActor(req).username,
            transactionalStorage,
          ),
        () => ({
            op: "probe_credentials_updated",
            fingerprint: parsed.data.fingerprint,
            user: parsed.data.user ?? "",
            hasDatabase: !!parsed.data.database,
            hasTenantId: !!parsed.data.tenantId,
            ...(putIsFabric
              ? { authMode: normalizeFabricAuthMode(parsed.data.authMode) }
              : {}),
            ...(parsed.data.certificatePem ? { hasCertificate: true } : {}),
            ...(certificateNotAfter ? { certificateNotAfter } : {}),
            trustServerCertificate: parsed.data.trustServerCertificate === true,
            allowPlaintext: parsed.data.allowPlaintext === true,
          }),
      );
      res.json({ ok: true });
    }),
  );
}

export function registerProbeCredentialDeleteRoute(app: Express): void {
  app.delete(
    "/api/admin/qvd-registry/probe-credentials/:fingerprint",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const fp = String(req.params.fingerprint);
      if (!isValidFingerprint(fp)) {
        return reject(
          res,
          400,
          "fingerprint must be '<kind>:<host>:<port>' or 'oracle:tns:<alias>:0'",
        );
      }
      await auditedRegistryMutation(
        req,
        (transactionalStorage) =>
          deleteProbeCredential(fp, transactionalStorage),
        (deleted) =>
          deleted
            ? {
                op: "probe_credentials_cleared",
                fingerprint: fp,
              }
            : null,
      );
      res.json({ ok: true });
    }),
  );
}