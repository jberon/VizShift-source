/**
 * Routes — AI-suggested DAX for flagged expressions (Task #55).
 *
 *   GET    /api/jobs/:jobId/ai-suggestions
 *   POST   /api/jobs/:jobId/ai-suggestions/generate   (analyst trigger)
 *   POST   /api/ai-suggestions/:id/accept
 *   POST   /api/ai-suggestions/:id/reject
 *
 * Auth: requireAuth + requireMinRole("analyst").
 * Audit: every accept/reject writes a tamper-evident log row.
 * 503 with code AI_NOT_CONFIGURED when no OpenAI key — mirrors
 * `aiChat.ts` so the client can surface a consistent banner.
 */
import type { Express, Request, Response } from "express";
import { requireAuth, requireMinRole } from "../middleware/auth";
import { asyncHandler } from "../middleware/errorHandler";
import { storage } from "../storage";
import { appendAuditLog } from "../audit/chain";
import { safeReqIp, safeReqHeader } from "../lib/reqContext";
import { generateSuggestionsForJob } from "../services/aiExpressionFixer";
import { isAiConfigured } from "../services/openaiClient";
import { extractReasonKeys } from "../expressionTranslator";
import type { AiDaxSuggestion, ConversionReport } from "@shared/schema";

function reject(res: Response, status: number, message: string, code?: string) {
  return res.status(status).json({ error: message, ...(code ? { code } : {}) });
}

/**
 * Patch the conversion artifact when an analyst accepts an AI suggestion:
 *   1. Update the matching expression row's `daxExpression` /
 *      `translationStatus` so re-runs and downstream PBIX generation see
 *      the analyst-approved DAX in place of the original flagged stub.
 *   2. Restamp `conversionReport.expressionFidelity` so the Expressions
 *      tab tile (`N flagged`) decrements and the per-reason breakdown
 *      drops one count for each reason key the original expression's
 *      `notes` carried. `flaggedReasons` keys with zero counts are
 *      removed so the UI doesn't render dead rows.
 *
 * Best-effort: any storage failure is logged but does not unwind the
 * status flip — the audit row is the source of truth for the decision,
 * and a periodic re-stamp can heal a dropped patch.
 */
async function applyAcceptedSuggestion(
  suggestion: AiDaxSuggestion,
): Promise<{ expressionPatched: boolean; fidelityRestamped: boolean }> {
  let expressionPatched = false;
  let fidelityRestamped = false;
  let originalReasonKeys: string[] = [];

  try {
    const expressions = await storage.getExpressionsByJob(suggestion.jobId);
    const match = expressions.find((e) => e.name === suggestion.expressionName);
    if (match) {
      originalReasonKeys = extractReasonKeys(
        match.notes ? [match.notes] : [],
      );
      await storage.updateExpression(match.id, {
        daxExpression: suggestion.proposedDax,
        translationStatus: "translated",
        notes: `${match.notes ?? ""}\n[ai_accepted:${suggestion.id}]`.trim(),
      });
      expressionPatched = true;
    }
  } catch {
    // Continue to fidelity restamp — the audit log still records the
    // decision, and the worker's next conversion run will re-derive
    // expression rows from source.
  }

  try {
    const job = await storage.getConversionJob(suggestion.jobId);
    const report = job?.conversionReport as ConversionReport | null | undefined;
    if (report) {
      const patched: ConversionReport = { ...report };

      // (a) Restamp expressionFidelity tally so the Expressions tab
      //     decrements `flagged` and trims any reason keys that hit 0.
      if (report.expressionFidelity) {
        const f = report.expressionFidelity;
        const nextReasons: Record<string, number> = { ...f.flaggedReasons };
        for (const key of originalReasonKeys) {
          if (nextReasons[key] && nextReasons[key] > 0) {
            nextReasons[key] -= 1;
            if (nextReasons[key] === 0) delete nextReasons[key];
          }
        }
        patched.expressionFidelity = {
          ...f,
          autoTranslated: f.autoTranslated + 1,
          flagged: Math.max(0, f.flagged - 1),
          flaggedReasons: nextReasons,
        };
      }

      // (b) Patch the matching `expressionConversions[]` entry that
      //     powers the Expressions tab table — replace the placeholder
      //     `converted` DAX with the analyst-approved one and flip
      //     status from `manual_review`/`warning` → `success`. Without
      //     this the analyst would still see "manual review" in the
      //     dialog after accepting.
      if (Array.isArray(report.expressionConversions)) {
        let mutated = false;
        const nextConversions = report.expressionConversions.map((c) => {
          if (c.original === suggestion.qlikExpression) {
            mutated = true;
            const { notes: _drop, ...rest } = c;
            return {
              ...rest,
              converted: suggestion.proposedDax,
              status: "success" as const,
              notes: `AI suggestion accepted (${suggestion.id})`,
            };
          }
          return c;
        });
        if (mutated) patched.expressionConversions = nextConversions;
      }

      await storage.updateConversionJob(suggestion.jobId, {
        conversionReport: patched,
      });
      fidelityRestamped = true;
    }
  } catch {
    // Same best-effort contract as above.
  }

  return { expressionPatched, fidelityRestamped };
}

