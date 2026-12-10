/**
 * Task #62 — Visual fidelity smoke test HTTPS API.
 *
 * Two surfaces:
 *
 *   1) Service-token endpoints consumed by the Windows render sidecar
 *      (`tools/visualfidelity-sidecar/sidecar.ps1`):
 *
 *      POST /api/visual-fidelity/jobs/claim          — claim next pending
 *      POST /api/visual-fidelity/jobs/:id/pbix       — download PBIX bytes
 *      POST /api/visual-fidelity/jobs/:id/page       — upload rendered PNG; runs diff
 *      POST /api/visual-fidelity/jobs/:id/result     — report terminal status
 *
 *   2) Authenticated analyst/admin endpoints:
 *
 *      GET    /api/visual-fidelity/jobs/by-conversion/:conversionJobId
 *      POST   /api/visual-fidelity/baselines/:conversionJobId   (multipart upload)
 *      DELETE /api/visual-fidelity/baselines/:conversionJobId/:sheetId
 *      GET    /api/visual-fidelity/threshold     (admin)
 *      PUT    /api/visual-fidelity/threshold     (admin)
 *      DELETE /api/visual-fidelity/threshold     (admin)
 *      GET    /api/visual-fidelity/objects/:objectKey   (signed read-through)
 *
 * Service-token auth (`VISUAL_FIDELITY_SERVICE_TOKEN`, ≥32 chars,
 * constant-time compare) mirrors the postprocess pattern. All audit
 * writes are wrapped in try/catch so an audit chain hiccup never
 * wedges a row in `running` (same fail-safe as Task #61).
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
import { diffPngBuffers } from "../services/visualDiff";
import {
  loadVisualFidelityThreshold,
  loadVisualFidelityThresholdMeta,
  saveVisualFidelityThreshold,
  clearVisualFidelityThreshold,
} from "../services/visualFidelitySettings";
import {
  visualFidelityStatusEnum,
  VISUAL_FIDELITY_DEFAULT_THRESHOLD,
  type ConversionReport,
  type VisualFidelityPageStatus,
} from "@shared/schema";

const MAX_PAGE_PNG_BYTES = 25 * 1024 * 1024; // 25 MB per rendered page
const MAX_BASELINE_PNG_BYTES = 25 * 1024 * 1024;

function checkBearer(req: Request): boolean {
  return checkServiceBearer(req, process.env.VISUAL_FIDELITY_SERVICE_TOKEN);
}

const claimBodySchema = z.object({
  workerId: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[A-Za-z0-9._:@\-]+$/, "workerId must be alphanumeric/._:@-"),
});

/**
 * Identifier shape shared across baseline + page endpoints. Cap matches
 * the NVARCHAR(255) column width on visual_baselines / visual_fidelity_
 * pages. Charset rejects path traversal sequences and DB control chars.
 */
const sheetIdentifierSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .regex(/^[\w .,\-:#()/[\]&]+$/, "invalid characters in identifier");

const pageUploadQuerySchema = z.object({
  workerId: z.string().min(1).max(255),
  pageName: sheetIdentifierSchema,
  matchedSheetId: sheetIdentifierSchema.optional(),
  /**
   * When `failed=1`, the sidecar is reporting that this page could
   * not be rendered or uploaded. The route persists a single
   * `render_failed` row (with no PNG body) so the per-page table
   * surfaces the failure instead of silently dropping the page.
   */
  failed: z
    .union([z.literal("1"), z.literal("true")])
    .optional()
    .transform((v) => v != null),
  failureMessage: z.string().max(2000).optional(),
});

const baselineUploadQuerySchema = z.object({
  sheetId: sheetIdentifierSchema,
  sheetName: sheetIdentifierSchema,
});

const TERMINAL_STATUSES = new Set<string>([
  "passed",
  "partial",
  "render_failed",
  "sidecar_error",
  "no_baseline",
]);

const resultBodySchema = z.object({
  workerId: z.string().min(1).max(255),
  status: visualFidelityStatusEnum.refine(
    (s) => TERMINAL_STATUSES.has(s),
    { message: "status must be a terminal value" },
  ),
  errorMessage: z.string().max(8000).optional().nullable(),
  renderLog: z.string().max(64_000).optional().nullable(),
  details: z.record(z.unknown()).optional().nullable(),
});

/** Fold per-page diff_status into the outer fidelity status envelope. */
function summarize(
  pages: { diffStatus: VisualFidelityPageStatus; requiresReview: boolean }[],
) {
  const total = pages.length;
  const passed = pages.filter((p) => p.diffStatus === "passed").length;
  const review = pages.filter((p) => p.requiresReview).length;
  return { total, passed, review };
}

/** Stream a length-bounded request body into a Buffer. */
async function readBoundedBody(req: Request, max: number): Promise<Buffer> {
  const cl = parseContentLength(req);
  if (!cl.ok) {
    throw Object.assign(new Error(cl.error), { code: cl.code });
  }
  if (cl.value > max) {
    throw Object.assign(new Error("body exceeds size limit"), { code: "TOO_LARGE" });
  }
  const chunks: Buffer[] = [];
  let total = 0;
  await new Promise<void>((resolve, reject) => {
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > max) {
        req.destroy(Object.assign(new Error("body exceeds size limit"), { code: "TOO_LARGE" }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve());
    req.on("error", (e) => reject(e));
    req.on("aborted", () => reject(Object.assign(new Error("aborted"), { code: "ABORTED" })));
    req.on("close", () => {
      if (!req.complete) reject(Object.assign(new Error("closed"), { code: "ABORTED" }));
    });
  });
  return Buffer.concat(chunks);
}

export function registerVisualFidelityRoutes(app: Express): void {
  // ---- 1) Sidecar claim ------------------------------------------
  app.post(
    "/api/visual-fidelity/jobs/claim",
    asyncHandler(async (req: Request, res: Response) => {
      if (!checkBearer(req)) {
        return res.status(401).json({ error: "invalid or missing service token" });
      }
      const parsed = claimBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "invalid body", issues: parsed.error.issues });
      }
      const job = await storage.claimNextPendingVisualFidelityJob(parsed.data.workerId);
      if (!job) return res.json({ claimed: false });
      const baselines = await storage.listVisualBaselinesForJob(job.jobId);
      const threshold = await loadVisualFidelityThreshold();
      try {
        await appendAuditLog({
          jobId: job.jobId,
          userId: null,
          username: "visual-fidelity-sidecar",
          action: "visual_fidelity_claimed",
          details: { fidelityId: job.id, workerId: parsed.data.workerId, attempts: job.attempts },
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
        });
      } catch (auditErr) {
        console.warn(
          `[visual-fidelity] claim audit failed for ${job.id}: ${(auditErr as Error).message}`,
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
        threshold,
        baselines: baselines.map((b) => ({
          sheetId: b.sheetId,
          sheetName: b.sheetName,
          source: b.source,
        })),
      });
    }),
  );

  // ---- 2) Sidecar PBIX download ----------------------------------
  app.post(
    "/api/visual-fidelity/jobs/:id/pbix",
    asyncHandler(async (req: Request, res: Response) => {
      if (!checkBearer(req)) {
        return res.status(401).json({ error: "invalid or missing service token" });
      }
      const workerId = (req.body?.workerId ?? "").toString();
      if (!workerId) return res.status(400).json({ error: "workerId required" });
      const id = String(req.params.id);
      const fj = await storage.getVisualFidelityJob(id);
      if (!fj) return res.status(404).json({ error: "fidelity job not found" });
      if (fj.workerId !== workerId) {
        return res.status(403).json({ error: "fidelity job not owned by this worker" });
      }
      const conv = await storage.getConversionJob(fj.jobId);
      if (!conv) return res.status(404).json({ error: "conversion job not found" });
      // Task #135 — pass the QVD registry + materialized-Parquet lookups
      // so the regenerated bytes match what the worker stamped on mFidelity.
      const { buildQvdLookup, qvdLookupCtxForJob } = await import("../services/qvdRegistryLookup");
      const { buildMaterializedQvdLookup } = await import("../services/qvdMaterializedRegistry");
      // Task #417 — thread the persisted upload fingerprint (bare .qvd only)
      // so hash-pinned mappings bind the same way the original build did.
      const vfQvdLookup = await buildQvdLookup(qvdLookupCtxForJob(conv)).catch(() => undefined);
      const vfMaterialized = (await buildMaterializedQvdLookup().catch(() => null)) ?? undefined;
      const buffer = await generatePBIXFile(conv, undefined, vfQvdLookup, undefined, vfMaterialized);
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${fj.outputFileName.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
      );
      res.setHeader("Content-Length", String(buffer.length));
      return res.end(buffer);
    }),
  );

  // ---- 3) Sidecar per-page upload (raw octet-stream) -------------
  //
  //   POST /api/visual-fidelity/jobs/:id/page
  //     ?workerId=...&pageName=...&matchedSheetId=...
  //     body: PNG bytes
  //
  // Server runs the diff against the matched baseline (if any),
  // uploads heatmap to object storage, and writes a single
  // visual_fidelity_pages row.
  app.post(
    "/api/visual-fidelity/jobs/:id/page",
    asyncHandler(async (req: Request, res: Response) => {
      if (!checkBearer(req)) {
        return res.status(401).json({ error: "invalid or missing service token" });
      }
      const queryParsed = pageUploadQuerySchema.safeParse({
        workerId: req.query.workerId,
        pageName: req.query.pageName,
        matchedSheetId: req.query.matchedSheetId,
        failed: req.query.failed,
        failureMessage: req.query.failureMessage,
      });
      if (!queryParsed.success) {
        return res
          .status(400)
          .json({ error: "invalid query params", issues: queryParsed.error.issues });
      }
      const {
        workerId,
        pageName,
        matchedSheetId = null,
        failed,
        failureMessage,
      } = queryParsed.data;

      const fj = await storage.getVisualFidelityJob(String(req.params.id));
      if (!fj) return res.status(404).json({ error: "fidelity job not found" });
      if (fj.workerId !== workerId) {
        return res.status(403).json({ error: "fidelity job not owned by this worker" });
      }

      // Sidecar-reported render/upload failure path: persist a stub
      // row so the per-page table surfaces the failure instead of
      // silently dropping the page.
      if (failed) {
        const failedRow = await storage.recordVisualFidelityPage({
          fidelityJobId: fj.id,
          workerId,
          pageName,
          matchedSheetId,
          renderObjectKey: null,
          baselineObjectKey: null,
          heatmapObjectKey: null,
          ssimScore: null,
          pixelDiffScore: null,
          combinedScore: null,
          requiresReview: true,
          diffStatus: "render_failed",
          errorMessage: failureMessage ?? "sidecar reported render/upload failure",
          width: null,
          height: null,
        });
        if (!failedRow) {
          return res
            .status(409)
            .json({ error: "fidelity job not owned by this worker (re-claimed?)" });
        }
        return res.json({
          ok: true,
          page: {
            id: failedRow.id,
            pageName: failedRow.pageName,
            diffStatus: failedRow.diffStatus,
            combinedScore: null,
            ssimScore: null,
            pixelDiffScore: null,
            requiresReview: true,
            renderObjectKey: null,
            baselineObjectKey: null,
            heatmapObjectKey: null,
          },
        });
      }

      let renderedPng: Buffer;
      try {
        renderedPng = await readBoundedBody(req, MAX_PAGE_PNG_BYTES);
      } catch (e) {
        const err = e as { code?: string; message?: string };
        if (err.code === "TOO_LARGE") return res.status(413).json({ error: err.message });
        if (err.code === "ABORTED") return res.status(400).json({ error: err.message });
        if (err.code === "INVALID_CONTENT_LENGTH") {
          return res.status(400).json({ error: err.message, code: err.code });
        }
        throw e;
      }
      if (renderedPng.length === 0) return res.status(400).json({ error: "empty body" });

      const adapter = getStorageAdapter();
      const renderedStored = await adapter.putBuffer(renderedPng, {
        contentType: "image/png",
      });
      if (renderedStored.envelopeMetadata) {
        await appendAuditLog({
          jobId: fj.jobId,
          userId: null,
          username: "visual-fidelity-sidecar",
          action: "blob_encrypted",
          details: {
            objectPath: renderedStored.objectPath,
            blobClass: "rendered_page",
            kekProvider: renderedStored.envelopeMetadata.kekProvider,
            kekVersion: renderedStored.envelopeMetadata.kekVersion,
            plainSize: renderedStored.envelopeMetadata.plainSize,
          },
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
        }).catch((e) =>
          console.warn(`[visualFidelity] blob_encrypted audit failed: ${(e as Error).message}`),
        );
      }

      // Look up the baseline. If matchedSheetId not supplied, fall
      // back to a name-based match against listVisualBaselinesForJob
      // (case-insensitive, whitespace-collapsed).
      const baselines = await storage.listVisualBaselinesForJob(fj.jobId);
      let baseline = matchedSheetId
        ? baselines.find((b) => b.sheetId === matchedSheetId)
        : undefined;
      if (!baseline) {
        const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
        baseline = baselines.find((b) => norm(b.sheetName) === norm(pageName));
      }

      let diffStatus: VisualFidelityPageStatus = "no_baseline";
      let ssim: number | null = null;
      let pixelDiff: number | null = null;
      let combined: number | null = null;
      let heatmapKey: string | null = null;
      let baselineKey: string | null = null;
      let width: number | null = null;
      let height: number | null = null;
      let errorMessage: string | null = null;
      let requiresReview = false;

      if (baseline) {
        baselineKey = baseline.imageObjectKey;
        try {
          const baselineBytes = await adapter.readObject(baseline.imageObjectKey);
          const threshold = await loadVisualFidelityThreshold();
          const result = diffPngBuffers(baselineBytes, renderedPng);
          ssim = result.ssimScore;
          pixelDiff = result.pixelDiffScore;
          combined = result.combinedScore;
          width = result.width;
          height = result.height;
          const heatmapStored = await adapter.putBuffer(result.heatmap, {
            contentType: "image/png",
          });
          heatmapKey = heatmapStored.objectPath;
          if (heatmapStored.envelopeMetadata) {
            await appendAuditLog({
              jobId: fj.jobId,
              userId: null,
              username: "visual-fidelity-sidecar",
              action: "blob_encrypted",
              details: {
                objectPath: heatmapStored.objectPath,
                blobClass: "diff_heatmap",
                kekProvider: heatmapStored.envelopeMetadata.kekProvider,
                kekVersion: heatmapStored.envelopeMetadata.kekVersion,
                plainSize: heatmapStored.envelopeMetadata.plainSize,
              },
              ipAddress: safeReqIp(req),
              userAgent: safeReqHeader(req, "user-agent"),
            }).catch((e) =>
              console.warn(
                `[visualFidelity] blob_encrypted audit failed: ${(e as Error).message}`,
              ),
            );
          }
          if (combined >= threshold) {
            diffStatus = "passed";
            requiresReview = false;
          } else {
            diffStatus = "review";
            requiresReview = true;
          }
        } catch (e) {
          diffStatus = "diff_failed";
          errorMessage = (e as Error).message ?? "diff failed";
        }
      }

      const pageRow = await storage.recordVisualFidelityPage({
        fidelityJobId: fj.id,
        workerId,
        pageName,
        matchedSheetId: baseline?.sheetId ?? matchedSheetId ?? null,
        renderObjectKey: renderedStored.objectPath,
        baselineObjectKey: baselineKey,
        heatmapObjectKey: heatmapKey,
        ssimScore: ssim,
        pixelDiffScore: pixelDiff,
        combinedScore: combined,
        requiresReview,
        diffStatus,
        errorMessage,
        width,
        height,
      });
      if (!pageRow) {
        return res
          .status(409)
          .json({ error: "fidelity job not owned by this worker (re-claimed?)" });
      }
      return res.json({
        ok: true,
        page: {
          id: pageRow.id,
          pageName: pageRow.pageName,
          diffStatus: pageRow.diffStatus,
          combinedScore: pageRow.combinedScore,
          ssimScore: pageRow.ssimScore,
          pixelDiffScore: pageRow.pixelDiffScore,
          requiresReview: pageRow.requiresReview,
          renderObjectKey: pageRow.renderObjectKey,
          baselineObjectKey: pageRow.baselineObjectKey,
          heatmapObjectKey: pageRow.heatmapObjectKey,
        },
      });
    }),
  );

  // ---- 4) Sidecar terminal result --------------------------------
  app.post(
    "/api/visual-fidelity/jobs/:id/result",
    asyncHandler(async (req: Request, res: Response) => {
      if (!checkBearer(req)) {
        return res.status(401).json({ error: "invalid or missing service token" });
      }
      const parsed = resultBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "invalid body", issues: parsed.error.issues });
      }
      // Server-side terminal-status derivation. The sidecar reports
      // its own view, but the route is the authoritative source: if
      // every page came back as `no_baseline` (because no Qlik
      // baselines were available for this conversion), override the
      // outer envelope to `no_baseline` regardless of what the
      // sidecar said. Likewise an all-`render_failed` outcome
      // collapses to `render_failed`. This keeps the documented
      // status semantics consistent even if a sidecar version mis-
      // classifies its terminal state.
      const fidelityId = String(req.params.id);
      const fjForDerive = await storage.getVisualFidelityJob(fidelityId);
      const existingPages = fjForDerive
        ? (await storage.listVisualFidelityPagesForJob(fjForDerive.jobId)).filter(
            (p) => p.fidelityJobId === fidelityId,
          )
        : [];
      let derivedStatus = parsed.data.status;
      if (existingPages.length > 0) {
        const allNoBaseline = existingPages.every((p) => p.diffStatus === "no_baseline");
        const allRenderFailed = existingPages.every((p) => p.diffStatus === "render_failed");
        if (allNoBaseline && derivedStatus === "passed") derivedStatus = "no_baseline";
        else if (allRenderFailed) derivedStatus = "render_failed";
      } else if (derivedStatus === "passed") {
        // Sidecar reported success but produced zero page rows — that
        // is only legitimate if there were also zero baselines (a
        // no-op smoke test). Fold to `no_baseline` so the operator
        // doesn't see a misleading green status.
        derivedStatus = "no_baseline";
      }

      const updated = await storage.recordVisualFidelityResult({
        id: fidelityId,
        workerId: parsed.data.workerId,
        status: derivedStatus,
        errorMessage: parsed.data.errorMessage ?? null,
        renderLog: parsed.data.renderLog ?? null,
        details: parsed.data.details ?? null,
      });
      if (!updated) {
        return res
          .status(409)
          .json({ error: "fidelity job not owned by this worker (re-claimed?)" });
      }

      // Best-effort stamp on the conversion report so the UI tab can
      // render counts without an extra round-trip. Same pattern as
      // postprocess: a failure here does NOT roll back the result
      // write — the fidelity row is the source of truth.
      try {
        const conv = await storage.getConversionJob(updated.jobId);
        if (conv) {
          const report = (conv.conversionReport ?? {}) as ConversionReport;
          const threshold = await loadVisualFidelityThreshold();
          // Persist the per-page summary (with the explicit
          // requires_visual_review flag) on the conversion report so
          // downstream consumers can act on it without a second
          // round-trip. Source of truth remains visual_fidelity_pages.
          const pagesSummary = existingPages.map((p) => ({
            pageName: p.pageName,
            diffStatus: p.diffStatus,
            combinedScore: p.combinedScore,
            requiresVisualReview:
              p.requiresReview === true ||
              (p.combinedScore != null && p.combinedScore < threshold),
          }));
          // Task #129 — promote `completed_unverified` → `completed`
          // when the visual-fidelity fleet that was DOWN at
          // completion time has now passed. Mirrors the postprocess
          // promotion logic. We compute the next status BEFORE
          // overwriting `visualFidelity` so the existing report is
          // intact for the inspection.
          let promotedStatus: "completed" | undefined;
          if (
            conv.status === "completed_unverified" &&
            derivedStatus === "passed" &&
            report.sidecarValidation?.downFleets.includes("visual_fidelity")
          ) {
            const remaining = report.sidecarValidation.downFleets.filter(
              (f) => f !== "visual_fidelity",
            );
            if (remaining.length === 0) {
              promotedStatus = "completed";
              delete report.sidecarValidation;
            } else {
              report.sidecarValidation = {
                ...report.sidecarValidation,
                downFleets: remaining as Array<"pbix_postprocess" | "visual_fidelity">,
              };
            }
          }
          report.visualFidelity = {
            status: derivedStatus,
            threshold,
            pagesTotal: updated.pagesTotal ?? pagesSummary.length,
            pagesPassed: updated.pagesPassed ?? 0,
            pagesReview: updated.pagesReview ?? pagesSummary.filter((p) => p.requiresVisualReview).length,
            completedAt: updated.completedAt
              ? new Date(updated.completedAt).toISOString()
              : new Date().toISOString(),
            errorMessage: updated.errorMessage ?? null,
            pages: pagesSummary,
          };
          await storage.updateConversionJob(updated.jobId, {
            conversionReport: report,
            ...(promotedStatus ? { status: promotedStatus } : {}),
          });
        }
      } catch {
        /* swallowed — UI fallback path keeps things consistent. */
      }

      try {
        await appendAuditLog({
          jobId: updated.jobId,
          userId: null,
          username: "visual-fidelity-sidecar",
          action:
            updated.status === "passed"
              ? "visual_fidelity_completed"
              : "visual_fidelity_failed",
          details: {
            fidelityId: updated.id,
            status: updated.status,
            pagesTotal: updated.pagesTotal,
            pagesPassed: updated.pagesPassed,
            pagesReview: updated.pagesReview,
            ...(updated.errorMessage ? { errorMessage: updated.errorMessage } : {}),
          },
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
        });
      } catch (auditErr) {
        console.warn(
          `[visual-fidelity] result audit failed for ${updated.id}: ${(auditErr as Error).message}`,
        );
      }
      return res.json({ ok: true, id: updated.id, status: updated.status });
    }),
  );

  // ---- 5) Analyst: read fidelity by conversion --------------------
  app.get(
    "/api/visual-fidelity/jobs/by-conversion/:conversionJobId",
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
      const conversionJobId = String(req.params.conversionJobId);
      const fj = await storage.getVisualFidelityJobByConversionId(
        conversionJobId,
      );
      const pages = fj
        ? await storage.listVisualFidelityPagesForJob(fj.jobId)
        : [];
      const baselines = await storage.listVisualBaselinesForJob(
        conversionJobId,
      );
      const threshold = await loadVisualFidelityThreshold();
      // Task #106 — per-measure data-sample fidelity aggregate. Best-
      // effort: a comparator-table read failure must not wedge the
      // visual-fidelity panel. Returns `null` when the comparator
      // hasn't run for this job (every install ships in this state
      // until the WebSocket Engine API client + PBIX XMLA evaluator
      // land — see docs/measured-fidelity.md).
      let measureFidelity:
        | import("@shared/schema").MeasureFidelityAggregate
        | null = null;
      // Task #217 — per-dimension-tuple mismatch rows so analysts see
      // WHICH slice diverged, not just the dashboard total. Best-effort;
      // capped so a pathological run can't bloat the response. Only
      // surfaced when the comparator actually ran (aggregate non-empty).
      let measureFidelitySamples: Array<{
        measureName: string;
        dimensionSignature: string;
        qlikValue: number | null;
        pbixValue: number | null;
        matchPct: number | null;
        status: import("@shared/schema").MeasureSampleStatus;
        errorMessage: string | null;
      }> = [];
      try {
        const agg = await storage.getMeasureFidelityAggregate(conversionJobId);
        if (agg.total > 0) {
          measureFidelity = agg;
          const samples =
            await storage.listMeasureFidelitySamplesForJob(conversionJobId);
          measureFidelitySamples = samples
            .filter(
              (s) =>
                s.status === "mismatched" ||
                s.status === "qlik_error" ||
                s.status === "pbix_error",
            )
            .slice(0, 100)
            .map((s) => ({
              measureName: s.measureName,
              dimensionSignature: s.dimensionSignature,
              qlikValue: s.qlikValue,
              pbixValue: s.pbixValue,
              matchPct: s.matchPct,
              status: s.status,
              errorMessage: s.errorMessage,
            }));
        }
      } catch {
        measureFidelity = null;
        measureFidelitySamples = [];
      }
      return res.json({
        fidelity: fj
          ? {
              id: fj.id,
              jobId: fj.jobId,
              status: fj.status,
              attempts: fj.attempts,
              completedAt: fj.completedAt,
              errorMessage: fj.errorMessage,
              renderLog: fj.renderLog,
              ...summarize(pages),
            }
          : null,
        measureFidelity,
        measureFidelitySamples,
        threshold,
        baselines: baselines.map((b) => ({
          sheetId: b.sheetId,
          sheetName: b.sheetName,
          source: b.source,
          imageObjectKey: b.imageObjectKey,
          width: b.width,
          height: b.height,
          capturedAt: b.capturedAt,
        })),
        pages: pages.map((p) => ({
          id: p.id,
          pageName: p.pageName,
          matchedSheetId: p.matchedSheetId,
          diffStatus: p.diffStatus,
          combinedScore: p.combinedScore,
          ssimScore: p.ssimScore,
          pixelDiffScore: p.pixelDiffScore,
          requiresReview: p.requiresReview,
          renderObjectKey: p.renderObjectKey,
          baselineObjectKey: p.baselineObjectKey,
          heatmapObjectKey: p.heatmapObjectKey,
          errorMessage: p.errorMessage,
        })),
      });
    }),
  );

  // ---- 6) Analyst: manual baseline upload (multipart-free) -------
  //
  //   POST /api/visual-fidelity/baselines/:conversionJobId
  //     ?sheetId=...&sheetName=...
  //     body: PNG bytes
  app.post(
    "/api/visual-fidelity/baselines/:conversionJobId",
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
      const conversionJobId = String(req.params.conversionJobId);
      const queryParsed = baselineUploadQuerySchema.safeParse({
        sheetId: req.query.sheetId,
        sheetName: req.query.sheetName,
      });
      if (!queryParsed.success) {
        return res
          .status(400)
          .json({ error: "invalid query params", issues: queryParsed.error.issues });
      }
      const { sheetId, sheetName } = queryParsed.data;

      const conv = await storage.getConversionJob(conversionJobId);
      if (!conv) return res.status(404).json({ error: "conversion job not found" });

      let png: Buffer;
      try {
        png = await readBoundedBody(req, MAX_BASELINE_PNG_BYTES);
      } catch (e) {
        const err = e as { code?: string; message?: string };
        if (err.code === "TOO_LARGE") return res.status(413).json({ error: err.message });
        if (err.code === "ABORTED") return res.status(400).json({ error: err.message });
        if (err.code === "INVALID_CONTENT_LENGTH") {
          return res.status(400).json({ error: err.message, code: err.code });
        }
        throw e;
      }
      if (png.length === 0) return res.status(400).json({ error: "empty body" });

      const adapter = getStorageAdapter();
      const stored = await adapter.putBuffer(png, { contentType: "image/png" });
      if (stored.envelopeMetadata) {
        await appendAuditLog({
          jobId: conversionJobId,
          userId: req.user?.id ?? null,
          username: req.user?.username ?? "visual-fidelity-manual",
          action: "blob_encrypted",
          details: {
            objectPath: stored.objectPath,
            blobClass: "manual_baseline",
            kekProvider: stored.envelopeMetadata.kekProvider,
            kekVersion: stored.envelopeMetadata.kekVersion,
            plainSize: stored.envelopeMetadata.plainSize,
          },
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
        }).catch((e) =>
          console.warn(`[visualFidelity] blob_encrypted audit failed: ${(e as Error).message}`),
        );
      }
      let saved;
      try {
        saved = await storage.upsertVisualBaseline({
          jobId: conversionJobId,
          sheetId,
          sheetName,
          imageObjectKey: stored.objectPath,
          width: null,
          height: null,
          source: "manual",
        });
      } catch (registrationError) {
        // The provider upload necessarily precedes DB registration. If purge
        // wins that gap, the parent lock rejects registration; compensate so
        // the newly uploaded object is not orphaned outside the purge ledger.
        await adapter.deleteObject(stored.objectPath).catch((deleteError) => {
          console.warn(
            `[visual-fidelity] rejected baseline cleanup failed: ${(deleteError as Error).message}`,
          );
        });
        throw registrationError;
      }
      try {
        await appendAuditLog({
          jobId: conversionJobId,
          userId: (req.user as { id?: string } | undefined)?.id ?? null,
          username: (req.user as { username?: string } | undefined)?.username ?? null,
          action: "visual_baseline_uploaded",
          details: { sheetId, sheetName, bytes: png.length, source: "manual" },
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
        });
      } catch (auditErr) {
        console.warn(
          `[visual-fidelity] baseline audit failed: ${(auditErr as Error).message}`,
        );
      }
      return res.json({ ok: true, baseline: saved });
    }),
  );

  app.delete(
    "/api/visual-fidelity/baselines/:conversionJobId/:sheetId",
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
      const conversionJobId = String(req.params.conversionJobId);
      const sheetId = String(req.params.sheetId);
      const ok = await storage.deleteVisualBaseline(conversionJobId, sheetId);
      if (!ok) return res.status(404).json({ error: "baseline not found" });
      try {
        await appendAuditLog({
          jobId: conversionJobId,
          userId: (req.user as { id?: string } | undefined)?.id ?? null,
          username: (req.user as { username?: string } | undefined)?.username ?? null,
          action: "visual_baseline_cleared",
          details: { sheetId },
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
        });
      } catch {
        /* swallowed */
      }
      return res.json({ ok: true });
    }),
  );

  // ---- 7) Object read-through (signed) for analyst thumbnails ----
  app.get(
    "/api/visual-fidelity/objects/*objectPath",
    requireAuth,
    requireMinRole("analyst"),
    asyncHandler(async (req: Request, res: Response) => {
      const params = req.params as { objectPath?: string | string[] };
      const raw = params.objectPath;
      const objectKey = Array.isArray(raw) ? raw.join("/") : String(raw ?? "");
      if (!objectKey) return res.status(400).json({ error: "objectKey required" });
      try {
        const buf = await getStorageAdapter().readObject(objectKey);
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "private, max-age=300");
        return res.end(buf);
      } catch (e) {
        return res.status(404).json({ error: "object not found", message: (e as Error).message });
      }
    }),
  );

  // ---- 8) Threshold admin ----------------------------------------
  app.get(
    "/api/visual-fidelity/threshold",
    requireAuth,
    requireMinRole("analyst"),
    asyncHandler(async (_req: Request, res: Response) => {
      const meta = await loadVisualFidelityThresholdMeta();
      return res.json(meta);
    }),
  );

  app.put(
    "/api/visual-fidelity/threshold",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = z
        .object({ threshold: z.number().min(0).max(1) })
        .safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: "invalid body", issues: parsed.error.issues });
      }
      const username = (req.user as { username?: string } | undefined)?.username ?? null;
      await saveVisualFidelityThreshold(parsed.data.threshold, username);
      try {
        await appendAuditLog({
          jobId: null,
          userId: (req.user as { id?: string } | undefined)?.id ?? null,
          username,
          action: "visual_fidelity_threshold_updated",
          details: { threshold: parsed.data.threshold },
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
        });
      } catch {
        /* swallowed */
      }
      return res.json({ ok: true, threshold: parsed.data.threshold });
    }),
  );

  app.delete(
    "/api/visual-fidelity/threshold",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const username = (req.user as { username?: string } | undefined)?.username ?? null;
      await clearVisualFidelityThreshold();
      try {
        await appendAuditLog({
          jobId: null,
          userId: (req.user as { id?: string } | undefined)?.id ?? null,
          username,
          action: "visual_fidelity_threshold_updated",
          details: { threshold: VISUAL_FIDELITY_DEFAULT_THRESHOLD, cleared: true },
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
        });
      } catch {
        /* swallowed */
      }
      return res.json({ ok: true, threshold: VISUAL_FIDELITY_DEFAULT_THRESHOLD });
    }),
  );
}
