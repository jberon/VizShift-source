/**
 * Readiness wizard routes — Task #164.
 *
 *   GET  /api/admin/readiness                        → snapshot of all checks + summary
 *   POST /api/admin/readiness/:id/ack                → mark a manual check complete (audited)
 *   POST /api/admin/readiness/:id/unack              → clear an acknowledgement (audited)
 *   POST /api/admin/readiness/measure-fidelity/run   → run a measured proof for one job (audited)
 *
 * Admin-only; CSRF enforced globally via X-Requested-With on writes.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { storage } from "../storage";
import { auditedGovernanceMutation } from "./governanceAudit";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import {
  computeReadiness,
  buildReadinessAttestation,
  getCheck,
  setAck,
  clearAck,
  evaluateCheck,
} from "../services/readinessChecks";
import { resolveMeasureFidelityReadinessLive } from "../services/measureFidelitySettings";
import { verdictForAggregate } from "../services/measureFidelitySelfTest";

function actor(req: Request): { userId: string | null; username: string | null } {
  const u = req.user as { id?: string; username?: string } | undefined;
  return { userId: u?.id ?? null, username: u?.username ?? null };
}

const ackBodySchema = z.object({
  note: z.string().max(500).optional(),
});

const runProofBodySchema = z.object({
  jobId: z.string().min(1).max(200),
});

export function registerReadinessRoutes(app: Express): void {
  app.get(
    "/api/admin/readiness",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const snapshot = await computeReadiness();
      res.json(snapshot);
    }),
  );

  // Go-live attestation — the honest hard-enforcement front door. The platform
  // refuses (409) to emit a "production ready" artifact while any critical
  // check is still blocking, listing exactly what remains. Read-only (no state
  // mutation, no new audit action); the attestation reflects the real, already-
  // audited check + acknowledgement state.
  app.get(
    "/api/admin/readiness/attestation",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const snapshot = await computeReadiness();
      const result = buildReadinessAttestation(snapshot);
      if (!result.ok) {
        return res.status(409).json({
          error:
            "Production readiness attestation refused — blocking checks remain.",
          code: "NOT_READY",
          blocking: result.blocking,
          blockingChecks: result.blockingChecks,
        });
      }
      const who = actor(req);
      res.json({ ...result.attestation, attestedBy: who.username ?? who.userId });
    }),
  );

  app.post(
    "/api/admin/readiness/:id/ack",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id ?? "");
      const def = getCheck(id);
      if (!def) {
        return res.status(404).json({ error: "Unknown check id", code: "NOT_FOUND" });
      }
      const parsed = ackBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ error: "Invalid body", code: "INVALID_BODY" });
      }
      const live = await evaluateCheck(def);
      if (live.status !== "manual" && live.status !== "warn") {
        return res.status(409).json({
          error:
            live.status === "fail"
              ? "Cannot acknowledge a failing check — fix the underlying issue first."
              : "Check is already passing — no acknowledgement needed.",
          code: "ACK_NOT_ALLOWED",
          status: live.status,
        });
      }
      const who = actor(req);
      // Task #416: `readiness_ack` was NOT in the audit-action CHECK
      // constraint — the row insert failed at the DB layer (the `as any`
      // hid it from tsc). Acks are governance records, so they ride the
      // canonical governance action with a details.op discriminator.
      // `note` is deliberately chained: it is the operator's risk-accept
      // justification (attestation evidence), zod-bounded to 500 chars of
      // operator-typed text — never driver/system output. The ack write
      // and its audit row commit as ONE transaction (Task #550): an audit
      // failure rolls the ack back and 500s so the operator retries.
      const ack = await auditedGovernanceMutation(
        req,
        (s) => setAck(id, who.username ?? who.userId, parsed.data.note ?? null, s),
        (ack) => ({
          action: "governance_record_updated",
          recordType: "readiness_check_ack",
          recordId: id,
          details: { op: "readiness_ack", title: def.title, note: ack.note },
        }),
      );
      res.json({ ok: true, acked: ack });
    }),
  );

  app.post(
    "/api/admin/readiness/:id/unack",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id ?? "");
      const def = getCheck(id);
      if (!def) {
        return res.status(404).json({ error: "Unknown check id", code: "NOT_FOUND" });
      }
      const cleared = await auditedGovernanceMutation(
        req,
        (s) => clearAck(id, s),
        (cleared) =>
          cleared
            ? {
                action: "governance_record_updated",
                recordType: "readiness_check_ack",
                recordId: id,
                details: { op: "readiness_unack", title: def.title },
              }
            : null,
      );
      // Idempotent 200 either way, but clearing an ack that does not exist
      // appends NO audit row (the chain must not claim an unack happened).
      res.json({ ok: true, cleared });
    }),
  );

  // Kick off a measured Qlik-vs-Power BI fidelity proof run for one
  // representative migrated job, straight from the readiness wizard —
  // so an operator no longer needs shell access to turn the honest
  // "Not yet proven / heuristic estimate" state into a measured verdict.
  // Reuses the same runner the CLI (`measure-fidelity run --job <id>`)
  // and the post-conversion worker path use, so verdict semantics never
  // drift. Admin-only + audited.
  app.post(
    "/api/admin/readiness/measure-fidelity/run",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = runProofBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res
          .status(400)
          .json({ error: "Invalid body — expected { jobId }", code: "INVALID_BODY" });
      }
      const { jobId } = parsed.data;
      const job = await storage.getConversionJob(jobId);
      if (!job) {
        return res
          .status(404)
          .json({ error: "Conversion job not found", code: "JOB_NOT_FOUND" });
      }
      // Honesty gate: refuse to "run" when the comparator config can't
      // resolve. A run in that state would just no-op into
      // off/no_xmla_endpoint/no_qlik_app and leave the operator thinking
      // they produced a measured proof when nothing was compared. Mirror
      // the card's disabled-state guidance (readiness.wouldRun === false).
      const readiness = await resolveMeasureFidelityReadinessLive();
      if (!readiness.wouldRun) {
        return res.status(409).json({
          error:
            "Measured-fidelity comparator is not configured — resolve the blockers first.",
          code: "COMPARATOR_NOT_READY",
          blockers: readiness.blockers,
        });
      }
      const { runMeasureFidelity } = await import(
        "../services/measureFidelityRunner"
      );
      const outcome = await runMeasureFidelity({ jobId });
      const agg = await storage
        .getMeasureFidelityAggregate(jobId)
        .catch(() => null);
      const verdict = verdictForAggregate(agg);
      const who = actor(req);
      await storage.createAuditLog({
        userId: who.userId,
        username: who.username,
        action: "measure_fidelity_run",
        details: {
          jobId,
          source: "readiness_wizard",
          status: outcome.status,
          comparedMeasures: outcome.comparedMeasures,
          insertedSamples: outcome.insertedSamples,
          measured: verdict.measured,
          dataPct: verdict.dataPct,
          message: outcome.message ?? null,
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      } as any);
      res.json({ ok: true, outcome, verdict });
    }),
  );
}
