import type { Express, Request, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, requireRole, requireMinRole, requireSelfOrAdmin, getEffectiveUser } from "../middleware/auth";
import { scopeFromRequest } from "../middleware/scope";
import { parsePageParams } from "./pagination";
import { validate } from "../middleware/validate";
import { insertNotificationPreferencesSchema, insertSourceSystemSchema, insertUserPreferencesSchema } from "@shared/schema";
import { seedDemoData, removeDemoData, getDemoDataStatus } from "../demo/demoData";
import { generateValidationRules } from "../services/validationRuleGenerator";
import { runReportGuidanceBackfill } from "../services/reportGuidanceBackfill";
import { getClientInfo } from "./clientInfo";

/**
 * Task #389 — admin trigger for the report provenance/guidance backfill.
 * `.optional()` on the object keeps a body-less POST valid (curl-friendly);
 * defaults are applied in the handler.
 */
const reportGuidanceBackfillBodySchema = z
  .object({
    limit: z.number().int().min(1).max(10_000).optional(),
    dryRun: z.boolean().optional(),
  })
  .strict()
  .optional();

export function registerAdminRoutes(app: Express): void {
  // Task #14: regenerate the auto-validation suite for a single job.
  // Admin-only. Idempotent: deletes the prior `source='auto'` rules and
  // inserts the freshly-generated set in a single transaction. Manual
  // (`source='manual'`) rules are preserved.
  app.post(
    "/api/jobs/:id/validation-suite/regenerate",
    requireRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const jobId = String(req.params.id);
      const job = await storage.getConversionJob(jobId);
      if (!job) {
        return res.status(404).json({ error: "Job not found" });
      }
      const mappings = await storage.getDataMappings(jobId);
      const expressions = await storage.getExpressionsByJob(jobId);
      const modelAnalysis = (await storage.getModelAnalysis(jobId)) ?? null;
      // Conversion report is persisted as JSON; narrow the only field we
      // actually need (qvdMetadata.tableName) without leaking `any`.
      const report = job.conversionReport as
        | { qvdMetadata?: { tableName?: string | null } }
        | null
        | undefined;
      const reportTableName = report?.qvdMetadata?.tableName ?? null;
      const rules = generateValidationRules({
        job: {
          id: jobId,
          originalFileName: job.sourceFileName,
          tableName: reportTableName,
        },
        mappings,
        expressions,
        modelAnalysis,
      });
      const { deleted, created } = await storage.regenerateAutoValidationRules(jobId, rules);
      const info = getClientInfo(req);
      await storage.createAuditLog({
        jobId, action: "validation_suite_regenerated",
        details: { deleted, created, totalRules: rules.length, triggeredBy: info.userId ?? null },
        ipAddress: info.ipAddress, userAgent: info.userAgent,
      });
      res.json({ deleted, created, totalRules: rules.length });
    }),
  );

  app.get(
    "/api/jobs/:id/validation-suite/summary",
    requireMinRole("analyst"),
    asyncHandler(async (req: Request, res: Response) => {
      const summary = await storage.getValidationSuiteSummary(String(req.params.id));
      res.json(summary);
    }),
  );

  // Demo-data loader (Settings → Sample data). POST seeds the bundled
  // synthetic hospital apps through the REAL conversion pipeline (same
  // enqueue path as an upload); DELETE removes exactly the jobs tagged
  // `sample-data`. Both are admin-only and write audit rows. GET /status
  // is available to any signed-in user so Settings can render state.
  app.post("/api/seed", requireRole("admin"), asyncHandler(async (req: Request, res: Response) => {
    const info = getClientInfo(req);
    const user = getEffectiveUser(req) as { id?: string; username?: string } | null;
    const result = await seedDemoData({
      userId: user?.id ?? null,
      username: user?.username ?? null,
      ipAddress: info.ipAddress,
      userAgent: info.userAgent,
    });
    res.status(result.alreadySeeded ? 200 : 201).json(result);
  }));

  app.delete("/api/seed", requireRole("admin"), asyncHandler(async (req: Request, res: Response) => {
    const info = getClientInfo(req);
    const user = getEffectiveUser(req) as { id?: string; username?: string } | null;
    const result = await removeDemoData({
      userId: user?.id ?? null,
      username: user?.username ?? null,
      ipAddress: info.ipAddress,
      userAgent: info.userAgent,
    });
    res.json(result);
  }));

  app.get("/api/seed/status", requireAuth, asyncHandler(async (_req: Request, res: Response) => {
    res.json(await getDemoDataStatus());
  }));

  // Task #389 — one-time backfill of Origin (provenance) + producer-aware
  // guidance onto conversion reports created before the Task #388 upgrade.
  // Re-runs the worker's own fidelity analysis over stored reports (load
  // script present → in_app_load; bare .qvd source → standalone_upload) and
  // persists the refreshed mFidelity block, so old reports render Origin
  // badges and specific placeholder guidance without re-running conversions.
  // Idempotent (provenance-stamped reports are skipped — safe to re-invoke
  // until `updated` returns 0), skips active jobs, audited per updated job
  // plus one run-summary row. Admin-only.
  app.post(
    "/api/admin/report-guidance-backfill",
    requireRole("admin"),
    validate(reportGuidanceBackfillBodySchema),
    asyncHandler(async (req: Request, res: Response) => {
      const body = (req.body ?? {}) as { limit?: number; dryRun?: boolean };
      const info = getClientInfo(req);
      const user = getEffectiveUser(req) as { id?: string; username?: string } | null;
      const result = await runReportGuidanceBackfill({
        storage,
        limit: body.limit ?? 1000,
        dryRun: body.dryRun ?? false,
        triggeredBy: user?.username ?? user?.id ?? info.userId ?? null,
        ipAddress: info.ipAddress,
        userAgent: info.userAgent,
      });
      res.json(result);
    }),
  );

  app.get("/api/stats", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const stats = await storage.getDashboardStats();
    res.json(stats);
  }));

  app.get("/api/predictive-insights", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const stats = await storage.getDashboardStats();
    const jobs = await storage.getConversionJobs();

    const completedJobs = jobs.filter(j => j.status === "completed");
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const recentCompletions = completedJobs.filter(j =>
      j.completedAt && new Date(j.completedAt) > thirtyDaysAgo
    );

    const dailyVelocity = recentCompletions.length > 0
      ? recentCompletions.length / 30
      : completedJobs.length / 90;

    const inProgressJobs = jobs.filter(j =>
      j.status === "parsing" || j.status === "converting" || j.status === "generating"
    );
    const pendingAndInProgress = stats.pendingJobs + inProgressJobs.length;

    const daysToCompletion = dailyVelocity > 0
      ? Math.ceil(pendingAndInProgress / dailyVelocity)
      : null;

    const estimatedCompletionDate = daysToCompletion
      ? new Date(now.getTime() + daysToCompletion * 24 * 60 * 60 * 1000).toISOString()
      : null;

    const confidenceScore = Math.min(100, Math.round((recentCompletions.length / 10) * 100));

    const expectedVelocity = 5;
    let paceStatus: "ahead" | "on_track" | "behind" = "on_track";
    if (dailyVelocity > expectedVelocity * 1.2) paceStatus = "ahead";
    else if (dailyVelocity < expectedVelocity * 0.8) paceStatus = "behind";

    const riskFactors: Array<{type: string; severity: string; description: string}> = [];
    if (stats.failedJobs > stats.completedJobs * 0.1) {
      riskFactors.push({
        type: "high_failure_rate",
        severity: "warning",
        description: `Failure rate is ${Math.round((stats.failedJobs / (stats.completedJobs + stats.failedJobs)) * 100)}% - above 10% threshold`
      });
    }
    if (pendingAndInProgress > 100 && dailyVelocity < 3) {
      riskFactors.push({
        type: "low_throughput",
        severity: "critical",
        description: "Processing velocity is low with high backlog"
      });
    }

    const weeklyTrend = {
      lastWeek: recentCompletions.filter(j =>
        j.completedAt && new Date(j.completedAt) > new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
      ).length,
      twoWeeksAgo: recentCompletions.filter(j =>
        j.completedAt &&
        new Date(j.completedAt) > new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000) &&
        new Date(j.completedAt) <= new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)
      ).length,
    };

    res.json({
      estimatedCompletionDate,
      daysToCompletion,
      dailyVelocity: Math.round(dailyVelocity * 10) / 10,
      confidenceScore,
      paceStatus,
      riskFactors,
      weeklyTrend,
      totalRemaining: pendingAndInProgress,
      completedTotal: stats.completedJobs,
      successRate: stats.successRate
    });
  }));

  app.get("/api/risk-detection", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const jobs = await storage.getConversionJobs();
    const dataSources = await storage.getDataSources();

    const risks: Array<{
      id: string;
      type: string;
      severity: "low" | "medium" | "high" | "critical";
      title: string;
      description: string;
      affectedItems: string[];
      recommendation: string;
      detectedAt: string;
    }> = [];

    const highComplexityJobs = jobs.filter(j =>
      j.status === "pending" && j.sourceFileSize && j.sourceFileSize > 50 * 1024 * 1024
    );
    if (highComplexityJobs.length > 0) {
      risks.push({
        id: "hc-" + Date.now(),
        type: "high_complexity",
        severity: "high",
        title: "Large Files Detected",
        description: `${highComplexityJobs.length} file(s) exceed 50MB and may require extended processing`,
        affectedItems: highComplexityJobs.map(j => j.sourceFileName),
        recommendation: "Consider breaking these files into smaller components or scheduling during off-peak hours",
        detectedAt: new Date().toISOString()
      });
    }

    const stalledJobs = jobs.filter(j => {
      const isInProgress = j.status === "parsing" || j.status === "converting" || j.status === "generating";
      if (!isInProgress || !j.createdAt) return false;
      const hoursElapsed = (Date.now() - new Date(j.createdAt).getTime()) / (1000 * 60 * 60);
      return hoursElapsed > 24;
    });
    if (stalledJobs.length > 0) {
      risks.push({
        id: "stall-" + Date.now(),
        type: "stalled_jobs",
        severity: "critical",
        title: "Stalled Conversions Detected",
        description: `${stalledJobs.length} job(s) have been in progress for over 24 hours`,
        affectedItems: stalledJobs.map(j => j.sourceFileName),
        recommendation: "These jobs may need manual intervention. Consider retrying or checking for system issues.",
        detectedAt: new Date().toISOString()
      });
    }

    const failedJobs = jobs.filter(j => j.status === "failed");
    const recentFailed = failedJobs.slice(0, 10);
    const commonErrors: Record<string, number> = {};
    recentFailed.forEach(j => {
      const errorType = j.errorMessage?.split(':')[0] || "Unknown";
      commonErrors[errorType] = (commonErrors[errorType] || 0) + 1;
    });

    const topError = Object.entries(commonErrors).sort((a, b) => b[1] - a[1])[0];
    if (topError && topError[1] >= 3) {
      risks.push({
        id: "pattern-" + Date.now(),
        type: "error_pattern",
        severity: "medium",
        title: "Recurring Error Pattern",
        description: `"${topError[0]}" error has occurred ${topError[1]} times recently`,
        affectedItems: recentFailed.filter(j => j.errorMessage?.startsWith(topError[0])).map(j => j.sourceFileName),
        recommendation: "Investigate the root cause of this recurring error type",
        detectedAt: new Date().toISOString()
      });
    }

    const unmappedSources = dataSources.filter(ds => ds.credentialStatus === 'pending');
    if (unmappedSources.length > 5) {
      risks.push({
        id: "ds-" + Date.now(),
        type: "unmapped_sources",
        severity: "medium",
        title: "Unmapped Data Sources",
        description: `${unmappedSources.length} data sources need Power BI mapping before migration`,
        affectedItems: unmappedSources.slice(0, 5).map(ds => ds.name),
        recommendation: "Complete data source mapping in the Data Sources page before proceeding",
        detectedAt: new Date().toISOString()
      });
    }

    const riskScore = Math.min(100, risks.reduce((acc, r) => {
      const weights = { low: 5, medium: 15, high: 25, critical: 40 };
      return acc + weights[r.severity];
    }, 0));

    res.json({
      overallRiskScore: riskScore,
      riskLevel: riskScore < 20 ? "low" : riskScore < 50 ? "medium" : riskScore < 75 ? "high" : "critical",
      risks,
      lastAssessment: new Date().toISOString()
    });
  }));

  app.get("/api/notification-preferences", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const actor = getEffectiveUser(req);
    const requestedUserId = req.query.userId != null ? String(req.query.userId) : undefined;
    // Own-or-admin scoping: these prefs carry emailAddress/slackWebhook, so a
    // non-admin may only read THEIR OWN. Refuse an explicit mismatched userId
    // (honesty policy — no silent substitution); default to the actor's own id
    // when omitted. Admins may read any user (or the shared "default" bucket).
    let userId: string;
    if (actor && actor.role !== "admin") {
      if (requestedUserId != null && requestedUserId !== actor.id) {
        return res.status(403).json({ error: "Insufficient permissions" });
      }
      userId = actor.id;
    } else {
      userId = requestedUserId || "default";
    }
    const preferences = await storage.getNotificationPreferences(userId);
    res.json(preferences || {
      userId: userId,
      emailEnabled: "true",
      emailAddress: null,
      notifyOnComplete: "true",
      notifyOnFailed: "true",
      notifyOnRiskAlert: "true",
      notifyOnCertification: "true",
      slackWebhook: null,
      slackEnabled: "false",
    });
  }));

  app.post("/api/notification-preferences", requireAuth, validate(insertNotificationPreferencesSchema), asyncHandler(async (req: Request, res: Response) => {
    const actor = getEffectiveUser(req);
    // Task #536 — ownership is SERVER-derived, mirroring Task #533's user
    // preferences: the schema REJECTS any client-supplied userId (z.never()),
    // and the target bucket comes from the session. Non-admins write THEIR
    // OWN prefs; admins write the shared "default" bucket — symmetric with
    // the GET above, which is what the admin Settings page reads and edits.
    // Admins targeting a specific user go through the URL-scoped route below,
    // where the target is auditable middleware-checked evidence, not body data.
    const userId = actor && actor.role !== "admin" ? actor.id : "default";
    const { userId: _clientOwner, ...prefs } = req.body;
    const preferences = await storage.upsertNotificationPreferences(userId, prefs);
    res.status(201).json(preferences);
  }));

  app.post("/api/notification-preferences/:userId", requireSelfOrAdmin("userId"), validate(insertNotificationPreferencesSchema), asyncHandler(async (req: Request, res: Response) => {
    // Task #536 — URL-scoped write: requireSelfOrAdmin guarantees the actor
    // IS the target user or an admin before the handler runs. The shared
    // "default" bucket self-rejects for non-admins (no user has id "default").
    const { userId: _clientOwner, ...prefs } = req.body;
    const preferences = await storage.upsertNotificationPreferences(String(req.params.userId), prefs);
    res.status(201).json(preferences);
  }));

  // The /api/scheduled-conversions surface was REMOVED in Task #550: it had
  // no client caller, no executor ever consumed schedule rows, and its
  // client-supplied source_file_path was poisoned evidence for the
  // GET /objects/* entitlement (see threat_model.md). Table dropped by
  // migrations mssql/0059 + sqlite/0012.

  app.get("/api/export-history", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const actor = getEffectiveUser(req);
    if (!actor) {
      return res.status(401).json({ error: "Authentication required" });
    }
    const history = actor.role === "admin"
      ? await storage.getExportHistory()
      : await storage.getExportHistory({
          submittedBy: actor.username ?? null,
          scope: scopeFromRequest(req),
        });
    res.json(history);
  }));

  // Browser-local PDF/XLSX/HTML files never become trusted server artifacts:
  // there is deliberately no public POST /api/export-history route. Only
  // server-side producers may call storage.createExportHistory(). Re-download
  // is intentionally absent until a producer persists a canonical artifact
  // that the active storage adapter can actually serve.

  app.get("/api/source-systems", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    res.json([]);
  }));

  app.get("/api/source-systems/:id", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    res.status(404).json({ error: "Source system not found" });
  }));

  app.post("/api/source-systems", requireAuth, validate(insertSourceSystemSchema), asyncHandler(async (req: Request, res: Response) => {
    const clientInfo = getClientInfo(req);
    res.status(201).json({ id: "demo-id", ...req.body });
  }));

  app.get("/api/data-lineage/nodes", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    res.json([]);
  }));

  app.get("/api/data-lineage/edges", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    res.json([]);
  }));

  app.get("/api/impact-matrix", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    res.json([]);
  }));

  app.get("/api/orphaned-data", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    res.json([]);
  }));

  app.get("/api/credential-inventory", requireRole("admin"), asyncHandler(async (req: Request, res: Response) => {
    res.json([]);
  }));

  app.get("/api/user-preferences/:userId", requireAuth, requireSelfOrAdmin(), asyncHandler(async (req: Request, res: Response) => {
    const preferences = await storage.getUserPreferences(String(req.params.userId));
    res.json(preferences || {
      userId: String(req.params.userId),
      chatbotVoiceEnabled: 0,
      chatbotAutoSuggestions: 1,
      chatbotProactiveAlerts: 1,
      customTerminology: {},
      learnedPatterns: {},
      favoriteActions: [],
      recentPages: [],
      dashboardLayout: {},
      pinnedMetrics: [],
    });
  }));

  app.post("/api/user-preferences", requireAuth, validate(insertUserPreferencesSchema), asyncHandler(async (req: Request, res: Response) => {
    const actor = getEffectiveUser(req);
    if (!actor) {
      return res.status(401).json({ error: "Authentication required" });
    }
    // Task #533 — validation now REJECTS any client-supplied userId outright
    // (shared/schema.ts, same z.never() pattern as chat conversations), so
    // preferences are always written under the authenticated actor — for
    // admins too: body-targeted writes into another user's preferences are
    // gone. Admin support edits for a specific user go through the
    // `:userId`-scoped routes below, where the target comes from the URL,
    // never from an owner field in the payload. The owner is a dedicated
    // required storage parameter, not part of the validated body.
    const preferences = await storage.upsertUserPreferences({
      ...req.body,
      userId: actor.id,
    });
    res.status(201).json(preferences);
  }));

  app.patch("/api/user-preferences/:userId/terminology", requireAuth, requireSelfOrAdmin(), asyncHandler(async (req: Request, res: Response) => {
    const preferences = await storage.updateCustomTerminology(String(req.params.userId), req.body);
    res.json(preferences);
  }));

  app.patch("/api/user-preferences/:userId/recent-pages", requireAuth, requireSelfOrAdmin(), asyncHandler(async (req: Request, res: Response) => {
    const { page } = req.body;
    const preferences = await storage.addRecentPage(String(req.params.userId), page);
    res.json(preferences);
  }));

  // ── Migration Command Center endpoints (Sprint #15 turn 7) ───────────────
  // The /command-center page consumes these three endpoints. Until now they
  // returned 404 and the page silently fell back to TanStack-Query
  // placeholderData. We derive real values from existing storage so the page
  // reflects the actual deployment state.

  app.get("/api/migration-projects/stats", requireAuth, asyncHandler(async (_req: Request, res: Response) => {
    // Sourced from real schema (shared/schema.ts):
    //   - totalApps / convertedApps / blockers ← conversion_jobs (status, priority)
    //   - deployedApps                         ← deployments.status='completed' (deployment_status enum)
    //   - validatedApps                        ← jobs whose expressions are ALL translation_status='translated'
    //   - expressionsConverted / highConfidence ← expressions.translation_status + complexity
    const [stats, jobs, deployments, exprs] = await Promise.all([
      storage.getDashboardStats(),
      storage.getConversionJobs(),
      storage.getDeployments(),
      storage.getExpressions({ limit: 10000, offset: 0 }),
    ]);

    const completedJobs = jobs.filter(j => j.status === "completed");
    const blockedJobs = jobs.filter(j =>
      j.status === "failed" || (j.priority === "critical" && j.status === "pending")
    );

    // deployedApps = distinct jobIds with at least one successful deployment
    const deployedJobIds = new Set(
      deployments.filter(d => d.status === "completed").map(d => d.jobId)
    );

    // validatedApps = jobs where every captured expression is fully translated
    // (no needs_review / manual_required / not_translatable rows remain).
    const exprByJob = new Map<string, { total: number; pending: number }>();
    for (const e of exprs) {
      if (!e.jobId) continue;
      const cur = exprByJob.get(e.jobId) ?? { total: 0, pending: 0 };
      cur.total += 1;
      if (e.translationStatus !== "translated") cur.pending += 1;
      exprByJob.set(e.jobId, cur);
    }
    let validatedApps = 0;
    exprByJob.forEach((c) => {
      if (c.total > 0 && c.pending === 0) validatedApps += 1;
    });

    const expressionsConverted = exprs.filter(e => e.translationStatus === "translated").length;
    // High-confidence proxy: translated AND complexity in {simple, moderate} (the schema
    // doesn't store a numeric confidenceScore on the expressions row, so we use
    // complexity as the conservative proxy. Complex translations require review.)
    const highConfidence = exprs.filter(e =>
      e.translationStatus === "translated" && (e.complexity === "simple" || e.complexity === "moderate")
    ).length;

    // Task #14: aggregate validation-suite footprint across all completed jobs
    // so the Migration Command Center can show the auto/manual split at a
    // glance. Single SELECT (CASE/SUM + COUNT DISTINCT) — no per-job round-trip,
    // so the stats endpoint stays O(1) regardless of backlog size.
    const suiteAgg = completedJobs.length > 0
      ? await storage.getValidationSuiteAggregate()
      : { autoRulesTotal: 0, manualRulesTotal: 0, jobsWithAutoSuite: 0 };

    res.json({
      totalApps: stats.totalJobs,
      convertedApps: completedJobs.length,
      validatedApps,
      deployedApps: deployedJobIds.size,
      expressionsConverted,
      highConfidence,
      blockers: blockedJobs.length,
      validationSuites: {
        autoRulesTotal: suiteAgg.autoRulesTotal,
        manualRulesTotal: suiteAgg.manualRulesTotal,
        totalRules: suiteAgg.autoRulesTotal + suiteAgg.manualRulesTotal,
        jobsWithAutoSuite: suiteAgg.jobsWithAutoSuite,
        jobsCompleted: completedJobs.length,
      },
    });
  }));

  app.get("/api/recommendations", requireAuth, asyncHandler(async (_req: Request, res: Response) => {
    const stats = await storage.getDashboardStats();
    const jobs = await storage.getConversionJobs();

    const recs: Array<{
      id: string;
      type: "next_step" | "tool_suggestion" | "risk_mitigation" | "optimization";
      priority: "high" | "medium" | "low";
      title: string;
      description: string;
      actionUrl: string;
      actionLabel: string;
      toolName: string;
    }> = [];

    const failedJobs = jobs.filter(j => j.status === "failed");
    if (failedJobs.length > 0) {
      recs.push({
        id: "rec-failed-" + failedJobs.length,
        type: "risk_mitigation",
        priority: failedJobs.length > 5 ? "high" : "medium",
        title: "Resolve failed conversions",
        description: `${failedJobs.length} job${failedJobs.length === 1 ? "" : "s"} failed and need investigation.`,
        actionUrl: "/queue",
        actionLabel: "Review failures",
        toolName: "Migration Queue",
      });
    }

    const criticalPending = jobs.filter(j => j.priority === "critical" && j.status === "pending");
    if (criticalPending.length > 0) {
      recs.push({
        id: "rec-critical-" + criticalPending.length,
        type: "next_step",
        priority: "high",
        title: "Process critical-priority backlog",
        description: `${criticalPending.length} critical-priority dashboard${criticalPending.length === 1 ? " is" : "s are"} waiting in the queue.`,
        actionUrl: "/queue",
        actionLabel: "Open queue",
        toolName: "Migration Queue",
      });
    }

    if (stats.pendingJobs > 50) {
      recs.push({
        id: "rec-batch-" + stats.pendingJobs,
        type: "tool_suggestion",
        priority: "medium",
        title: "Use batch upload for large backlog",
        description: `${stats.pendingJobs} dashboards are queued — batch upload can speed up intake.`,
        actionUrl: "/upload",
        actionLabel: "Open uploader",
        toolName: "Batch Upload",
      });
    }

    if (stats.successRate < 80 && stats.completedJobs + stats.failedJobs >= 10) {
      recs.push({
        id: "rec-success-" + Math.round(stats.successRate),
        type: "optimization",
        priority: "high",
        title: "Investigate low success rate",
        description: `Current success rate is ${Math.round(stats.successRate)}% — review the DAX optimizer for common failure patterns.`,
        actionUrl: "/dax-optimizer",
        actionLabel: "Open optimizer",
        toolName: "DAX Optimizer",
      });
    }

    if (recs.length === 0) {
      // State-aware fallback: "upload your first dashboard" is only true on an
      // actually-empty queue. With jobs present it misstates reality (seen live
      // with a healthy, fully-converted queue — including sample data, which is
      // deliberately NOT excluded here: sample jobs are real jobs).
      const doneJobs = jobs.filter(
        (j) => j.status === "completed" || j.status === "completed_unverified",
      );
      if (jobs.length === 0) {
        recs.push({
          id: "rec-onboard",
          type: "next_step",
          priority: "medium",
          title: "Upload your first Qlik dashboard",
          description: "Start your migration by uploading a QVF, QVW, or QVD file.",
          actionUrl: "/upload",
          actionLabel: "Get started",
          toolName: "Upload",
        });
      } else if (doneJobs.length > 0) {
        recs.push({
          id: "rec-review-" + doneJobs.length,
          type: "next_step",
          priority: "medium",
          title: "Review your conversion results",
          description: `${doneJobs.length} conversion${doneJobs.length === 1 ? " is" : "s are"} done — open each report to see what auto-converted and what needs a human.`,
          actionUrl: "/queue",
          actionLabel: "Open queue",
          toolName: "Migration Queue",
        });
      } else {
        recs.push({
          id: "rec-progress-" + jobs.length,
          type: "next_step",
          priority: "low",
          title: "Conversions in progress",
          description: `${jobs.length} job${jobs.length === 1 ? " is" : "s are"} queued or converting — results land in the queue as they finish.`,
          actionUrl: "/queue",
          actionLabel: "Watch progress",
          toolName: "Migration Queue",
        });
      }
    }

    res.json(recs);
  }));

  app.get("/api/activity-feed", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const { limit } = parsePageParams(req.query as Record<string, unknown>, { defaultLimit: 20, maxLimit: 50 });
    const audits = await storage.getAuditLogs({ limit, offset: 0 });

    // Map auditActionEnum (shared/schema.ts:171) → UI activity vocabulary.
    // Source of truth: ["file_uploaded","conversion_started","conversion_progress",
    //                   "conversion_completed","conversion_failed","file_downloaded","file_deleted"].
    // The UI only knows four activity buckets; we map every real enum value:
    //   conversion_started/progress/completed/failed → "conversion"
    //   file_uploaded                                 → "conversion" (the start of a job)
    //   file_downloaded                               → "deployment" (delivery to user/Power BI)
    //   file_deleted                                  → "comment"   (admin/cleanup action)
    const ACTION_TO_TYPE: Record<string, "conversion" | "validation" | "deployment" | "comment"> = {
      file_uploaded:        "conversion",
      conversion_started:   "conversion",
      conversion_progress:  "conversion",
      conversion_completed: "conversion",
      conversion_failed:    "conversion",
      file_downloaded:      "deployment",
      file_deleted:         "comment",
    };

    const ACTION_TO_TITLE: Record<string, string> = {
      file_uploaded:        "File uploaded",
      conversion_started:   "Conversion started",
      conversion_progress:  "Conversion in progress",
      conversion_completed: "Conversion completed",
      conversion_failed:    "Conversion failed",
      file_downloaded:      "File downloaded",
      file_deleted:         "File deleted",
    };

    const items = audits.map((a: any) => {
      const action = String(a.action ?? "");
      const details = (a.details ?? {}) as Record<string, unknown>;
      return {
        id: String(a.id),
        type: ACTION_TO_TYPE[action] ?? "comment",
        title: ACTION_TO_TITLE[action] ?? action.replace(/_/g, " "),
        description: typeof details.message === "string"
          ? details.message
          : (typeof details.summary === "string" ? details.summary : action.replace(/_/g, " ")),
        actor: a.username ?? "system",
        timestamp: a.createdAt instanceof Date ? a.createdAt.toISOString() : String(a.createdAt),
        entityName: typeof details.fileName === "string" ? details.fileName : undefined,
      };
    });

    res.json(items);
  }));
}
