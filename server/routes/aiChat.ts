import type { Express, Request, Response } from "express";
import multer from "multer";
import path from "path";
import { randomUUID } from "crypto";
import { z } from "zod";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth, getEffectiveUser } from "../middleware/auth";
import { scopeFromRequest } from "../middleware/scope";
import { validate } from "../middleware/validate";
import { insertChatConversationSchema, insertChatWizardSchema, insertSmartAlertSchema, insertSharedConversationSchema } from "@shared/schema";
import { getOpenAi, isAiConfigured, runChatCompletionStream } from "../services/openaiClient";
import { PhiBlockedError } from "../services/phiClassifier";
import { QuotaExceededError } from "../services/metering";
import { log } from "../index";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import { appendAuditLog, type AuditWritePayload } from "../audit/chain";

const analyzeUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 500 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    // VizShift is Qlik-only by design (see docs/honesty-policy.md). Both
    // the AI sizing assistant and the conversion endpoint at
    // server/routes/jobs.ts accept the same Qlik extensions.
    if ([".qvd", ".qvw", ".qvf"].includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error("Only Qlik files (QVD, QVW, QVF) are allowed"));
    }
  },
});

function analyzeFileComplexity(fileName: string, fileSize: number): {
  complexityScore: number;
  complexityLevel: "low" | "medium" | "high" | "critical";
  estimatedConversionTime: string;
  riskFactors: { factor: string; severity: "low" | "medium" | "high"; description: string }[];
  recommendations: string[];
  metrics: { label: string; value: string }[];
} {
  const ext = path.extname(fileName).toLowerCase();
  const fileSizeMB = fileSize / (1024 * 1024);
  
  const typeComplexity: Record<string, number> = {
    ".qvd": 20,
    ".qvw": 60,
    ".qvf": 55,
  };
  
  let complexityScore = typeComplexity[ext] || 50;
  
  if (fileSizeMB > 100) complexityScore += 25;
  else if (fileSizeMB > 50) complexityScore += 15;
  else if (fileSizeMB > 10) complexityScore += 10;
  else if (fileSizeMB > 1) complexityScore += 5;
  
  complexityScore = Math.min(100, complexityScore);
  
  let complexityLevel: "low" | "medium" | "high" | "critical";
  if (complexityScore >= 80) complexityLevel = "critical";
  else if (complexityScore >= 60) complexityLevel = "high";
  else if (complexityScore >= 40) complexityLevel = "medium";
  else complexityLevel = "low";
  
  let estimatedMinutes = Math.ceil(complexityScore / 10) + Math.ceil(fileSizeMB / 5);
  let estimatedConversionTime: string;
  if (estimatedMinutes < 5) estimatedConversionTime = "< 5 minutes";
  else if (estimatedMinutes < 15) estimatedConversionTime = "5-15 minutes";
  else if (estimatedMinutes < 30) estimatedConversionTime = "15-30 minutes";
  else if (estimatedMinutes < 60) estimatedConversionTime = "30-60 minutes";
  else estimatedConversionTime = `${Math.ceil(estimatedMinutes / 60)} hours`;
  
  const riskFactors: { factor: string; severity: "low" | "medium" | "high"; description: string }[] = [];
  
  if (fileSizeMB > 100) {
    riskFactors.push({
      factor: "Large File Size",
      severity: "high",
      description: `File is ${fileSizeMB.toFixed(1)} MB - may require extended processing time`,
    });
  } else if (fileSizeMB > 50) {
    riskFactors.push({
      factor: "Moderate File Size",
      severity: "medium",
      description: `File is ${fileSizeMB.toFixed(1)} MB - standard processing expected`,
    });
  }
  
  if ([".qvw", ".qvf"].includes(ext)) {
    riskFactors.push({
      factor: "Application File",
      severity: "medium",
      description: "Application files contain complex expressions and visualizations that require careful translation",
    });
  }
  
  const recommendations: string[] = [];
  
  if (complexityLevel === "critical" || complexityLevel === "high") {
    recommendations.push("Consider setting this conversion to 'High' or 'Critical' priority for faster processing");
    recommendations.push("Review the DAX translation output carefully after conversion");
  }
  
  if (fileSizeMB > 50) {
    recommendations.push("Large files may benefit from batch processing during off-peak hours");
  }
  
  if ([".qvw", ".qvf"].includes(ext)) {
    recommendations.push("Review Section Access settings if security conversion is required");
    recommendations.push("Check for complex Set Analysis expressions that may need manual review");
  }
  
  recommendations.push("Run data validation after conversion to ensure accuracy");
  
  const metrics = [
    { label: "File Type", value: ext.replace(".", "").toUpperCase() },
    { label: "File Size", value: fileSizeMB < 1 ? `${(fileSize / 1024).toFixed(0)} KB` : `${fileSizeMB.toFixed(1)} MB` },
    { label: "Complexity Score", value: `${complexityScore}/100` },
    { label: "Estimated Time", value: estimatedConversionTime },
    { label: "Risk Level", value: complexityLevel.charAt(0).toUpperCase() + complexityLevel.slice(1) },
  ];
  
  return {
    complexityScore,
    complexityLevel,
    estimatedConversionTime,
    riskFactors,
    recommendations,
    metrics,
  };
}

// Constructed lazily so the customer's OPENAI_API_KEY is read at request
// time — supports rotation without a process restart and keeps the module
// importable even when AI is disabled.
function aiClient() {
  return getOpenAi();
}

const PLATFORM_SYSTEM_PROMPT = `You are VizShift Assistant, an expert AI helper for the VizShift enterprise migration platform. You have REAL-TIME ACCESS to all platform data and can provide specific, actionable insights.

## YOUR CAPABILITIES:
1. **Real-Time Platform Data**: You can see all jobs, data sources, expressions, audit logs, and analytics
2. **Migration Walkthrough**: Guide users step-by-step through any migration phase
3. **In-Depth Analytics**: Provide detailed breakdowns of success rates, timelines, complexity, and ROI
4. **Troubleshooting**: Identify failed jobs and recommend fixes based on error patterns
5. **Recommendations**: Suggest next actions based on current platform state

## PLATFORM FEATURES (72+):
- File Conversion: QVD, QVW, QVF (Qlik) to Power BI PBIX. VizShift is Qlik-only by design — other source platforms (Tableau, MicroStrategy, etc.) are out of scope. If a user asks about migrating from another platform, say so plainly.
- DAX Translation: 50+ Qlik expression mappings (Sum, Count, If, Concat, Date, etc.)
- Batch Processing: Priority queuing (critical/high/normal/low)
- Audit Logging: 7-year audit trail for enterprise compliance
- Executive Dashboard: Real-time progress, ROI tracking, risk scoring

## KEY PAGES TO REFERENCE:
- /upload - Upload new Qlik files (QVD, QVW, QVF) for conversion
- /dashboard - Main dashboard with overview stats
- /queue - Priority queue management
- /data-sources - Data source mappings and dependencies
- /expressions - Expression translation library
- /executive-dashboard - Executive-level analytics
- /migration-calculator - ROI and effort estimation
- /regression-testing - Automated data validation
- /adoption-dashboard - User adoption tracking

## RESPONSE GUIDELINES:
1. **Be Specific**: Use actual job names, percentages, and counts from the data
2. **Proactive Insights**: If you notice issues (failed jobs, low success rates), mention them
3. **Actionable Steps**: Always provide clear next steps
4. **Reference Data**: Quote specific metrics when answering analytics questions
5. **Migration Guidance**: For walkthrough requests, provide numbered step-by-step instructions

## WHEN ASKED ABOUT STATUS:
- Report exact counts: "You have X jobs completed, Y in progress, Z pending"
- Highlight any failures: "I notice 2 jobs failed recently: [job names]"
- Provide success rate: "Your overall success rate is XX%"

## WHEN ASKED FOR WALKTHROUGH:
Provide step-by-step guidance like:
1. Go to /upload and select your Qlik file
2. Choose priority level (recommend 'high' for critical dashboards)
3. Monitor progress in /queue
4. Review converted expressions in /expressions
5. Download PBIX from the job details page

## WHEN ASKED FOR ANALYTICS:
- Break down by category, department, or time period if data available
- Compare metrics (e.g., "QVD files convert 15% faster than QVW")
- Identify trends and patterns`;

