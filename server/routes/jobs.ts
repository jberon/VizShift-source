import type { Express, Request, Response } from "express";
import multer from "multer";
import path from "path";
import { randomUUID } from "crypto";
import archiver from "archiver";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireMinRole, getEffectiveUser, isAuthBypassed } from "../middleware/auth";
import { requireScope, scopeFromRequest } from "../middleware/scope";
import { generatePBIXFile } from "../conversion";
import { buildQvdLookup, qvdLookupCtxForJob } from "../services/qvdRegistryLookup";
import { loadBrandingTheme } from "../services/brandingTheme";
import { loadMeasureNamingConfig } from "../services/measureNamingSettings";
import type { ConversionReport } from "@shared/schema";
import { log } from "../index";
import { runConversion } from "../worker/processor";
import { getStorageAdapter } from "../storage-adapter";
import { getClientInfo } from "./clientInfo";
import { appendAuditLog } from "../audit/chain";
import { triageJob, summarizeTriage } from "../services/conversionTriage";
import { classifyJobScenarios } from "@shared/pilotCoverage";
import { buildPunchList, punchListToMarkdown } from "./punchList-pure";
import { parsePageParams, parseAuditKeyset } from "./pagination";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 500 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if ([".qvd", ".qvw", ".qvf"].includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error("Only QVD, QVW, and QVF files are allowed"));
    }
  },
});

/**
 * Attach the read-only zero-touch triage verdict + the pilot source-scenario
 * classification (Task #499) to a job for API responses. Both are derived
 * from persisted facts already on the row — no extra queries.
 */
function withTriage<T extends { status: string; conversionReport: ConversionReport | null }>(job: T) {
  return {
    ...job,
    triage: triageJob(job),
    sourceScenarios: classifyJobScenarios(job.conversionReport),
  };
}