export function registerAiSuggestionRoutes(app: Express): void {
  app.get(
    "/api/jobs/:jobId/ai-suggestions",
    requireAuth,
    requireMinRole("analyst"),
    asyncHandler(async (req: Request, res: Response) => {
      const jobId = String(req.params.jobId);
      const job = await storage.getConversionJob(jobId);
      if (!job) return reject(res, 404, "job not found");
      const suggestions = await storage.listAiDaxSuggestionsForJob(jobId);
      res.json({ suggestions, aiConfigured: isAiConfigured() });
    }),
  );

  app.post(
    "/api/jobs/:jobId/ai-suggestions/generate",
    requireAuth,
    requireMinRole("analyst"),
    asyncHandler(async (req: Request, res: Response) => {
      if (!isAiConfigured()) {
        return reject(
          res,
          503,
          "AI Assistant is not configured. Set OPENAI_API_KEY on the server to enable it.",
          "AI_NOT_CONFIGURED",
        );
      }
      const jobId = String(req.params.jobId);
      const job = await storage.getConversionJob(jobId);
      if (!job) return reject(res, 404, "job not found");
      try {
        const result = await generateSuggestionsForJob(jobId);
        if (result.proposed.length > 0) {
          await appendAuditLog({
            jobId,
            userId: req.user?.id ?? null,
            username: req.user?.username ?? null,
            action: "ai_suggestion_proposed",
            details: {
              proposed: result.proposed.length,
              flaggedConsidered: result.flaggedConsidered,
              skippedExisting: result.skippedExisting,
              rejectedByValidation: result.rejectedByValidation,
              truncated: result.truncated,
              trigger: "manual",
            },
            ipAddress: safeReqIp(req),
            userAgent: safeReqHeader(req, "user-agent"),
          });
        }
        res.status(200).json({
          proposed: result.proposed.length,
          flaggedConsidered: result.flaggedConsidered,
          skippedExisting: result.skippedExisting,
          rejectedByValidation: result.rejectedByValidation,
          truncated: result.truncated,
          reason: result.reason,
        });
      } catch (err) {
        return reject(
          res,
          502,
          `AI fixer failed: ${(err as Error).message}`,
          "AI_FIXER_FAILED",
        );
      }
    }),
  );

  app.post(
    "/api/ai-suggestions/:id/accept",
    requireAuth,
    requireMinRole("analyst"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const existing = await storage.getAiDaxSuggestion(id);
      if (!existing) return reject(res, 404, "suggestion not found");
      if (existing.status !== "proposed") {
        return reject(
          res,
          409,
          `suggestion already ${existing.status}`,
          "ALREADY_DECIDED",
        );
      }
      const decided = await storage.decideAiDaxSuggestion({
        id,
        status: "accepted",
        decidedBy: req.user?.username ?? null,
      });
      if (!decided) {
        // Lost the CAS race against another analyst.
        return reject(res, 409, "suggestion already decided", "ALREADY_DECIDED");
      }
      const applied = await applyAcceptedSuggestion(decided);
      if (!applied.expressionPatched || !applied.fidelityRestamped) {
        // Round-2 review: surface partial-apply failures so an
        // operator can manually re-stamp via re-run instead of the
        // failure being silently swallowed.
        // eslint-disable-next-line no-console
        console.warn(
          `[ai-suggestions] partial apply on accept id=${decided.id} ` +
            `job=${decided.jobId} expressionPatched=${applied.expressionPatched} ` +
            `fidelityRestamped=${applied.fidelityRestamped}`,
        );
      }
      await appendAuditLog({
        jobId: decided.jobId,
        userId: req.user?.id ?? null,
        username: req.user?.username ?? null,
        action: "ai_suggestion_accepted",
        details: {
          id: decided.id,
          expression: decided.expressionName,
          confidence: decided.confidence,
          expressionPatched: applied.expressionPatched,
          fidelityRestamped: applied.fidelityRestamped,
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ suggestion: decided, applied });
    }),
  );

  app.post(
    "/api/ai-suggestions/:id/reject",
    requireAuth,
    requireMinRole("analyst"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const existing = await storage.getAiDaxSuggestion(id);
      if (!existing) return reject(res, 404, "suggestion not found");
      if (existing.status !== "proposed") {
        return reject(
          res,
          409,
          `suggestion already ${existing.status}`,
          "ALREADY_DECIDED",
        );
      }
      const decided = await storage.decideAiDaxSuggestion({
        id,
        status: "rejected",
        decidedBy: req.user?.username ?? null,
      });
      if (!decided) {
        return reject(res, 409, "suggestion already decided", "ALREADY_DECIDED");
      }
      await appendAuditLog({
        jobId: decided.jobId,
        userId: req.user?.id ?? null,
        username: req.user?.username ?? null,
        action: "ai_suggestion_rejected",
        details: {
          id: decided.id,
          expression: decided.expressionName,
        },
        ipAddress: safeReqIp(req),
        userAgent: safeReqHeader(req, "user-agent"),
      });
      res.json({ suggestion: decided });
    }),
  );
}