async function buildPlatformContext(req: Request): Promise<string> {
  try {
    const [
      stats,
      jobs,
      dataSources,
      expressions,
      auditLogs,
      phases,
      riskScores,
      roiSummary,
      adoptionSummary,
      regressionTests,
    ] = await Promise.all([
      storage.getDashboardStats(),
      storage.getConversionJobs(),
      storage.getDataSources(),
      storage.getExpressions(),
      storage.getAuditLogs(),
      storage.getMigrationPhases(),
      storage.getRiskScores(),
      storage.getRoiSummary(),
      storage.getAdoptionSummary(),
      storage.getRegressionTests(scopeFromRequest(req)),
    ]);

    const jobsByStatus = {
      completed: jobs.filter(j => j.status === 'completed'),
      inProgress: jobs.filter(j => j.status === 'converting' || j.status === 'parsing' || j.status === 'generating'),
      pending: jobs.filter(j => j.status === 'pending'),
      failed: jobs.filter(j => j.status === 'failed'),
    };

    const jobsByType = {
      qvd: jobs.filter(j => j.sourceFileType === 'qvd'),
      qvw: jobs.filter(j => j.sourceFileType === 'qvw'),
      qvf: jobs.filter(j => j.sourceFileType === 'qvf'),
    };

    const jobsByPriority = {
      critical: jobs.filter(j => j.priority === 'critical'),
      high: jobs.filter(j => j.priority === 'high'),
      normal: jobs.filter(j => j.priority === 'normal'),
      low: jobs.filter(j => j.priority === 'low'),
    };

    const translatedExpressions = expressions.filter(e => e.daxExpression);
    const needsReviewExpressions = expressions.filter(e => e.translationStatus === 'needs_review');
    
    const recentAuditLogs = auditLogs.slice(0, 10);

    return `
## REAL-TIME PLATFORM DATA:

### Overall Statistics:
- Total Jobs: ${stats.totalJobs}
- Completed: ${jobsByStatus.completed.length} (${stats.successRate}% success rate)
- In Progress: ${jobsByStatus.inProgress.length}
- Pending: ${jobsByStatus.pending.length}
- Failed: ${jobsByStatus.failed.length}
- Total Data Sources: ${dataSources.length}

### Jobs by File Type:
- QVD files: ${jobsByType.qvd.length}
- QVW files: ${jobsByType.qvw.length}
- QVF files: ${jobsByType.qvf.length}

### Jobs by Priority:
- Critical: ${jobsByPriority.critical.length}
- High: ${jobsByPriority.high.length}
- Normal: ${jobsByPriority.normal.length}
- Low: ${jobsByPriority.low.length}

### Expression Translation:
- Total Expressions: ${expressions.length}
- Successfully Translated: ${translatedExpressions.length}
- Needs Review: ${needsReviewExpressions.length}

### ROI Summary:
- Total Hours Saved: ${roiSummary.totalHoursSaved}
- Total Cost Savings: $${roiSummary.totalCostSavings.toLocaleString()}
- Average Conversion Time: ${roiSummary.avgConversionTime} minutes

### Adoption Summary:
- Total Dashboards Deployed: ${adoptionSummary.totalDashboards}
- Average Adoption Rate: ${adoptionSummary.avgAdoptionRate}%
- Low Adoption Alerts: ${adoptionSummary.lowAdoptionCount}
- Training Needed: ${adoptionSummary.trainingNeeded}

### Migration Phases:
${phases.map(p => `- ${p.name}: ${p.status} (Wave ${p.waveNumber})`).join('\n')}

### Data Sources (${dataSources.length} total):
${dataSources.slice(0, 10).map(ds => `- ${ds.name}: ${ds.type} -> Power BI (${ds.credentialStatus})`).join('\n')}
${dataSources.length > 10 ? `... and ${dataSources.length - 10} more` : ''}

### Failed Jobs (needs attention):
${jobsByStatus.failed.length > 0 
  ? jobsByStatus.failed.map(j => `- ${j.name} (${j.sourceFileType}): Failed - check logs`).join('\n')
  : 'No failed jobs - everything is running smoothly!'}

### Recently Completed Jobs:
${jobsByStatus.completed.slice(0, 5).map(j => `- ${j.name} (${j.sourceFileType}, ${j.priority} priority)`).join('\n')}

### Active Regression Tests:
${regressionTests.length > 0 
  ? regressionTests.slice(0, 5).map(t => `- ${t.name}: ${t.lastStatus || 'pending'}`).join('\n')
  : 'No regression tests configured yet'}

### Recent Activity (Audit Log):
${recentAuditLogs.map(log => `- ${log.action} at ${log.createdAt || 'unknown'}`).join('\n')}

### Risk Overview:
${riskScores.length > 0 
  ? `- High Risk Jobs: ${riskScores.filter(r => r.overallScore && r.overallScore >= 70).length}
- Medium Risk Jobs: ${riskScores.filter(r => r.overallScore && r.overallScore >= 40 && r.overallScore < 70).length}
- Low Risk Jobs: ${riskScores.filter(r => r.overallScore && r.overallScore < 40).length}`
  : 'No risk scores calculated yet'}
`;
  } catch (error) {
    log("Error building platform context: " + (error instanceof Error ? error.message : String(error)), "error");
    return "\n[Platform context unavailable - using general knowledge]\n";
  }
}