export function registerJobRoutes(app: Express): void {
  // Task #77 — list endpoint pushes the ABAC predicate to SQL so
  // a scoped user only ever sees rows they could individually GET.
  app.get("/api/jobs", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const scope = scopeFromRequest(req);
    const limitRaw = req.query.limit;
    if (limitRaw !== undefined) {
      const { limit, offset } = parsePageParams(req.query as Record<string, unknown>, { defaultLimit: 50 });
      const [data, total] = await Promise.all([
        storage.getConversionJobs({ limit, offset, scope }),
        storage.getConversionJobsCount({ scope }),
      ]);
      return res.json({ data: data.map(withTriage), total, limit, offset });
    }
    const jobs = await storage.getConversionJobs({ scope });
    res.json(jobs.map(withTriage));
  }));

  // Fleet-level zero-touch triage rollup. Registered before `/api/jobs/:id`
  // so the literal path is not captured as an :id param.
  app.get("/api/jobs/triage-summary", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const scope = scopeFromRequest(req);
    const jobs = await storage.getConversionJobs({ scope });
    res.json(summarizeTriage(jobs));
  }));

  // Task #77 — item-level ABAC. Out-of-scope job → 403 + audit row.
  app.get(
    "/api/jobs/:id",
    requireAuth,
    requireScope({ action: "abac_scope_denied" }),
    asyncHandler(async (req: Request, res: Response) => {
      const job = await storage.getConversionJob(String(req.params.id));
      if (!job) {
        return res.status(404).json({ error: "Job not found" });
      }
      res.json(withTriage(job));
    }),
  );

  app.post("/api/upload", requireAuth, upload.single("file"), asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const ext = path.extname(req.file.originalname).toLowerCase().slice(1) as "qvd" | "qvw" | "qvf";
    const jobName = path.basename(req.file.originalname, path.extname(req.file.originalname));
    const priority = (req.body.priority || "normal") as "critical" | "high" | "normal" | "low";
    const department = req.body.department || null;
    // Task #429 — `submittedBy` is OWNERSHIP EVIDENCE: the GET /objects/*
    // entitlement grants non-admins access to objects referenced by jobs
    // they submitted (matched on this value). It is therefore derived from
    // the authenticated session, never trusted from the multipart body.
    // Only under AUTH_DISABLED/portal mode — where no real session exists
    // to derive from — does the client-supplied field survive (unchanged
    // legacy/demo shape; entitlement is bypassed there anyway).
    const submittedBy = isAuthBypassed()
      ? (req.body.submittedBy || null)
      : (getEffectiveUser(req)?.username ?? null);
    const category = req.body.category || null;
    const tagsString = req.body.tags as string | undefined;
    const tags = tagsString ? tagsString.split(",").map((t: string) => t.trim()).filter(Boolean) : null;
    // Task #56 — opt-out toggle from the upload form. Multipart bodies
    // come in as strings; treat the explicit string "false" as opt-out
    // and everything else (including absent) as opted-in to match the
    // column default and the user-visible "Apply organization theme" UX.
    const useTheme = req.body.useTheme !== "false" && req.body.useTheme !== false;

    // Task #136 — storage_bytes_written quota gate BEFORE we persist
    // the job. If the org is at its monthly cap, we refuse the upload
    // with HTTP 429 + an audited `quota_exceeded` row. Best-effort
    // around the enforce-throw: only QUOTA_EXCEEDED propagates.
    try {
      const { enforceQuotaOrAudit } = await import("../services/metering");
      await enforceQuotaOrAudit({
        orgId: department,
        kind: "storage_bytes_written",
        amount: req.file.size,
        userId: (req.user as { id?: string } | undefined)?.id ?? null,
        username: (req.user as { username?: string } | undefined)?.username ?? null,
        ipAddress: req.ip ?? null,
        userAgent: req.get("user-agent") ?? null,
        caller: "upload",
      });
    } catch (err) {
      if ((err as { code?: string })?.code === "QUOTA_EXCEEDED") {
        return res.status(429).json({
          error: "Storage quota exceeded for this department. Contact an administrator.",
          code: "QUOTA_EXCEEDED",
        });
      }
      console.error("[jobs] storage quota enforce failed (passing):", (err as Error).message);
    }

    const job = await storage.createConversionJob({
      name: jobName,
      status: "pending",
      priority,
      progress: 0,
      sourceFileName: req.file.originalname,
      sourceFileSize: req.file.size,
      sourceFileType: ext,
      sourceFilePath: `/temp/${randomUUID()}_${req.file.originalname}`,
      department,
      submittedBy,
      category,
      tags,
      useTheme,
    });

    // Task #136 — record source-side storage_bytes_written for chargeback.
    // Best-effort; metering layer never throws.
    try {
      const { recordMeteringEvent } = await import("../services/metering");
      await recordMeteringEvent({
        orgId: department,
        kind: "storage_bytes_written",
        amount: req.file.size,
        jobId: job.id,
      });
    } catch (err) {
      console.error("[jobs] source metering failed:", (err as Error).message);
    }

    const clientInfo = getClientInfo(req);
    await storage.createAuditLog({
      jobId: job.id,
      action: "file_uploaded",
      details: {
        fileName: req.file.originalname,
        fileSize: req.file.size,
        fileType: ext,
      },
      ...clientInfo,
    });

    await enqueueOrRun(job.id, req.file.buffer, clientInfo);

    res.json(job);
  }));

  app.delete("/api/jobs/:id", requireMinRole("analyst"), requireScope({ action: "abac_scope_denied" }), asyncHandler(async (req: Request, res: Response) => {
    const job = await storage.getConversionJob(String(req.params.id));
    if (!job) {
      return res.status(404).json({ error: "Job not found" });
    }

    await storage.deleteConversionJob(String(req.params.id));

    const clientInfo = getClientInfo(req);
    await storage.createAuditLog({
      jobId: null,
      action: "file_deleted",
      details: {
        jobId: String(req.params.id),
        fileName: job.sourceFileName,
      },
      ...clientInfo,
    });

    res.json({ success: true });
  }));

  app.post("/api/jobs/:id/retry", requireAuth, requireScope({ action: "abac_scope_denied" }), asyncHandler(async (req: Request, res: Response) => {
    const job = await storage.getConversionJob(String(req.params.id));
    if (!job) {
      return res.status(404).json({ error: "Job not found" });
    }

    if (job.status !== "failed") {
      return res.status(400).json({ error: "Can only retry failed jobs" });
    }

    const retried = await storage.retryFailedConversionJob(String(req.params.id));
    if (!retried) {
      return res.status(409).json({ error: "Purged or concurrently changed jobs cannot be retried" });
    }

    const clientInfo = getClientInfo(req);
    
    await storage.createAuditLog({
      jobId: job.id,
      action: "conversion_started",
      details: { retry: true, originalFileName: job.sourceFileName },
      ...clientInfo,
    });
    
    await enqueueOrRun(job.id, Buffer.alloc(0), clientInfo);

    res.json({ success: true });
  }));

  app.get("/api/download/:id", requireAuth, requireScope({ action: "abac_scope_denied" }), async (req: Request, res: Response) => {
    try {
      const job = await storage.getConversionJob(String(req.params.id));
      if (!job) {
        return res.status(404).json({ error: "Job not found" });
      }

      if ((job.status !== "completed" && job.status !== "completed_unverified") || !job.outputFilePath) {
        return res.status(400).json({ error: "Job not ready for download" });
      }

      const clientInfo = getClientInfo(req);
      await storage.createAuditLog({
        jobId: job.id,
        action: "file_downloaded",
        details: { fileName: job.outputFileName },
        ...clientInfo,
      });

      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename="${job.outputFileName}"`);
      
      // Task #417 — feed the persisted upload fingerprint (bare .qvd jobs
      // only) so hash-pinned mappings resolve exactly as they did at
      // conversion time instead of degrading to basename tier.
      const qvdLookup = await buildQvdLookup(qvdLookupCtxForJob(job));
      // Task #135 — load the QVD-materialized-Parquet lookup so the
      // download bytes match what the worker stamped onto mFidelity.
      const { buildMaterializedQvdLookup } = await import("../services/qvdMaterializedRegistry");
      const materializedLookup = (await buildMaterializedQvdLookup().catch(() => null)) ?? undefined;
      // Task #56 — apply the organization theme unless this job opted out.
      const theme = job.useTheme === false ? undefined : (await loadBrandingTheme()) ?? undefined;
      // Task #59 — apply active measure-naming convention. Per-job
      // analyst overrides ride along inside `job.conversionReport
      // .measureOverrides` and are honored inside `generatePBIXFile`.
      const measureConvention = await loadMeasureNamingConfig();
      const pbixBuffer = await generatePBIXFile(job, undefined, qvdLookup, { theme, measureConvention }, materializedLookup);
      res.send(pbixBuffer);
    } catch (error) {
      log("Download error: " + (error instanceof Error ? error.message : String(error)), "error");
      res.status(500).json({ error: "Failed to download file" });
    }
  });

  app.get("/api/audit-logs", requireAuth, requireMinRole("admin"), asyncHandler(async (req: Request, res: Response) => {
    // Task #251 — optional keyset (seek) pagination for deep scans over the
    // append-only (ever-growing) audit table. Activated by `?keyset=1`;
    // otherwise the existing offset contract below is byte-for-byte unchanged.
    const keyset = parseAuditKeyset(req.query as Record<string, unknown>);
    if (keyset.active) {
      const { limit } = parsePageParams(req.query as Record<string, unknown>, { defaultLimit: 50 });
      const data = await storage.getAuditLogs({ limit, cursor: keyset.cursor });
      const last = data[data.length - 1];
      // Only hand back a cursor when a full page came back — a short page is
      // the end of the scan, so `nextCursor: null` tells the client to stop.
      const nextCursor =
        data.length === limit && last
          ? {
              cursorCreatedAt:
                last.createdAt instanceof Date
                  ? last.createdAt.toISOString()
                  : new Date(last.createdAt as unknown as string).toISOString(),
              cursorId: last.id,
            }
          : null;
      return res.json({ data, limit, nextCursor });
    }
    const limitRaw = req.query.limit;
    if (limitRaw !== undefined) {
      const { limit, offset } = parsePageParams(req.query as Record<string, unknown>, { defaultLimit: 50 });
      const [data, total] = await Promise.all([
        storage.getAuditLogs({ limit, offset }),
        storage.getAuditLogsCount(),
      ]);
      return res.json({ data, total, limit, offset });
    }
    const logs = await storage.getAuditLogs();
    res.json(logs);
  }));

  app.get("/api/jobs/:id/mappings", requireAuth, requireScope({ action: "abac_scope_denied" }), asyncHandler(async (req: Request, res: Response) => {
    const mappings = await storage.getDataMappings(String(req.params.id));
    res.json(mappings);
  }));

  app.get("/api/jobs/:id/readme", requireAuth, requireScope({ action: "abac_scope_denied" }), asyncHandler(async (req: Request, res: Response) => {
    const job = await storage.getConversionJob(String(req.params.id));
    if (!job) {
      return res.status(404).json({ error: "Job not found" });
    }

    const mappings = await storage.getDataMappings(String(req.params.id));
    const report = job.conversionReport as ConversionReport | null;

    let readme = `# ${job.name} - Conversion Summary\n\n`;
    readme += `## Overview\n`;
    readme += `- **Source File:** ${job.sourceFileName}\n`;
    readme += `- **Output File:** ${job.outputFileName || "Pending"}\n`;
    readme += `- **Status:** ${job.status}\n`;
    readme += `- **Priority:** ${job.priority}\n`;
    if (job.department) readme += `- **Department:** ${job.department}\n`;
    if (job.submittedBy) readme += `- **Submitted By:** ${job.submittedBy}\n`;
    if (job.category) readme += `- **Category:** ${job.category}\n`;
    if (job.tags && job.tags.length > 0) readme += `- **Tags:** ${job.tags.join(", ")}\n`;
    readme += `- **Created:** ${new Date(job.createdAt).toLocaleString()}\n`;
    if (job.completedAt) readme += `- **Completed:** ${new Date(job.completedAt).toLocaleString()}\n`;
    readme += `\n`;

    if (report?.qvdMetadata) {
      readme += `## Source Metadata\n`;
      readme += `- **Table Name:** ${report.qvdMetadata.tableName}\n`;
      readme += `- **Creator:** ${report.qvdMetadata.creator}\n`;
      readme += `- **Creation Time:** ${report.qvdMetadata.creationTime}\n`;
      readme += `- **Record Count:** ${report.qvdMetadata.recordCount.toLocaleString()}\n`;
      readme += `- **Field Count:** ${report.qvdMetadata.fieldCount}\n`;
      readme += `\n`;
    }

    if (report?.summary) {
      readme += `## Conversion Summary\n`;
      readme += `- **Total Fields:** ${report.summary.totalFields}\n`;
      readme += `- **Converted Fields:** ${report.summary.convertedFields}\n`;
      readme += `- **Records Processed:** ${report.summary.recordsProcessed.toLocaleString()}\n`;
      readme += `- **Warnings:** ${report.summary.warningsCount}\n`;
      readme += `- **Errors:** ${report.summary.errorsCount}\n`;
      readme += `\n`;
    }

    if (mappings.length > 0) {
      readme += `## Field Mappings\n\n`;
      readme += `| Source Field | Source Type | Target Field | Target Type |\n`;
      readme += `|-------------|-------------|--------------|-------------|\n`;
      mappings.forEach((m) => {
        readme += `| ${m.sourceField} | ${m.sourceType} | ${m.targetField} | ${m.targetType} |\n`;
      });
      readme += `\n`;
    }

    if (report?.expressionConversions && report.expressionConversions.length > 0) {
      readme += `## Expression Conversions\n\n`;
      report.expressionConversions.forEach((expr, i) => {
        readme += `### Expression ${i + 1} (${expr.type})\n`;
        readme += `- **Status:** ${expr.status}\n`;
        readme += `- **Original:** \`${expr.original}\`\n`;
        readme += `- **Converted:** \`${expr.converted}\`\n`;
        if (expr.notes) readme += `- **Notes:** ${expr.notes}\n`;
        readme += `\n`;
      });
    }

    // Task #180 — the honest, ordered "Finish in Power BI" punch list, derived
    // from the same persisted flags surfaced in the UI so the downloadable
    // summary carries the remaining manual work with the PBIX.
    readme += `${punchListToMarkdown(buildPunchList(job))}\n`;

    readme += `## Notes\n`;
    readme += `This dashboard was converted from Qlik ${job.sourceFileType.toUpperCase()} format to Power BI PBIX format using VizShift.\n`;
    readme += `Please review the field mappings and test the converted dashboard before deploying to production.\n`;

    // Task #416: the README is a data-bearing export (field mappings,
    // expression notes, punch list) — audit it like every other download.
    await storage.createAuditLog({
      jobId: job.id,
      action: "file_downloaded",
      details: { op: "job_readme" },
      ...getClientInfo(req),
    });

    res.setHeader("Content-Type", "text/markdown");
    res.setHeader("Content-Disposition", `attachment; filename="${job.name}_README.md"`);
    res.send(readme);
  }));

  app.post("/api/jobs/bulk-retry", requireMinRole("analyst"), asyncHandler(async (req: Request, res: Response) => {
    // Task #77 — bulk paths also honor the caller's ABAC scope so a
    // scoped analyst can only retry rows in their own departments.
    const scope = scopeFromRequest(req);
    const jobs = await storage.getConversionJobs({ scope });
    const failedJobs = jobs.filter((j) => j.status === "failed");
    
    const clientInfo = getClientInfo(req);
    let retriedCount = 0;

    for (const job of failedJobs) {
      await storage.updateConversionJob(job.id, {
        status: "pending",
        progress: 0,
        errorMessage: null,
      });
      await enqueueOrRun(job.id, Buffer.alloc(0), clientInfo);
      retriedCount++;
    }

    res.json({ success: true, retriedCount });
  }));

  app.get("/api/jobs/bulk-download", requireAuth, async (req: Request, res: Response) => {
    try {
      const scope = scopeFromRequest(req);
      const jobs = await storage.getConversionJobs({ scope });
      const completedJobs = jobs.filter((j) => (j.status === "completed" || j.status === "completed_unverified") && j.outputFilePath);

      if (completedJobs.length === 0) {
        return res.status(400).json({ error: "No completed jobs to download" });
      }

      // Task #416: bulk PBIX pulls are audited like single downloads
      // (details.op discriminates). Awaited BEFORE bytes stream, so an
      // audit-chain failure blocks the export rather than going unrecorded.
      const bulkClientInfo = getClientInfo(req);
      await storage.createAuditLog({
        jobId: null,
        action: "file_downloaded",
        details: { op: "bulk_download", jobCount: completedJobs.length },
        ...bulkClientInfo,
      });

      const archive = archiver("zip", { zlib: { level: 9 } });

      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="vizshift_exports_${Date.now()}.zip"`);

      archive.pipe(res);

      const qvdLookup = await buildQvdLookup();
      // Task #135 — single materialized lookup for the whole bulk archive.
      const { buildMaterializedQvdLookup } = await import("../services/qvdMaterializedRegistry");
      const materializedLookup = (await buildMaterializedQvdLookup().catch(() => null)) ?? undefined;
      // Task #56 — load the theme once and reuse it across the bulk
      // archive. Per-job opt-out still wins.
      const sharedTheme = (await loadBrandingTheme()) ?? undefined;
      const sharedConvention = await loadMeasureNamingConfig();
      for (const job of completedJobs) {
        const theme = job.useTheme === false ? undefined : sharedTheme;
        // Task #417 — a bare .qvd job carries fingerprint evidence the
        // shared lookup can't know about; rebuild per job only when that
        // evidence exists (script jobs reuse the shared lookup).
        const jobCtx = qvdLookupCtxForJob(job);
        const jobLookup = jobCtx ? await buildQvdLookup(jobCtx) : qvdLookup;
        const pbixBuffer = await generatePBIXFile(job, undefined, jobLookup, { theme, measureConvention: sharedConvention }, materializedLookup);
        archive.append(pbixBuffer, { name: job.outputFileName || `${job.name}.pbix` });
      }

      await archive.finalize();
    } catch (error) {
      log("Bulk download error: " + (error instanceof Error ? error.message : String(error)), "error");
      res.status(500).json({ error: "Failed to create bulk download" });
    }
  });

  app.get("/api/jobs/bulk-reports", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const scope = scopeFromRequest(req);
    const jobs = await storage.getConversionJobs({ scope });
    const completedJobs = jobs.filter((j) => j.status === "completed" || j.status === "completed_unverified");

    if (completedJobs.length === 0) {
      return res.status(400).json({ error: "No completed jobs for reports" });
    }

    // Task #416: the bulk conversion-report payload is an export artifact
    // (it leaves the app as a file), so it lands in the audit chain too.
    const reportsClientInfo = getClientInfo(req);
    await storage.createAuditLog({
      jobId: null,
      action: "file_downloaded",
      details: { op: "bulk_reports", jobCount: completedJobs.length },
      ...reportsClientInfo,
    });

    const reports = completedJobs.map((job) => ({
      id: job.id,
      name: job.name,
      status: job.status,
      priority: job.priority,
      department: job.department,
      submittedBy: job.submittedBy,
      category: job.category,
      tags: job.tags,
      sourceFileName: job.sourceFileName,
      outputFileName: job.outputFileName,
      recordCount: job.recordCount,
      fieldCount: job.fieldCount,
      createdAt: job.createdAt,
      completedAt: job.completedAt,
      report: job.conversionReport,
    }));

    res.json(reports);
  }));

  app.patch("/api/jobs/:id", requireAuth, requireScope({ action: "abac_scope_denied" }), asyncHandler(async (req: Request, res: Response) => {
    const job = await storage.getConversionJob(String(req.params.id));
    if (!job) {
      return res.status(404).json({ error: "Job not found" });
    }

    const { tags, category } = req.body;
    await storage.updateConversionJob(String(req.params.id), {
      ...(tags !== undefined && { tags }),
      ...(category !== undefined && { category }),
    });

    const updatedJob = await storage.getConversionJob(String(req.params.id));
    res.json(updatedJob);
  }));

  app.get("/api/categories", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const scope = scopeFromRequest(req);
    const jobs = await storage.getConversionJobs({ scope });
    const categories = Array.from(new Set(jobs.map((j) => j.category).filter(Boolean)));
    const tags = Array.from(new Set(jobs.flatMap((j) => j.tags || [])));
    res.json({ categories, tags });
  }));
}

/**
 * Persist the upload buffer (so a separate worker can read it later) and
 * either:
 *   - WORKER_MODE=external|supervised: leave the job as `pending`. A worker
 *     process claims and runs it — operator-run `node dist/worker.cjs` for
 *     `external`, or the app's own supervised child for `supervised`
 *     (server/services/workerSupervisor.ts).
 *   - WORKER_MODE=inline (default): fire-and-forget the conversion in the
 *     web process — preserves legacy behavior for dev / evaluation installs.
 */
export async function enqueueOrRun(
  jobId: string,
  fileBuffer: Buffer,
  clientInfo: { ipAddress: string; userAgent: string },
): Promise<void> {
  const workerModeEnv = (process.env.WORKER_MODE || "").toLowerCase();
  // `supervised` = the app spawned its own worker child; jobs must be left
  // pending for it exactly as with an operator-run external worker.
  const externalWorker = workerModeEnv === "external" || workerModeEnv === "supervised";

  if (fileBuffer && fileBuffer.length > 0) {
    try {
      const adapter = getStorageAdapter();
      const { objectPath, envelopeMetadata } = await adapter.putBuffer(fileBuffer);
      // Task #73 — mirror envelope metadata onto the DB row when
      // encryption is active so admin queries can surface KEK
      // provenance without traversing the storage volume. The
      // sidecar on disk remains the source of truth for decrypt.
      const envUpdate = envelopeMetadata
        ? {
            envelopeKekProvider: envelopeMetadata.kekProvider,
            envelopeKekVersion: envelopeMetadata.kekVersion,
            envelopeIv: envelopeMetadata.iv,
            envelopeAuthTag: envelopeMetadata.authTag,
            envelopeWrappedDek: envelopeMetadata.wrappedDek,
            envelopePlainSizeBytes: envelopeMetadata.plainSize,
          }
        : {};
      await storage.updateConversionJob(jobId, { sourceFilePath: objectPath, ...envUpdate });
      if (envelopeMetadata) {
        try {
          await appendAuditLog({
            jobId,
            userId: null,
            username: "upload-handler",
            action: "blob_encrypted",
            details: {
              objectPath,
              blobClass: "uploaded_source",
              kekProvider: envelopeMetadata.kekProvider,
              kekVersion: envelopeMetadata.kekVersion,
              plainSize: envelopeMetadata.plainSize,
            },
            ipAddress: clientInfo.ipAddress,
            userAgent: clientInfo.userAgent,
          });
        } catch (auditErr) {
          log(`source blob_encrypted audit failed: ${(auditErr as Error).message}`, "warn");
        }
      }

      // Task #62 — best-effort upload-time Qlik baseline capture. Fire
      // and forget so a slow Qlik REST endpoint never blocks the upload
      // response. Skipped silently when QLIK_BASELINE_BASE_URL/TOKEN
      // unset OR no qlikAppId is associated with the job. Failure path
      // is the documented "manual upload" workaround in
      // routes/visualFidelity.ts.
      if (process.env.QLIK_BASELINE_BASE_URL && process.env.QLIK_BASELINE_TOKEN) {
        setImmediate(async () => {
          try {
            const job = await storage.getConversionJob(jobId);
            const qlikAppId =
              ((job as unknown as { qlikAppId?: string | null })?.qlikAppId) ?? null;
            if (!qlikAppId) return;
            const { captureQlikBaselines } = await import(
              "../services/qlikBaselineCapture"
            );
            const candidates = await captureQlikBaselines({ jobId, qlikAppId });
            for (const c of candidates) {
              let uploadedObjectPath: string | null = null;
              try {
                const stored = await adapter.putBuffer(c.pngBytes, {
                  contentType: "image/png",
                });
                uploadedObjectPath = stored.objectPath;
                if (stored.envelopeMetadata) {
                  await appendAuditLog({
                    jobId,
                    userId: null,
                    username: "qlik-baseline-capture",
                    action: "blob_encrypted",
                    details: {
                      objectPath: stored.objectPath,
                      blobClass: "qlik_baseline",
                      kekProvider: stored.envelopeMetadata.kekProvider,
                      kekVersion: stored.envelopeMetadata.kekVersion,
                      plainSize: stored.envelopeMetadata.plainSize,
                    },
                    ipAddress: clientInfo.ipAddress,
                    userAgent: clientInfo.userAgent,
                  }).catch((e: unknown) =>
                    log(
                      `baseline blob_encrypted audit failed: ${(e as Error).message}`,
                      "warn",
                    ),
                  );
                }
                await storage.upsertVisualBaseline({
                  jobId,
                  sheetId: c.sheetId,
                  sheetName: c.sheetName,
                  imageObjectKey: stored.objectPath,
                  width: c.width,
                  height: c.height,
                  source: "qlik_rest",
                });
              } catch (perErr) {
                if (uploadedObjectPath) {
                  await adapter.deleteObject(uploadedObjectPath).catch((deleteError: unknown) => {
                    log(
                      `enqueueOrRun: rejected baseline cleanup failed for ${jobId}: ${(deleteError as Error).message}`,
                      "warn",
                    );
                  });
                }
                log(
                  `enqueueOrRun: baseline persist failed (${c.sheetId}) for ${jobId}: ${(perErr as Error).message}`,
                  "warn",
                );
              }
            }
          } catch (capErr) {
            log(
              `enqueueOrRun: upload-time qlik baseline capture failed for ${jobId}: ${(capErr as Error).message}`,
              "warn",
            );
          }
        });
      }
    } catch (err) {
      log(
        `enqueueOrRun: could not persist buffer for job ${jobId} via storage adapter (${(err as Error).message}). ` +
        `In-memory only — external worker mode will not be able to retry this job.`,
        "warn",
      );
      if (externalWorker) {
        // Hard failure: external worker can't run without a persisted buffer.
        await storage.updateConversionJob(jobId, {
          status: "failed",
          errorMessage: "Storage adapter does not support direct buffer writes; cannot use external worker mode.",
        });
        return;
      }
    }
  }

  if (externalWorker) {
    // Job is already 'pending' — worker process will claim it via FOR UPDATE SKIP LOCKED.
    return;
  }

  // Inline mode: run in the web process, don't await.
  setImmediate(() => {
    runConversion(jobId, fileBuffer, clientInfo).catch((err) => {
      log(`Inline conversion error for ${jobId}: ${(err as Error).message}`, "error");
    });
  });
}

