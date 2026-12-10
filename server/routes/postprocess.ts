/**
 * Task #61 — Windows PBIX postprocess sidecar HTTPS API.
 *
 * Service-token endpoints consumed by the standalone Windows agent
 * (see `tools/postprocess-sidecar/sidecar.ps1`):
 *
 *   POST /api/postprocess/jobs/claim                 — claim next pending job
 *   POST /api/postprocess/jobs/:id/pbix              — download generated PBIX (POST so CSRF + state-changing)
 *   POST /api/postprocess/jobs/:id/result            — upload terminal status
 *   POST /api/postprocess/jobs/:id/validated-pbix    — upload validated PBIX bytes (raw octet-stream)
 *
 * Plus an authenticated analyst-facing endpoint:
 *
 *   GET  /api/postprocess/jobs/by-conversion/:conversionJobId
 *     (analyst+, feeds the "View postprocess log" dialog)
 *
 * Service-token auth (constant-time compare of `Bearer <token>`
 * against `POSTPROCESS_SERVICE_TOKEN` env var) mirrors the watcher
 * pattern in `server/routes/watcherIngest.ts`. Same minimum length
 * requirement (≥32 chars) so a typo / placeholder can't accidentally
 * unlock the queue. All sidecar endpoints are POST (including
 * download) so they count as state-changing and play nicely with the
 * CSRF middleware exemption for service tokens.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { asyncHandler } from "../middleware/errorHandler";
import { storage } from "../storage";
import { getStorageAdapter } from "../storage-adapter";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { requireScope } from "../middleware/scope";
import { appendAuditLog } from "../audit/chain";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import { checkServiceBearer, parseContentLength } from "../lib/serviceTokenAuth";
import { generatePBIXFile } from "../conversion";
import {
  redactPostprocessLog,
  redactPostprocessDetails,
} from "../services/postprocessLogRedaction";
import { pbixPostprocessStatusEnum } from "@shared/schema";
import type { ConversionReport } from "@shared/schema";

const MAX_VALIDATED_PBIX_BYTES = 500 * 1024 * 1024; // 500 MB — same as upload limit

function checkBearer(req: Request): boolean {
  return checkServiceBearer(req, process.env.POSTPROCESS_SERVICE_TOKEN);
}

const claimBodySchema = z.object({
  workerId: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[A-Za-z0-9._:@\-]+$/, "workerId must be alphanumeric/._:@-"),
});

// Terminal statuses the sidecar is allowed to report. `pending` /
// `running` are queue-internal and must never come back from a
// worker — restricting at the route preserves queue invariants
// even if a future sidecar revision drifts the enum it sends.
const TERMINAL_STATUSES = new Set([
  "passed",
  "refresh_failed",
  "measure_compile_failed",
  "desktop_open_failed",
  "sidecar_error",
]);

const resultBodySchema = z.object({
  workerId: z.string().min(1).max(255),
  status: pbixPostprocessStatusEnum.refine(
    (s) => TERMINAL_STATUSES.has(s),
    { message: "status must be a terminal value (passed | refresh_failed | measure_compile_failed | desktop_open_failed | sidecar_error)" },
  ),
  errorMessage: z.string().max(8000).optional().nullable(),
  validatedPbixPath: z.string().max(1024).optional().nullable(),
  postprocessLog: z.string().max(64_000).optional().nullable(),
  details: z.record(z.unknown()).optional().nullable(),
});

export function registerPostprocessRoutes(app: Express): void {
  // Generated-artifact download for the PBIX measure evaluator. This is
  // intentionally independent of the postprocess claim lease: one evaluator
  // request must never steal or terminally wedge the durable validation job.
  app.post(
    "/api/postprocess/evaluate/:conversionJobId/pbix",
    asyncHandler(async (req: Request, res: Response) => {
      if (!checkBearer(req)) {
        return res.status(401).json({ error: "invalid or missing service token" });
      }
      const job = await storage.getConversionJob(String(req.params.conversionJobId));
      if (!job) return res.status(404).json({ error: "conversion job not found" });
      if (job.status !== "completed" && job.status !== "completed_unverified") {
        return res.status(409).json({ error: "conversion is not complete" });
      }
      if (!job.outputFilePath) {
        return res.status(409).json({ error: "generated PBIX artifact is unavailable" });
      }
      const buffer = await getStorageAdapter().readObject(job.outputFilePath);
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Length", String(buffer.length));
      return res.end(buffer);
    }),
  );

  // 1) Claim — sidecar polls this to grab the next pending row.
  app.post(
    "/api/postprocess/jobs/claim",
    asyncHandler(async (req: Request, res: Response) => {
      if (!checkBearer(req)) {
        return res.status(401).json({ error: "invalid or missing service token" });
      }
      const parsed = claimBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "invalid body", issues: parsed.error.issues });
      }
      const job = await storage.claimNextPendingPbixPostprocessJob(parsed.data.workerId);
      if (!job) {
        return res.json({ claimed: false });
      }
      // Best-effort audit. The row is already `running` and stamped
      // to this worker — if the audit chain is briefly unavailable
      // we MUST NOT 500 the sidecar (that would leave the row
      // wedged in `running` because the sidecar never learned it
      // owned it). Falling back to a warn keeps the queue moving;
      // a missing chain link is detected by the audit-chain
      // verifier, not by this endpoint.
      try {
        await appendAuditLog({
          jobId: job.jobId,
          userId: null,
          username: "postprocess-sidecar",
          action: "pbix_postprocess_claimed",
          details: { postprocessId: job.id, workerId: parsed.data.workerId, attempts: job.attempts },
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
        });
      } catch (auditErr) {
        console.warn(
          `[postprocess] claim audit failed for ${job.id}: ${(auditErr as Error).message}`,
        );
      }
      return res.json({
        claimed: true,
        job: {
          id: job.id,
          jobId: job.jobId,
          outputFileName: job.outputFileName,
          outputFilePath: job.outputFilePath,
          attempts: job.attempts,
        },
      });
    }),
  );

  // 2) Download PBIX bytes for a claimed postprocess job. Sidecar
  //    must own the row (worker_id match) — prevents a leaked token
  //    from exfiltrating arbitrary PBIX files.
  app.post(
    "/api/postprocess/jobs/:id/pbix",
    asyncHandler(async (req: Request, res: Response) => {
      if (!checkBearer(req)) {
        return res.status(401).json({ error: "invalid or missing service token" });
      }
      const workerId = (req.body?.workerId ?? "").toString();
      if (!workerId) return res.status(400).json({ error: "workerId required" });
      const id = String(req.params.id);
      const pp = await storage.getPbixPostprocessJob(id);
      if (!pp) return res.status(404).json({ error: "postprocess job not found" });
      if (pp.workerId !== workerId) {
        return res.status(403).json({ error: "postprocess job not owned by this worker" });
      }
      // Read the immutable bytes persisted by the mandatory worker build.
      // Regenerating here would let later theme/registry setting changes make
      // the sidecar validate a model different from the completed conversion.
      const buffer = await getStorageAdapter().readObject(pp.outputFilePath);
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${pp.outputFileName.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
      );
      res.setHeader("Content-Length", String(buffer.length));
      return res.end(buffer);
    }),
  );

  // 3) Result — sidecar reports terminal status. Stamps the
  //    conversion report so the UI badge updates without a fresh
  //    reconciliation pass; uploads validated PBIX bytes when
  //    provided as a separate metadata-only field (sidecar uploads
  //    the file out-of-band via the storage adapter or via a
  //    follow-up multipart endpoint — out of scope for this slice).
  app.post(
    "/api/postprocess/jobs/:id/result",
    asyncHandler(async (req: Request, res: Response) => {
      if (!checkBearer(req)) {
        return res.status(401).json({ error: "invalid or missing service token" });
      }
      const parsed = resultBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "invalid body", issues: parsed.error.issues });
      }
      // Redact connection strings, bearer tokens, and password KV
      // pairs out of TE / refresh diagnostics BEFORE persistence.
      // Analysts can still read genuine compile errors via the
      // "View postprocess log" dialog without seeing test-source
      // credentials that the sidecar's Tabular Editor scripts may
      // echo back through stdout.
      const updated = await storage.recordPbixPostprocessResult({
        id: String(req.params.id),
        workerId: parsed.data.workerId,
        status: parsed.data.status,
        errorMessage: redactPostprocessLog(parsed.data.errorMessage ?? null),
        validatedPbixPath: parsed.data.validatedPbixPath ?? null,
        postprocessLog: redactPostprocessLog(parsed.data.postprocessLog ?? null),
        details: redactPostprocessDetails(parsed.data.details ?? null),
      });
      if (!updated) {
        return res
          .status(409)
          .json({ error: "postprocess job not owned by this worker (re-claimed?)" });
      }

      // Best-effort stamp on the conversion report so the UI badge
      // updates immediately. A failure here MUST NOT roll back the
      // postprocess result write — the postprocess row is the
      // source of truth and the UI can fall back to it.
      try {
        const job = await storage.getConversionJob(updated.jobId);
        if (job && TERMINAL_STATUSES.has(updated.status)) {
          const report = (job.conversionReport ?? {}) as ConversionReport;
          const startedAt = updated.claimedAt ? new Date(updated.claimedAt).getTime() : null;
          const completedAt = updated.completedAt
            ? new Date(updated.completedAt).getTime()
            : Date.now();
          const durationMs = startedAt ? Math.max(0, completedAt - startedAt) : null;
          report.pbixPostprocess = {
            status: updated.status,
            completedAt: updated.completedAt
              ? new Date(updated.completedAt).toISOString()
              : new Date().toISOString(),
            errorMessage: updated.errorMessage ?? null,
            durationMs,
          };
          // Task #129 — promote `completed_unverified` → `completed`
          // when the sidecar that was DOWN at completion time has
          // now passed its check. Only safe when the conversion was
          // skipped specifically because of THIS sidecar fleet (not
          // the visual-fidelity one), and only when the visual-
          // fidelity fleet is no longer in the skip list.
          const updates: Partial<typeof job> & {
            conversionReport: typeof report;
          } = { conversionReport: report };
          if (
            job.status === "completed_unverified" &&
            updated.status === "passed" &&
            report.sidecarValidation?.downFleets.includes("pbix_postprocess")
          ) {
            const remaining = report.sidecarValidation.downFleets.filter(
              (f) => f !== "pbix_postprocess",
            );
            if (remaining.length === 0) {
              updates.status = "completed";
              delete report.sidecarValidation;
            } else {
              report.sidecarValidation = {
                ...report.sidecarValidation,
                downFleets: remaining as Array<"pbix_postprocess" | "visual_fidelity">,
              };
            }
          }
          await storage.updateConversionJob(updated.jobId, updates);
        }
      } catch {
        /* swallowed — UI fallback path keeps things consistent. */
      }

      try {
        await appendAuditLog({
          jobId: updated.jobId,
          userId: null,
          username: "postprocess-sidecar",
          action:
            updated.status === "passed"
              ? "pbix_postprocess_completed"
              : "pbix_postprocess_failed",
          details: {
            postprocessId: updated.id,
            status: updated.status,
            attempts: updated.attempts,
            ...(updated.errorMessage ? { errorMessage: updated.errorMessage } : {}),
          },
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
        });
      } catch (auditErr) {
        console.warn(
          `[postprocess] result audit failed for ${updated.id}: ${(auditErr as Error).message}`,
        );
      }
      return res.json({ ok: true, id: updated.id, status: updated.status });
    }),
  );

  // 4) Validated-PBIX upload — sidecar streams the post-refresh PBIX
  //    bytes back so analysts can download the artifact that actually
  //    opened + refreshed in Power BI Desktop. Raw octet-stream body
  //    (multer-free, mirrors the upload route's lengthLimitedStream
  //    pattern). Per G10, the file is stored under a per-job UUID
  //    prefix; the original filename never becomes a path component.
  //    Worker_id query param must match the row's owner.
  app.post(
    "/api/postprocess/jobs/:id/validated-pbix",
    asyncHandler(async (req: Request, res: Response) => {
      if (!checkBearer(req)) {
        return res.status(401).json({ error: "invalid or missing service token" });
      }
      const workerId = String(req.query.workerId ?? "");
      if (!workerId) return res.status(400).json({ error: "workerId required" });
      const ppId = String(req.params.id);
      const pp = await storage.getPbixPostprocessJob(ppId);
      if (!pp) return res.status(404).json({ error: "postprocess job not found" });
      if (pp.workerId !== workerId) {
        return res.status(403).json({ error: "postprocess job not owned by this worker" });
      }
      const cl = parseContentLength(req);
      if (!cl.ok) {
        return res.status(400).json({ error: cl.error, code: cl.code });
      }
      if (cl.value > MAX_VALIDATED_PBIX_BYTES) {
        return res.status(413).json({ error: "validated PBIX exceeds size limit" });
      }
      const chunks: Buffer[] = [];
      let total = 0;
      // Stream the body with deterministic oversize / abort handling.
      // We attach data/end/error/close/aborted listeners so a client
      // hangup or an oversize chunk both resolve to a clear status
      // (413 / 400) instead of a hung socket. `destroy(err)` short-
      // circuits the stream with a typed error the promise catches.
      class UploadTooLarge extends Error {
        readonly code = "UPLOAD_TOO_LARGE";
      }
      class UploadAborted extends Error {
        readonly code = "UPLOAD_ABORTED";
      }
      try {
        await new Promise<void>((resolve, reject) => {
          const onData = (chunk: Buffer) => {
            total += chunk.length;
            if (total > MAX_VALIDATED_PBIX_BYTES) {
              req.destroy(new UploadTooLarge("validated PBIX exceeds size limit"));
              return;
            }
            chunks.push(chunk);
          };
          req.on("data", onData);
          req.on("end", () => resolve());
          req.on("error", (e) => reject(e));
          req.on("aborted", () => reject(new UploadAborted("client aborted upload")));
          req.on("close", () => {
            if (!req.complete) reject(new UploadAborted("connection closed mid-upload"));
          });
        });
      } catch (streamErr) {
        if (streamErr instanceof UploadTooLarge) {
          return res.status(413).json({ error: streamErr.message, code: streamErr.code });
        }
        if (streamErr instanceof UploadAborted) {
          return res.status(400).json({ error: streamErr.message, code: streamErr.code });
        }
        throw streamErr;
      }
      if (total === 0) {
        return res.status(400).json({ error: "empty body" });
      }
      const adapter = getStorageAdapter();
      const stored = await adapter.putBuffer(Buffer.concat(chunks), {
        contentType: "application/octet-stream",
      });
      // Task #73 v2 — provenance for OUTPUT blobs. The validated
      // PBIX is encrypted-at-rest the same way uploaded sources
      // are; record envelope metadata into the audit chain so
      // every encrypted blob has cryptographically-anchored
      // provenance regardless of which table owns its path.
      if (stored.envelopeMetadata) {
        try {
          await appendAuditLog({
            jobId: ppId,
            userId: null,
            username: "postprocess-sidecar",
            action: "blob_encrypted",
            details: {
              objectPath: stored.objectPath,
              blobClass: "pbix_validated",
              kekProvider: stored.envelopeMetadata.kekProvider,
              kekVersion: stored.envelopeMetadata.kekVersion,
              plainSize: stored.envelopeMetadata.plainSize,
            },
            ipAddress: safeReqIp(req),
            userAgent: safeReqHeader(req, "user-agent"),
          });
        } catch (auditErr) {
          console.warn(
            `[postprocess] blob_encrypted audit failed for ${ppId}: ${(auditErr as Error).message}`,
          );
        }
      }
      // Use the dedicated path-only updater so the upload step does
      // NOT stamp `completed_at` or shuffle terminal-result fields.
      // Status / errorMessage / postprocessLog are owned exclusively
      // by `/result`; this keeps lifecycle semantics clean even when
      // the validated-pbix upload arrives before the terminal result.
      const updated = await storage.recordPbixPostprocessValidatedPath({
        id: ppId,
        workerId,
        validatedPbixPath: stored.objectPath,
      });
      if (!updated) {
        return res
          .status(409)
          .json({ error: "postprocess job not owned by this worker (re-claimed?)" });
      }
      return res.json({ ok: true, validatedPbixPath: stored.objectPath, bytes: total });
    }),
  );

  // 5) Postprocess log retrieval for analysts. Authenticated route
  //    (no service token) — surfaced behind the "View postprocess
  //    log" link on the conversion report dialog. Returns the
  //    persisted Tabular Editor / refresh log so an analyst can
  //    diagnose a measure_compile_failed without RDPing into the
  //    sidecar host.
  app.get(
    "/api/postprocess/jobs/by-conversion/:conversionJobId",
    requireAuth,
    requireMinRole("analyst"),
    requireScope({
      resolveJob: async (r: Request) => {
        const id = String(r.params.conversionJobId ?? "");
        if (!id) return null;
        const job = await storage.getConversionJob(id);
        if (!job) return null;
        return { id: job.id, department: job.department, dataClass: job.dataClass };
      },
    }),
    asyncHandler(async (req: Request, res: Response) => {
      const pp = await storage.getPbixPostprocessJobByConversionId(
        String(req.params.conversionJobId),
      );
      // Absence is a normal state (most conversions never enter postprocess),
      // not an error: return 200/null instead of 404 so the report dialog's
      // best-effort probe doesn't spray red 404s into the browser console on
      // every open. Both client queries treat null as "no postprocess row".
      if (!pp) return res.json(null);
      // Trim the `worker_id` so we don't leak the operator's
      // internal hostname pattern through the analyst surface.
      return res.json({
        id: pp.id,
        jobId: pp.jobId,
        status: pp.status,
        attempts: pp.attempts,
        completedAt: pp.completedAt,
        errorMessage: pp.errorMessage,
        validatedPbixPath: pp.validatedPbixPath,
        postprocessLog: pp.postprocessLog,
        details: pp.details,
      });
    }),
  );
}