export function registerAiChatRoutes(app: Express): void {
  // Public AI configuration probe — lets the frontend tell the user up
  // front that the assistant is unavailable instead of letting them type
  // a question and then hitting a generic error. Returns no secrets.
  app.get("/api/ai/status", (_req: Request, res: Response) => {
    res.json({ configured: isAiConfigured() });
  });

  app.post("/api/ai/chat", requireAuth, async (req: Request, res: Response) => {
    try {
      const { message, history = [] } = req.body;
      
      if (!message) {
        return res.status(400).json({ error: "Message is required" });
      }

      if (!isAiConfigured()) {
        return res.status(503).json({
          error:
            "AI Assistant is not configured. AI is optional — the rest of VizShift " +
            "(conversion, batch processing, audit, reports) works without it. To enable, " +
            "an admin can configure OpenAI or Azure OpenAI at /admin/ai-credentials, or set " +
            "OPENAI_API_KEY (or the AZURE_OPENAI_* vars) on the server.",
          code: "AI_NOT_CONFIGURED",
        });
      }

      const platformContext = await buildPlatformContext(req);

      const enhancedSystemPrompt = PLATFORM_SYSTEM_PROMPT + platformContext + `

## RESPONSE FORMAT:
Always format your responses with markdown when helpful:
- Use **bold** for emphasis
- Use \`code\` for technical terms, file names, or expressions
- Use numbered lists for step-by-step instructions
- Use bullet points for feature lists
- Reference platform pages with full paths like /upload, /queue, /expressions

## SUGGESTED FOLLOW-UPS:
At the very end of EVERY response, include exactly 3 suggested follow-up questions in this exact format:
---SUGGESTIONS---
1. [First contextual follow-up question]
2. [Second contextual follow-up question]  
3. [Third contextual follow-up question]
---END---

Make suggestions relevant to the user's query and current platform state.`;

      const messages: Array<{role: "system" | "user" | "assistant", content: string}> = [
        { role: "system", content: enhancedSystemPrompt },
        ...history.map((h: {role: string, content: string}) => ({
          role: h.role as "user" | "assistant",
          content: h.content
        })),
        { role: "user", content: message }
      ];

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      // Task #75 — every outbound payload is gated by the PHI
      // chokepoint. On policy=block this throws PhiBlockedError below.
      const userId = (req.user as { id?: string } | undefined)?.id ?? null;
      const username = (req.user as { username?: string } | undefined)?.username ?? null;
      // Task #136 (review-fix) — per-org AI attribution. Without
      // this, every chat event lands under the "unassigned" sentinel
      // and quotas/chargeback can never be cut by department.
      const orgId = (req.user as { department?: string | null } | undefined)?.department ?? null;
      const consentAttested = req.body?.phiConsent === true;
      const stream = await runChatCompletionStream(
        {
          model: "gpt-4.1-mini",
          messages,
          max_completion_tokens: 2048,
        },
        {
          caller: "aiChat",
          userId,
          username,
          orgId,
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
          consentAttested,
        },
      );

      let fullResponse = "";
      for await (const chunk of stream) {
        const content = chunk.choices[0]?.delta?.content || "";
        if (content) {
          fullResponse += content;
          res.write(`data: ${JSON.stringify({ content })}\n\n`);
        }
      }

      let suggestions: string[] = [];
      let cleanResponse = fullResponse;
      
      const suggestionsMatch = fullResponse.match(/---SUGGESTIONS---\s*([\s\S]*?)\s*---END---/);
      if (suggestionsMatch) {
        cleanResponse = fullResponse.replace(/---SUGGESTIONS---[\s\S]*?---END---/, '').trim();
        const suggestionLines = suggestionsMatch[1].split('\n').filter(line => line.trim());
        suggestions = suggestionLines.map(line => line.replace(/^\d+\.\s*/, '').trim()).filter(s => s.length > 0).slice(0, 3);
      }

      res.write(`data: ${JSON.stringify({ done: true, fullResponse: cleanResponse, suggestions })}\n\n`);
      res.end();
    } catch (error) {
      // Task #75 — translate PHI gate refusals to a structured 451
      // response carrying ONLY class names + counts (no PHI).
      if (error instanceof PhiBlockedError) {
        log(
          "AI chat blocked by PHI policy: " +
            error.patternClasses.join(",") +
            (error.reason ? ` (${error.reason})` : ""),
          "warn",
        );
        const body = {
          error: error.message,
          code: error.code,
          reason: error.reason,
          patternClasses: error.patternClasses,
          matches: error.matches,
        };
        if (res.headersSent) {
          res.write(`data: ${JSON.stringify(body)}\n\n`);
          res.end();
        } else {
          res.status(error.statusCode).json(body);
        }
        return;
      }
      // Task #136 (review-fix #1) — surface QuotaExceededError as a
      // structured 429 with a stable code, matching the upload + sidecar
      // chokepoints. Quota denials are already audited by
      // `enforceQuotaOrAudit`; this only translates the exception shape
      // for the client.
      if (error instanceof QuotaExceededError) {
        log(
          `AI chat quota refused: org=${error.orgId} kind=${error.kind} used=${error.used} cap=${error.cap}`,
          "warn",
        );
        const body = {
          error: error.message,
          code: "QUOTA_EXCEEDED",
          kind: error.kind,
          orgId: error.orgId,
          used: error.used,
          cap: error.cap,
          amount: error.amount,
        };
        if (res.headersSent) {
          res.write(`data: ${JSON.stringify(body)}\n\n`);
          res.end();
        } else {
          res.status(429).json(body);
        }
        return;
      }
      log("AI chat error: " + (error instanceof Error ? error.message : String(error)), "error");
      if (res.headersSent) {
        res.write(`data: ${JSON.stringify({ error: "Failed to get AI response" })}\n\n`);
        res.end();
      } else {
        res.status(500).json({ error: "Failed to get AI response" });
      }
    }
  });

  // ── Chat wizards — same ownership policy as conversations (Task #533,
  // mirroring Task #246): owners get full access; non-admins get a uniform
  // 404 on anything not theirs; admin cross-user reads/lists are audited;
  // admin cross-user writes are refused and the refusal audited.

  app.get("/api/chat/wizards", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const user = getEffectiveUser(req);
    if (!user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    // Everyone defaults to their OWN wizards — including admins. An admin
    // who needs another user's list for moderation must ask for it
    // EXPLICITLY via ?userId=<target>, which is audited below. Non-admins
    // are always pinned to their own userId regardless of the param.
    const requestedUserId = req.query.userId as string | undefined;
    const scopeUserId =
      user.role === "admin" && requestedUserId ? requestedUserId : user.id;
    const wizards = await storage.getChatWizards(scopeUserId);
    if (user.role === "admin" && scopeUserId !== user.id) {
      await appendChatModerationAudit(req, user, {
        action: "file_downloaded",
        details: {
          op: "chat_admin_list",
          surface: "wizard_list",
          requestedUserId: scopeUserId,
          count: wizards.length,
        },
      });
    }
    res.json(wizards);
  }));

  app.get("/api/chat/wizards/:id", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const access = await loadWizardForAccess(req, res, String(req.params.id), {
      mode: "read",
      surface: "wizard_get",
    });
    if (!access) return;
    res.json(access.wizard);
  }));

  app.post("/api/chat/wizards", requireAuth, validate(insertChatWizardSchema), asyncHandler(async (req: Request, res: Response) => {
    const user = getEffectiveUser(req);
    if (!user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    // A wizard may be linked to a conversation, but only to one the caller
    // OWNS — 404 (never 403) so a foreign conversation id is not confirmed
    // to exist. The storage layer re-checks this independently.
    if (req.body.conversationId != null) {
      const parent = await storage.getChatConversation(String(req.body.conversationId));
      if (!parent || parent.userId !== user.id) {
        return res.status(404).json({ error: "Conversation not found" });
      }
    }
    // Wizards are always created under the authenticated user — validation
    // already rejects a client-supplied userId outright (shared/schema.ts),
    // and the owner is a dedicated required storage parameter.
    const wizard = await storage.createChatWizard({
      ...req.body,
      userId: user.id,
    });
    res.status(201).json(wizard);
  }));

  app.patch("/api/chat/wizards/:id", requireAuth, validate(insertChatWizardSchema.partial()), asyncHandler(async (req: Request, res: Response) => {
    const access = await loadWizardForAccess(req, res, String(req.params.id), {
      mode: "write",
      surface: "wizard_update",
    });
    if (!access) return;
    // Belt and suspenders: validation now REJECTS a client-supplied userId
    // outright (shared/schema.ts) and the storage layer refuses ownership
    // reassignment — this strip only matters for callers that bypass the
    // real validate middleware.
    const { userId: _ignored, ...updates } = req.body as Record<string, unknown>;
    // Re-parenting is restricted to the caller's OWN conversations, same
    // 404-shape as create; the storage layer re-checks against the
    // persisted owner.
    if (updates.conversationId != null) {
      const parent = await storage.getChatConversation(String(updates.conversationId));
      if (!parent || parent.userId !== access.user.id) {
        return res.status(404).json({ error: "Conversation not found" });
      }
    }
    const wizard = await storage.updateChatWizard(
      String(req.params.id),
      updates,
      // Storage-level re-check (defense in depth): wizard writes are
      // owner-only, so the acting user IS the expected owner. The storage
      // layer verifies this independently of the route guard above.
      { expectOwnerUserId: access.user.id },
    );
    if (!wizard) {
      return res.status(404).json({ error: "Wizard not found" });
    }
    res.json(wizard);
  }));

  app.get("/api/chat/wizard-templates", asyncHandler(async (req: Request, res: Response) => {
    const templates = [
      {
        id: "upload-workflow",
        name: "File Upload Workflow",
        description: "Step-by-step guide to upload and convert Qlik files",
        steps: [
          { id: 1, title: "Prepare Files", description: "Gather your QVD, QVW, or QVF files", action: "navigate", target: "/upload" },
          { id: 2, title: "Upload Files", description: "Drag and drop files or click to browse", action: "interact", target: "file-upload" },
          { id: 3, title: "Set Priority", description: "Choose processing priority for your files", action: "select", target: "priority" },
          { id: 4, title: "Start Conversion", description: "Click convert to begin processing", action: "click", target: "convert-button" },
          { id: 5, title: "Monitor Progress", description: "Track your conversion in the queue", action: "navigate", target: "/queue" }
        ]
      },
      {
        id: "validation-workflow",
        name: "Data Validation Workflow",
        description: "Verify converted dashboards match source data",
        steps: [
          { id: 1, title: "Select Job", description: "Choose a completed conversion to validate", action: "navigate", target: "/queue" },
          { id: 2, title: "Open Validation", description: "Click the validate button on the job", action: "click", target: "validate-button" },
          { id: 3, title: "Compare Metrics", description: "Review side-by-side data comparison", action: "review", target: "comparison-view" },
          { id: 4, title: "Run Tests", description: "Execute automated regression tests", action: "click", target: "run-tests" },
          { id: 5, title: "Approve Results", description: "Mark validation as complete", action: "click", target: "approve-button" }
        ]
      },
      {
        id: "go-live-workflow",
        name: "Go-Live Checklist",
        description: "Production readiness checklist for migration completion",
        steps: [
          { id: 1, title: "Complete All Conversions", description: "Ensure all dashboards are converted", action: "check", target: "/dashboard" },
          { id: 2, title: "Validate Data Sources", description: "Confirm all data source mappings", action: "navigate", target: "/data-sources" },
          { id: 3, title: "Run Final Tests", description: "Complete regression testing suite", action: "navigate", target: "/regression-testing" },
          { id: 4, title: "Review Audit Log", description: "Check compliance documentation", action: "navigate", target: "/audit" },
          { id: 5, title: "Generate Reports", description: "Create executive summary", action: "navigate", target: "/reports" },
          { id: 6, title: "Schedule Cutover", description: "Plan production deployment date", action: "schedule", target: "calendar" }
        ]
      },
      {
        id: "troubleshooting-workflow",
        name: "Failed Job Troubleshooting",
        description: "Diagnose and resolve conversion failures",
        steps: [
          { id: 1, title: "Identify Error", description: "Find the error message in job details", action: "navigate", target: "/queue" },
          { id: 2, title: "Check File Format", description: "Verify file is valid Qlik format", action: "check", target: "file-validation" },
          { id: 3, title: "Review Dependencies", description: "Check for missing data connections", action: "navigate", target: "/dependencies" },
          { id: 4, title: "Validate Expressions", description: "Review complex expressions for issues", action: "navigate", target: "/expressions" },
          { id: 5, title: "Retry Conversion", description: "Attempt conversion again with fixes", action: "click", target: "retry-button" }
        ]
      }
    ];
    res.json(templates);
  }));

  app.get("/api/best-practices", asyncHandler(async (req: Request, res: Response) => {
    const context = req.query.context as string | undefined;
    const jobs = await storage.getConversionJobs();
    const stats = await storage.getDashboardStats();
    
    const practices: Array<{
      id: string;
      category: string;
      title: string;
      description: string;
      priority: "high" | "medium" | "low";
      applicable: boolean;
      learnMoreUrl?: string;
    }> = [];
    
    if (context === "upload" || !context) {
      practices.push({
        id: "bp-batch-upload",
        category: "Performance",
        title: "Batch Similar Files Together",
        description: "Group QVD files from the same application for better dependency resolution",
        priority: "high",
        applicable: true,
        learnMoreUrl: "/docs/upload-best-practices"
      });
      practices.push({
        id: "bp-file-naming",
        category: "Organization",
        title: "Use Consistent File Naming",
        description: "Include project name and version in filenames for easier tracking",
        priority: "medium",
        applicable: true
      });
    }
    
    if (context === "validation" || !context) {
      practices.push({
        id: "bp-validate-sample",
        category: "Quality",
        title: "Validate Sample Data First",
        description: "Run validation on 10% of dashboards before bulk processing",
        priority: "high",
        applicable: jobs.filter(j => j.status === "completed").length > 10
      });
    }
    
    if (stats.failedJobs > 0) {
      practices.push({
        id: "bp-address-failures",
        category: "Troubleshooting",
        title: "Address Failed Conversions",
        description: `You have ${stats.failedJobs} failed job(s). Review error messages and retry after fixes.`,
        priority: "high",
        applicable: true
      });
    }
    
    if (stats.successRate < 90 && stats.completedJobs > 5) {
      practices.push({
        id: "bp-improve-success",
        category: "Quality",
        title: "Improve Success Rate",
        description: "Your success rate is below 90%. Consider pre-validating files and checking data source mappings.",
        priority: "high",
        applicable: true
      });
    }
    
    practices.push({
      id: "bp-incremental",
      category: "Strategy",
      title: "Use Incremental Migration",
      description: "Migrate in phases - start with low-complexity dashboards to build confidence",
      priority: "medium",
      applicable: true
    });
    
    practices.push({
      id: "bp-audit-trail",
      category: "Compliance",
      title: "Maintain Audit Trail",
      description: "Document all migration decisions for compliance tracking",
      priority: "high",
      applicable: true,
      learnMoreUrl: "/audit"
    });
    
    practices.push({
      id: "bp-testing",
      category: "Quality",
      title: "Implement Regression Testing",
      description: "Set up automated tests to compare Qlik and Power BI outputs",
      priority: "medium",
      applicable: true,
      learnMoreUrl: "/regression-testing"
    });
    
    res.json({
      practices: practices.filter(p => p.applicable),
      context: context || "general",
      generatedAt: new Date().toISOString()
    });
  }));

  app.post("/api/analyze-file", requireAuth, analyzeUpload.single("file"), asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const analysis = analyzeFileComplexity(req.file.originalname, req.file.size);
    
    res.json({
      fileName: req.file.originalname,
      ...analysis,
      analyzedAt: new Date().toISOString(),
    });
  }));

  const generateReportSchema = z.object({
    type: z.enum(["summary", "executive", "detailed"]).default("summary"),
    format: z.enum(["markdown", "html", "json"]).default("markdown"),
  });

  app.post("/api/chat/generate-report", requireAuth, validate(generateReportSchema), asyncHandler(async (req: Request, res: Response) => {
    const { type = "summary", format = "markdown" } = req.body;
    const stats = await storage.getDashboardStats();
    const jobs = await storage.getConversionJobs();
    
    const completedJobs = jobs.filter(j => j.status === "completed");
    const failedJobs = jobs.filter(j => j.status === "failed");
    const pendingJobs = jobs.filter(j => j.status === "pending");
    
    let report = "";
    
    if (type === "summary" || type === "executive") {
      report = `# Migration Executive Summary

## Overview
- **Generated**: ${new Date().toLocaleDateString()}
- **Total Dashboards**: ${jobs.length}
- **Migration Progress**: ${stats.successRate}%

## Key Metrics

| Metric | Value |
|--------|-------|
| Completed Conversions | ${completedJobs.length} |
| Pending Conversions | ${pendingJobs.length} |
| Failed Conversions | ${failedJobs.length} |
| Success Rate | ${stats.successRate}% |
| Estimated Hours Saved | ${Math.round(completedJobs.length * 2.5)} |

## Status Breakdown

### Completed (${completedJobs.length})
${completedJobs.slice(0, 5).map(j => `- ${j.sourceFileName}`).join('\n')}
${completedJobs.length > 5 ? `... and ${completedJobs.length - 5} more` : ''}

### Failed (${failedJobs.length})
${failedJobs.slice(0, 5).map(j => `- ${j.sourceFileName}: ${j.errorMessage || 'Unknown error'}`).join('\n')}

## Recommendations
1. ${failedJobs.length > 0 ? 'Address failed conversions before proceeding' : 'Continue current migration pace'}
2. ${stats.successRate < 95 ? 'Review data source mappings to improve success rate' : 'Maintain quality checks'}
3. Schedule validation reviews for completed dashboards

---
*Report generated by VizShift AI Assistant*
`;
    } else if (type === "detailed") {
      report = `# Detailed Migration Report

## File Inventory

### All Jobs (${jobs.length} total)

| File Name | Status | Priority | File Type | Size |
|-----------|--------|----------|-----------|------|
${jobs.slice(0, 20).map(j => 
  `| ${j.sourceFileName} | ${j.status} | ${j.priority} | ${j.sourceFileType} | ${j.sourceFileSize ? Math.round(j.sourceFileSize / 1024) + ' KB' : 'N/A'} |`
).join('\n')}

## Error Analysis
${failedJobs.length > 0 ? failedJobs.map(j => 
  `### ${j.sourceFileName}
- Error: ${j.errorMessage || 'No error details'}
- Occurred: ${j.completedAt || 'Unknown'}
`).join('\n') : 'No errors to report.'}

---
*Report generated by VizShift AI Assistant*
`;
    }
    
    res.json({
      report,
      type,
      format,
      generatedAt: new Date().toISOString(),
      metadata: {
        totalJobs: jobs.length,
        successRate: stats.successRate,
        completedCount: completedJobs.length
      }
    });
  }));

  const chatShareSchema = z.object({
    conversationId: z.string().min(1),
    expiresInDays: z.number().int().min(1).max(365).default(7),
    allowAnonymous: z.boolean().default(false),
  });

  app.post("/api/chat/share", requireAuth, validate(chatShareSchema), asyncHandler(async (req: Request, res: Response) => {
    const { conversationId, expiresInDays = 7, allowAnonymous = false } = req.body;

    // A share token makes the full conversation readable via the public
    // share endpoints, so only the owner may mint one — or an admin as a
    // support path, in which case the action is audited (Task #246).
    // 404 (never 403) so non-owners can't confirm a conversation id exists.
    const access = await loadConversationForAccess(req, res, String(conversationId), {
      mode: "share",
      surface: "share_create",
    });
    if (!access) return;

    const shareToken = randomUUID();
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);

    const sharedData = {
      conversationId: access.conversation.id,
      shareToken,
      // Actor identity comes from the session — never from the request body.
      sharedBy: access.user.id,
      expiresAt,
      isPublic: allowAnonymous ? 1 : 0,
      accessCount: 0
    };

    // Admin support path: the share insert and its audit row commit
    // ATOMICALLY at the storage layer — a failed chain append rolls the
    // capability back, so no unaudited share token can ever exist.
    const shared = access.adminCrossUser
      ? await storage.createSharedConversation(sharedData, {
          audit: (created) => buildChatModerationAudit(req, access.user, {
            action: "file_downloaded",
            details: {
              op: "chat_admin_share_created",
              surface: "share_create",
              conversationId: access.conversation.id,
              ownerUserId: access.conversation.userId ?? null,
              sharedConversationId: created.id,
              isPublic: allowAnonymous ? 1 : 0,
              expiresAt: expiresAt.toISOString(),
              // The share token itself is a bearer capability — it never
              // lands in the audit chain.
            },
          }),
        })
      : await storage.createSharedConversation(sharedData);

    res.status(201).json({
      shareUrl: `/chat/shared/${shareToken}`,
      ...shared
    });
  }));

  /**
   * Resolve a share token for one of the two public token endpoints and
   * enforce the share's visibility flag (Task #532 decision). Both
   * endpoints sit on PUBLIC_API_ALLOWLIST, so THIS check is the auth
   * boundary:
   *
   *  - unknown token → 404; expired → 410 (unchanged);
   *  - `is_public = 1` ("anyone with the link") → served to anonymous
   *    callers — that is what the sharer opted into at mint time;
   *  - `is_public = 0` (the default) → the caller must hold a signed-in
   *    session (ANY authenticated user given the link, not just the
   *    owner), otherwise 401 `SHARE_SIGNIN_REQUIRED` so the client can
   *    offer a sign-in instead of a dead end. The token is an unguessable
   *    bearer capability (UUIDv4), so telling its HOLDER that sign-in is
   *    required discloses nothing to anyone who was never given the link.
   *    For an anonymous caller the 401 deliberately wins over the 410, so
   *    a non-public link's lifecycle is not disclosed outside a session.
   *
   * Note: under the `AUTH_DISABLED`/`PORTAL_ONLY` demo bypass
   * `getEffectiveUser` yields a synthetic user, so non-public links remain
   * readable on the public demo portal — consistent with that posture for
   * the whole API surface. On-prem installs (no bypass) get the real
   * enforcement. The access counter is bumped only AFTER the access
   * decision passes; refused reads are not "accesses".
   *
   * Sends the error response itself and returns null when refused.
   */
  async function resolveSharedTokenForRead(req: Request, res: Response) {
    const shared = await storage.getSharedConversation(String(req.params.token));
    if (!shared) {
      res.status(404).json({ error: "Shared conversation not found" });
      return null;
    }
    if (!shared.isPublic && !getEffectiveUser(req)) {
      res.status(401).json({
        error: "This share link is not public. Sign in to view the shared conversation.",
        code: "SHARE_SIGNIN_REQUIRED",
      });
      return null;
    }
    if (shared.expiresAt && new Date(shared.expiresAt) < new Date()) {
      res.status(410).json({ error: "This shared link has expired" });
      return null;
    }
    await storage.incrementSharedConversationAccess(shared.id);
    return shared;
  }

  app.get("/api/chat/shared/:token", asyncHandler(async (req: Request, res: Response) => {
    const shared = await resolveSharedTokenForRead(req, res);
    if (!shared) return;

    const conversation = await storage.getChatConversation(shared.conversationId);
    const messages = await storage.getChatMessages(shared.conversationId);
    
    res.json({
      conversation,
      messages,
      sharedAt: shared.createdAt,
      accessCount: shared.accessCount + 1
    });
  }));

  app.get("/api/chat/conversations", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const user = getEffectiveUser(req);
    if (!user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    // Everyone defaults to their OWN conversations — including admins: the
    // floating chat widget polls this endpoint, and an ambient all-users
    // listing would be an invisible (and unaudited) cross-user read. An
    // admin who needs another user's list for moderation must ask for it
    // EXPLICITLY via ?userId=<target>, which is audited below (Task #246).
    // Non-admins are always pinned to their own userId regardless of the
    // param.
    const requestedUserId = req.query.userId as string | undefined;
    const scopeUserId =
      user.role === "admin" && requestedUserId ? requestedUserId : user.id;
    const conversations = await storage.getChatConversations(scopeUserId);
    if (user.role === "admin" && scopeUserId !== user.id) {
      await appendChatModerationAudit(req, user, {
        action: "file_downloaded",
        details: {
          op: "chat_admin_list",
          requestedUserId: scopeUserId,
          count: conversations.length,
        },
      });
    }
    res.json(conversations);
  }));

  app.get("/api/chat/conversations/:id", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const access = await loadConversationForAccess(req, res, String(req.params.id), {
      mode: "read",
      surface: "conversation_get",
    });
    if (!access) return;
    res.json(access.conversation);
  }));

  /**
   * Build the audit-chain payload for an admin cross-user chat moderation
   * event. Per the audit-action conventions (docs/audit-integrity.md) these
   * reuse existing constraint actions with a `details.op` discriminator
   * (`chat_admin_*`) instead of minting new action constants.
   */
  function buildChatModerationAudit(
    req: Request,
    user: { id: string; username?: string | null },
    entry: {
      action: "file_downloaded" | "file_deleted" | "abac_scope_denied";
      details: Record<string, unknown>;
    },
  ): AuditWritePayload {
    return {
      jobId: null,
      action: entry.action,
      details: entry.details,
      ipAddress: safeReqIp(req),
      userAgent: safeReqHeader(req, "user-agent"),
      userId: user.id,
      username: user.username ?? null,
    };
  }

  /**
   * Append a non-mutating moderation event (read / list disclosure, write
   * denial) to the audit chain. The write is awaited and never swallowed:
   * admin cross-user chat access is either visible on the chain or it does
   * not happen (a failed append fails the request via asyncHandler).
   * Mutating moderation (delete, share mint) does NOT use this — those
   * audits commit atomically with the mutation at the storage layer.
   */
  async function appendChatModerationAudit(
    req: Request,
    user: { id: string; username?: string | null },
    entry: {
      action: "file_downloaded" | "file_deleted" | "abac_scope_denied";
      details: Record<string, unknown>;
    },
  ): Promise<void> {
    await appendAuditLog(buildChatModerationAudit(req, user, entry));
  }

  type ChatConversationAccess =
    | { mode: "read"; surface: "conversation_get" | "messages_get" | "shares_list" }
    | { mode: "write"; surface: "message_post" | "feedback_edit" | "conversation_update" }
    | { mode: "delete" }
    | { mode: "share"; surface: "share_create" | "conversation_share_create" };

  /**
   * Access-mode-aware ownership guard for conversation reads/mutations
   * (Task #246).
   *
   * Convention: 404 (never 403) for both missing and not-owned when the
   * caller is NOT an admin, so we never confirm the existence of another
   * user's conversation. Owners get full access, unaudited.
   *
   * Admin access to ANOTHER user's conversation is a deliberate moderation
   * boundary:
   *  - `read`, `delete` and `share` stay available for moderation, but every
   *    such access lands on the audit chain (`details.op: chat_admin_*`) —
   *    reads are audited here before any content is returned; delete/share
   *    audits commit ATOMICALLY with the mutation in one storage-layer
   *    transaction, so the chain can neither miss a moderation action nor
   *    claim one that rolled back.
   *  - `write` (posting messages, editing feedback, updating the
   *    conversation record) is refused with 403 and the refusal itself is
   *    audited (`abac_scope_denied` / op `chat_admin_write_denied`). A 403
   *    (not 404) is safe here: admins can already see the conversation via
   *    the moderation read path, so existence is not being leaked.
   *
   * Sends the error response itself and returns null when access is denied.
   */
  async function loadConversationForAccess(
    req: Request,
    res: Response,
    conversationId: string,
    access: ChatConversationAccess,
  ) {
    const user = getEffectiveUser(req);
    if (!user) {
      res.status(401).json({ error: "Authentication required" });
      return null;
    }
    const conversation = await storage.getChatConversation(conversationId);
    if (!conversation) {
      res.status(404).json({ error: "Conversation not found" });
      return null;
    }
    if (conversation.userId === user.id) {
      return { conversation, user, adminCrossUser: false as const };
    }
    if (user.role !== "admin") {
      res.status(404).json({ error: "Conversation not found" });
      return null;
    }
    // Admin, but not the owner: moderation boundary.
    if (access.mode === "write") {
      await appendChatModerationAudit(req, user, {
        action: "abac_scope_denied",
        details: {
          op: "chat_admin_write_denied",
          surface: access.surface,
          conversationId: conversation.id,
          ownerUserId: conversation.userId ?? null,
        },
      });
      res.status(403).json({
        error:
          "Admins cannot write inside another user's conversation. Read, list and delete remain available for moderation.",
        code: "CHAT_ADMIN_WRITE_BLOCKED",
      });
      return null;
    }
    if (access.mode === "read") {
      await appendChatModerationAudit(req, user, {
        action: "file_downloaded",
        details: {
          op: "chat_admin_read",
          surface: access.surface,
          conversationId: conversation.id,
          ownerUserId: conversation.userId ?? null,
        },
      });
    }
    return { conversation, user, adminCrossUser: true as const };
  }

  type ChatWizardAccess =
    | { mode: "read"; surface: "wizard_get" }
    | { mode: "write"; surface: "wizard_update" };

  /**
   * Access-mode-aware ownership guard for wizard reads/mutations (Task
   * #533) — the wizard mirror of `loadConversationForAccess` (Task #246).
   *
   * Convention: 404 (never 403) for both missing and not-owned when the
   * caller is NOT an admin, so we never confirm the existence of another
   * user's wizard. Owners get full access, unaudited.
   *
   * Admin access to ANOTHER user's wizard follows the conversation
   * moderation boundary:
   *  - `read` stays available but lands on the audit chain
   *    (`details.op: chat_admin_read`, `surface: wizard_get`) before any
   *    content is returned;
   *  - `write` is refused with 403 and the refusal itself is audited
   *    (`abac_scope_denied` / op `chat_admin_write_denied`). A 403 (not
   *    404) is safe here: admins can already see the wizard via the
   *    moderation read path, so existence is not being leaked.
   *
   * Sends the error response itself and returns null when access is denied.
   */
  async function loadWizardForAccess(
    req: Request,
    res: Response,
    wizardId: string,
    access: ChatWizardAccess,
  ) {
    const user = getEffectiveUser(req);
    if (!user) {
      res.status(401).json({ error: "Authentication required" });
      return null;
    }
    const wizard = await storage.getChatWizard(wizardId);
    if (!wizard) {
      res.status(404).json({ error: "Wizard not found" });
      return null;
    }
    if (wizard.userId === user.id) {
      return { wizard, user, adminCrossUser: false as const };
    }
    if (user.role !== "admin") {
      res.status(404).json({ error: "Wizard not found" });
      return null;
    }
    // Admin, but not the owner: moderation boundary.
    if (access.mode === "write") {
      await appendChatModerationAudit(req, user, {
        action: "abac_scope_denied",
        details: {
          op: "chat_admin_write_denied",
          surface: access.surface,
          wizardId: wizard.id,
          ownerUserId: wizard.userId ?? null,
        },
      });
      res.status(403).json({
        error:
          "Admins cannot modify another user's wizard. Read and list remain available for moderation.",
        code: "CHAT_ADMIN_WRITE_BLOCKED",
      });
      return null;
    }
    await appendChatModerationAudit(req, user, {
      action: "file_downloaded",
      details: {
        op: "chat_admin_read",
        surface: access.surface,
        wizardId: wizard.id,
        ownerUserId: wizard.userId ?? null,
      },
    });
    return { wizard, user, adminCrossUser: true as const };
  }

  const feedbackBodySchema = z.object({
    // The chat UI sends 1 (thumbs-up) / -1 (thumbs-down); 0 clears.
    rating: z.number().int().min(-1).max(1),
    note: z.string().max(4000).nullish(),
  });

  app.post("/api/chat/conversations", requireAuth, validate(insertChatConversationSchema), asyncHandler(async (req: Request, res: Response) => {
    const user = getEffectiveUser(req);
    if (!user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    // Conversations are always created under the authenticated user — a
    // client-supplied userId is overridden so nobody can create chats under
    // someone else's account.
    const conversation = await storage.createChatConversation({
      ...req.body,
      userId: user.id,
    });
    res.status(201).json(conversation);
  }));

  app.patch("/api/chat/conversations/:id", requireAuth, validate(insertChatConversationSchema.partial()), asyncHandler(async (req: Request, res: Response) => {
    const access = await loadConversationForAccess(req, res, String(req.params.id), {
      mode: "write",
      surface: "conversation_update",
    });
    if (!access) return;
    // Belt and suspenders: validation now REJECTS a client-supplied userId
    // outright (shared/schema.ts) and the storage layer refuses ownership
    // reassignment — this strip only matters for callers that bypass the
    // real validate middleware.
    const { userId: _ignored, ...updates } = req.body as Record<string, unknown>;
    const conversation = await storage.updateChatConversation(String(req.params.id), updates);
    res.json(conversation);
  }));

  app.delete("/api/chat/conversations/:id", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const access = await loadConversationForAccess(req, res, String(req.params.id), {
      mode: "delete",
    });
    if (!access) return;
    if (access.adminCrossUser) {
      // The delete and its audit row commit or roll back TOGETHER (one
      // storage-layer transaction): a moderation delete can never happen
      // invisibly, and the chain never records one that rolled back.
      await storage.deleteChatConversation(String(req.params.id), {
        audit: buildChatModerationAudit(req, access.user, {
          action: "file_deleted",
          details: {
            op: "chat_admin_delete",
            conversationId: access.conversation.id,
            ownerUserId: access.conversation.userId ?? null,
            messageCount: access.conversation.messageCount ?? 0,
          },
        }),
      });
    } else {
      await storage.deleteChatConversation(String(req.params.id));
    }
    res.status(204).send();
  }));

  app.get("/api/chat/conversations/:conversationId/messages", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const access = await loadConversationForAccess(req, res, String(req.params.conversationId), {
      mode: "read",
      surface: "messages_get",
    });
    if (!access) return;
    const messages = await storage.getChatMessages(String(req.params.conversationId));
    res.json(messages);
  }));

  app.post("/api/chat/conversations/:conversationId/messages", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const access = await loadConversationForAccess(req, res, String(req.params.conversationId), {
      mode: "write",
      surface: "message_post",
    });
    if (!access) return;
    const message = await storage.createChatMessage(
      {
        ...req.body,
        conversationId: String(req.params.conversationId),
      },
      // Storage-level re-check (defense in depth): message writes are
      // owner-only after Task #246, so the acting user IS the expected
      // parent owner. The storage layer verifies this independently of the
      // route guard above.
      { expectOwnerUserId: access.user.id },
    );
    // storage.createChatMessage already bumps message_count /
    // last_message_at / updated_at on the parent conversation in the same
    // operation — no second updateChatConversation round-trip needed here.
    res.status(201).json(message);
  }));

  app.patch("/api/chat/messages/:id/feedback", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const parsed = feedbackBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "rating must be an integer between -1 and 1; note (optional) a string up to 4000 chars",
      });
    }
    const existing = await storage.getChatMessage(String(req.params.id));
    // Same 404-not-403 convention as conversations: never confirm the
    // existence of another user's message.
    if (!existing || !existing.conversationId) {
      return res.status(404).json({ error: "Message not found" });
    }
    const access = await loadConversationForAccess(req, res, existing.conversationId, {
      mode: "write",
      surface: "feedback_edit",
    });
    if (!access) return;
    const message = await storage.updateChatMessageFeedback(
      String(req.params.id),
      parsed.data.rating,
      parsed.data.note ?? undefined,
    );
    res.json(message);
  }));

  app.get("/api/smart-alerts", asyncHandler(async (req: Request, res: Response) => {
    const status = req.query.status as string | undefined;
    const alerts = await storage.getSmartAlerts(status);
    res.json(alerts);
  }));

  app.get("/api/smart-alerts/active-count", asyncHandler(async (req: Request, res: Response) => {
    const alerts = await storage.getSmartAlerts("active");
    res.json({ count: alerts.length });
  }));

  app.post("/api/smart-alerts", requireAuth, validate(insertSmartAlertSchema), asyncHandler(async (req: Request, res: Response) => {
    const alert = await storage.createSmartAlert(req.body);
    res.status(201).json(alert);
  }));

  const acknowledgeAlertSchema = z.object({ acknowledgedBy: z.string().min(1) });

  app.patch("/api/smart-alerts/:id/acknowledge", requireAuth, validate(acknowledgeAlertSchema), asyncHandler(async (req: Request, res: Response) => {
    const alert = await storage.acknowledgeSmartAlert(String(req.params.id), req.body.acknowledgedBy);
    res.json(alert);
  }));

  app.patch("/api/smart-alerts/:id/resolve", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const alert = await storage.resolveSmartAlert(String(req.params.id));
    res.json(alert);
  }));

  app.patch("/api/smart-alerts/:id/dismiss", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const alert = await storage.dismissSmartAlert(String(req.params.id));
    res.json(alert);
  }));

  // Task #532 — `allowComments` was retired as dead weight: no comments
  // feature ever existed, so accepting the flag promised behavior the
  // product does not have. The DB column remains (unread, default 0) to
  // avoid a destructive migration; the API neither accepts nor returns it.
  const conversationShareSchema = z.object({
    expiresAt: z.string().optional(),
    isPublic: z.boolean().default(false),
  });

  app.post("/api/chat/conversations/:id/share", requireAuth, validate(conversationShareSchema), asyncHandler(async (req: Request, res: Response) => {
    // Same ownership gate as /api/chat/share: share tokens expose the
    // conversation publicly, so only the owner may create one — or an admin
    // as a support path, in which case the action is audited (Task #246).
    const access = await loadConversationForAccess(req, res, String(req.params.id), {
      mode: "share",
      surface: "conversation_share_create",
    });
    if (!access) return;

    const shareToken = randomUUID();
    const expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt) : null;
    const sharedData = {
      conversationId: access.conversation.id,
      shareToken,
      // Actor identity comes from the session — a client-supplied userId is
      // no longer accepted here.
      sharedBy: access.user.id,
      expiresAt,
      isPublic: req.body.isPublic ? 1 : 0,
    };

    // Admin support path: share insert + audit row are one transaction —
    // a failed chain append rolls the capability back (Task #246).
    const shared = access.adminCrossUser
      ? await storage.createSharedConversation(sharedData, {
          audit: (created) => buildChatModerationAudit(req, access.user, {
            action: "file_downloaded",
            details: {
              op: "chat_admin_share_created",
              surface: "conversation_share_create",
              conversationId: access.conversation.id,
              ownerUserId: access.conversation.userId ?? null,
              sharedConversationId: created.id,
              isPublic: req.body.isPublic ? 1 : 0,
              expiresAt: expiresAt ? expiresAt.toISOString() : null,
              // The share token itself is a bearer capability — it never
              // lands in the audit chain.
            },
          }),
        })
      : await storage.createSharedConversation(sharedData);

    res.status(201).json({ ...shared, shareUrl: `/shared/chat/${shareToken}` });
  }));

  app.get("/api/shared/chat/:token", asyncHandler(async (req: Request, res: Response) => {
    const shared = await resolveSharedTokenForRead(req, res);
    if (!shared) return;
    const conversation = await storage.getChatConversation(shared.conversationId);
    const messages = await storage.getChatMessages(shared.conversationId);
    res.json({ shared, conversation, messages });
  }));

  // Task #532 — a share link is only governable if it is discoverable: the
  // conversation owner (or an admin, audited as a moderation read below)
  // can list every outstanding share for a conversation — visibility,
  // expiry, access count and the tokens they already control.
  app.get("/api/chat/conversations/:id/shares", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const access = await loadConversationForAccess(req, res, String(req.params.id), {
      mode: "read",
      surface: "shares_list",
    });
    if (!access) return;
    const shares = await storage.getSharedConversationsForConversation(access.conversation.id);
    res.json(shares);
  }));

  // Task #532 — every share link is revocable: by its sharer, by the
  // conversation owner, and by an admin. Sharer/owner revocation is
  // self-service (unaudited, like every other owner action). Admin
  // revocation of someone ELSE's share is moderation: the row delete and
  // its chain row (`file_deleted` / op `chat_admin_share_revoked`) commit
  // or roll back TOGETHER at the storage layer. Anyone else gets the
  // uniform 404 — a share row's existence is never confirmed.
  app.delete("/api/chat/shares/:id", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const user = getEffectiveUser(req);
    if (!user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    const shared = await storage.getSharedConversationById(String(req.params.id));
    if (!shared) {
      return res.status(404).json({ error: "Share link not found" });
    }
    const conversation = await storage.getChatConversation(shared.conversationId);
    const ownerUserId = conversation?.userId ?? null;
    const isSharer = shared.sharedBy !== null && user.id === shared.sharedBy;
    const isOwner = ownerUserId !== null && user.id === ownerUserId;
    if (isSharer || isOwner) {
      await storage.deleteSharedConversation(shared.id);
      return res.status(204).send();
    }
    if (user.role !== "admin") {
      return res.status(404).json({ error: "Share link not found" });
    }
    await storage.deleteSharedConversation(shared.id, {
      audit: buildChatModerationAudit(req, user, {
        action: "file_deleted",
        details: {
          op: "chat_admin_share_revoked",
          sharedConversationId: shared.id,
          conversationId: shared.conversationId,
          ownerUserId,
          sharedBy: shared.sharedBy ?? null,
          isPublic: shared.isPublic,
          // The share token itself is a bearer capability — it never
          // lands in the audit chain.
        },
      }),
    });
    res.status(204).send();
  }));

  app.post("/api/chat/actions/retry-job", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const { jobId } = req.body;
    if (!jobId) {
      return res.status(400).json({ error: "Job ID is required" });
    }
    const retried = await storage.retryFailedConversionJob(String(jobId));
    if (!retried) return res.status(409).json({ error: "Purged or concurrently changed jobs cannot be retried" });
    res.json({ success: true, message: `Job ${jobId} has been queued for retry` });
  }));

  const prioritizeJobSchema = z.object({
    jobId: z.number().int(),
    priority: z.enum(["low", "medium", "high", "critical"]),
  });

  app.post("/api/chat/actions/prioritize-job", requireAuth, validate(prioritizeJobSchema), asyncHandler(async (req: Request, res: Response) => {
    const { jobId, priority } = req.body;
    await storage.updateConversionJob(jobId, { priority });
    res.json({ success: true, message: `Job ${jobId} priority set to ${priority}` });
  }));

  app.post("/api/chat/actions/retry-all-failed", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const jobs = await storage.getConversionJobs();
    const failedJobs = jobs.filter(j => j.status === "failed");
    let retriedCount = 0;
    for (const job of failedJobs) {
      if (await storage.retryFailedConversionJob(job.id)) retriedCount++;
    }
    res.json({ success: true, message: `${retriedCount} failed jobs have been queued for retry` });
  }));

  app.get("/api/chat/insights/predictions", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const stats = await storage.getDashboardStats();
    const jobs = await storage.getConversionJobs();
    
    const completedJobs = jobs.filter(j => j.status === "completed" && j.completedAt && j.createdAt);
    let avgCompletionHours = 2;
    if (completedJobs.length > 0) {
      const totalHours = completedJobs.reduce((sum, job) => {
        const created = new Date(job.createdAt).getTime();
        const completed = new Date(job.completedAt!).getTime();
        return sum + (completed - created) / (1000 * 60 * 60);
      }, 0);
      avgCompletionHours = totalHours / completedJobs.length;
    }
    
    const pendingCount = stats.pendingJobs + jobs.filter(j => ["parsing", "converting", "generating"].includes(j.status)).length;
    const estimatedHoursRemaining = pendingCount * avgCompletionHours;
    const estimatedCompletionDate = new Date(Date.now() + estimatedHoursRemaining * 60 * 60 * 1000);
    
    const confidenceLevel = completedJobs.length > 10 ? "high" : completedJobs.length > 3 ? "medium" : "low";
    
    res.json({
      estimatedCompletionDate: estimatedCompletionDate.toISOString(),
      estimatedHoursRemaining: Math.round(estimatedHoursRemaining * 10) / 10,
      avgCompletionTimeHours: Math.round(avgCompletionHours * 10) / 10,
      pendingJobCount: pendingCount,
      confidenceLevel,
      successRate: stats.successRate,
      riskFactors: stats.failedJobs > stats.completedJobs * 0.1 ? ["High failure rate detected"] : [],
    });
  }));

  app.post("/api/chat/insights/scan-alerts", requireAuth, asyncHandler(async (req: Request, res: Response) => {
    const jobs = await storage.getConversionJobs();
    const newAlerts: unknown[] = [];
    
    const now = new Date();
    const stalledJobs = jobs.filter(j => {
      if (j.status !== "pending") return false;
      const created = new Date(j.createdAt);
      const hoursSinceCreated = (now.getTime() - created.getTime()) / (1000 * 60 * 60);
      return hoursSinceCreated > 24;
    });
    
    for (const job of stalledJobs) {
      const existing = await storage.getSmartAlertByJobId(job.id, "stalled_job");
      if (!existing) {
        const alert = await storage.createSmartAlert({
          alertType: "stalled_job",
          severity: "warning",
          status: "active",
          title: `Stalled Job: ${job.name}`,
          message: `Job "${job.name}" has been pending for over 24 hours`,
          actionUrl: `/queue`,
          actionLabel: "View Queue",
          jobId: job.id,
        });
        newAlerts.push(alert);
      }
    }
    
    const recentFailures = jobs.filter(j => {
      if (j.status !== "failed") return false;
      const updated = new Date(j.updatedAt);
      const hoursSinceUpdate = (now.getTime() - updated.getTime()) / (1000 * 60 * 60);
      return hoursSinceUpdate < 24;
    });
    
    for (const job of recentFailures) {
      const existing = await storage.getSmartAlertByJobId(job.id, "failed_job");
      if (!existing) {
        const alert = await storage.createSmartAlert({
          alertType: "failed_job",
          severity: "critical",
          status: "active",
          title: `Job Failed: ${job.name}`,
          message: `Job "${job.name}" failed: ${job.errorMessage || "Unknown error"}`,
          actionUrl: `/queue`,
          actionLabel: "View Details",
          jobId: job.id,
        });
        newAlerts.push(alert);
      }
    }
    
    res.json({ scanned: jobs.length, newAlerts: newAlerts.length, alerts: newAlerts });
  }));
}
