/**
 * Connection-readiness routes (Task #399).
 *
 *   GET  /api/admin/connection-readiness               → last sweep snapshot (or { sweep: null })
 *   POST /api/admin/connection-readiness/sweep         → run a sweep now (admin; audited as
 *                                                        `qvd_registry_validated` by the shared
 *                                                        drift path — same engine as Validate)
 *   GET  /api/admin/connection-readiness/evidence.csv  → evidence pack, one row per connection
 *   GET  /api/admin/connection-readiness/evidence.pdf  → printable evidence pack
 *
 * The sweep endpoint deliberately reuses `runRegistryDriftCheck` — the same
 * engine behind the registry Validate button and the nightly scheduler — so
 * there is exactly ONE prober. The tri-state snapshot is persisted inside
 * that shared path; this module only reads it back.
 *
 * Auth mirrors the QVD registry surface: reads are `requireAuth` (the same
 * endpoints/statuses are already visible on the registry list), the sweep
 * trigger is admin-only (it opens sockets and uses stored sign-ins).
 * Evidence exports return 409 until a sweep has run — an empty pack would
 * be fabricated evidence.
 */
import type { Express, Request, Response } from "express";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import { appendAuditLog } from "../audit/chain";
import { runRegistryDriftCheck } from "../services/qvdRegistryDriftDetector";
import { getLastConnectionSweep } from "../services/connectionReadinessStore";
import {
  buildConnectionEvidenceModel,
  renderConnectionEvidenceCsv,
  renderConnectionEvidencePdf,
} from "../services/connectionEvidencePack";

function evidenceFilename(sweptAt: string, ext: "csv" | "pdf"): string {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(sweptAt)?.[0] ?? "latest";
  return `vizshift-connection-evidence-${day}.${ext}`;
}

export function registerConnectionReadinessRoutes(app: Express): void {
  app.get(
    "/api/admin/connection-readiness",
    requireAuth,
    asyncHandler(async (_req: Request, res: Response) => {
      const sweep = await getLastConnectionSweep();
      res.json({ sweep });
    }),
  );

  app.post(
    "/api/admin/connection-readiness/sweep",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      await runRegistryDriftCheck({
        trigger: "manual",
        actor: {
          userId: (req.user as { id?: string } | undefined)?.id ?? null,
          username: (req.user as { username?: string } | undefined)?.username ?? null,
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
        },
      });
      const sweep = await getLastConnectionSweep();
      if (!sweep) {
        // Explicit failure over a silently-empty snapshot: the probes ran,
        // but the snapshot persist failed (see server logs).
        return res.status(500).json({
          error:
            "sweep ran but no snapshot was persisted — check server logs for the connection-readiness persist failure",
        });
      }
      res.json({ sweep });
    }),
  );

  app.get(
    "/api/admin/connection-readiness/evidence.csv",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const sweep = await getLastConnectionSweep();
      if (!sweep) {
        return res
          .status(409)
          .json({ error: "no connection sweep has run yet — run a sweep first" });
      }
      const model = buildConnectionEvidenceModel(sweep);
      const csv = renderConnectionEvidenceCsv(model);
      // Task #416: the evidence pack is a compliance export — audit it.
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "file_downloaded",
        details: { op: "connection_evidence_csv", sweptAt: sweep.sweptAt },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${evidenceFilename(sweep.sweptAt, "csv")}"`,
      );
      res.send(csv);
    }),
  );

  app.get(
    "/api/admin/connection-readiness/evidence.pdf",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const sweep = await getLastConnectionSweep();
      if (!sweep) {
        return res
          .status(409)
          .json({ error: "no connection sweep has run yet — run a sweep first" });
      }
      const model = buildConnectionEvidenceModel(sweep);
      const pdf = renderConnectionEvidencePdf(model);
      await appendAuditLog({
        jobId: null,
        userId: (req.user as any)?.id ?? null,
        username: (req.user as any)?.username ?? null,
        action: "file_downloaded",
        details: { op: "connection_evidence_pdf", sweptAt: sweep.sweptAt },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${evidenceFilename(sweep.sweptAt, "pdf")}"`,
      );
      res.send(pdf);
    }),
  );
}
