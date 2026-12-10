/**
 * Task #499 — Pilot coverage endpoints.
 *
 *   GET  /api/pilot-coverage         → scenario × triage matrix + deterministic
 *                                      recommended pilot set + honest gaps
 *   POST /api/pilot-coverage/export  → pilot plan document (CSV or Markdown)
 *                                      for the operator's (possibly swapped)
 *                                      candidate selection
 *
 * Auth: both routes require a session; the jobs query pushes the ABAC scope
 * predicate down (same pattern as `/api/jobs/triage-summary`), so a scoped
 * user can never see or export apps they couldn't individually read.
 *
 * The `/api/pilot-coverage` prefix deliberately dodges the `/api/jobs/:id`
 * dynamic-segment trap.
 *
 * Honesty: every classification comes from persisted conversion reports via
 * the shared classifier; the export re-derives every row server-side from
 * those facts (client-sent labels are never trusted), re-computes gaps from
 * the whole estate, and refuses unknown / not-completed / no-external-source
 * job ids outright rather than silently skipping them.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth } from "../middleware/auth";
import { scopeFromRequest } from "../middleware/scope";
import { getClientInfo } from "./clientInfo";
import { triageJob } from "../services/conversionTriage";
import type { ConversionJob } from "@shared/schema";
import {
  classifyJobScenarios,
  buildPilotCoverageMatrix,
  recommendPilotSet,
  buildSelectionGaps,
  describePilotCandidate,
  pilotPlanToCsv,
  pilotPlanToMarkdown,
  PILOT_SUGGESTION_DISCLAIMER,
  PILOT_SCENARIO_VALUES,
  type PilotJobInput,
  type PilotMatrixInput,
  type PilotPlanHeadingKind,
  type PilotScenario,
} from "@shared/pilotCoverage";

interface ClassifiedJob {
  job: ConversionJob;
  input: PilotJobInput;
  matrixInput: PilotMatrixInput;
}

/** Classify + triage every scope-visible job once, from persisted facts. */
function classifyAll(jobs: ConversionJob[]): ClassifiedJob[] {
  return jobs.map((job) => {
    const summary = classifyJobScenarios(job.conversionReport);
    const triage = triageJob(job);
    const s = triage.signals;
    const signalsTotal =
      s.expressionsFlagged +
      s.visualsPlaceholder +
      s.visualsFallbackMeasures +
      s.dataSourcesManual +
      s.errors;
    return {
      job,
      matrixInput: { summary, verdict: triage.verdict },
      input: {
        jobId: job.id,
        jobName: job.name,
        completed: job.status === "completed",
        verdict: triage.verdict,
        triageReasons: triage.reasons,
        signalsTotal,
        scenarios: summary.scenarios,
      },
    };
  });
}

const exportBodySchema = z.object({
  jobIds: z.array(z.string().min(1)).min(1).max(200),
  format: z.enum(["csv", "markdown"]),
});

export function registerPilotCoverageRoutes(app: Express): void {
  app.get(
    "/api/pilot-coverage",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const scope = scopeFromRequest(req);
      const jobs = await storage.getConversionJobs({ scope });
      const classified = classifyAll(jobs);
      const matrix = buildPilotCoverageMatrix(classified.map((c) => c.matrixInput));
      const recommendation = recommendPilotSet(
        classified.filter((c) => c.input.scenarios.length > 0).map((c) => c.input),
      );
      res.json({
        generatedAt: new Date().toISOString(),
        disclaimer: PILOT_SUGGESTION_DISCLAIMER,
        matrix,
        recommendation,
      });
    }),
  );

  app.post(
    "/api/pilot-coverage/export",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const parsed = exportBodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          message: "jobIds (1-200 strings) and format ('csv' | 'markdown') are required",
        });
      }
      const { jobIds, format } = parsed.data;

      const scope = scopeFromRequest(req);
      const jobs = await storage.getConversionJobs({ scope });
      const classified = classifyAll(jobs);
      const byId: Record<string, ClassifiedJob> = {};
      classified.forEach((c) => {
        byId[c.job.id] = c;
      });

      // Fail closed: an unknown/out-of-scope id, a job that hasn't completed
      // conversion, or one with no external sources would make the plan claim
      // something the facts don't support — refuse instead of skipping.
      const orderedIds: string[] = [];
      const seen: Record<string, true> = {};
      jobIds.forEach((id) => {
        if (!seen[id]) {
          seen[id] = true;
          orderedIds.push(id);
        }
      });
      const invalidIds = orderedIds.filter((id) => {
        const c = byId[id];
        return !c || !c.input.completed || c.input.scenarios.length === 0;
      });
      if (invalidIds.length > 0) {
        return res.status(400).json({
          message:
            "Some requested apps can't go in a pilot plan (unknown, not completed, or no external data sources)",
          invalidIds,
        });
      }

      const set = orderedIds.map((id) => describePilotCandidate(byId[id].input));
      const allInputs = classified
        .filter((c) => c.input.scenarios.length > 0)
        .map((c) => c.input);

      // Gaps are re-derived server-side for THIS selection against the whole
      // visible estate: a hand-tuned selection that skips a coverable
      // scenario gets an explicit `not_selected` gap in the document, and
      // estate-level gaps can never be hidden by the client.
      const selectedScenarios: PilotScenario[] = PILOT_SCENARIO_VALUES.filter((s) =>
        set.some((c) => c.scenarios.indexOf(s) !== -1),
      );
      const gaps = buildSelectionGaps(selectedScenarios, allInputs);

      // The document only claims to be "Recommended" when the selection IS
      // the current deterministic recommendation; anything else is "Selected".
      const recommendedIds = recommendPilotSet(allInputs)
        .set.map((c) => c.jobId)
        .slice()
        .sort();
      const chosenSorted = orderedIds.slice().sort();
      const headingKind: PilotPlanHeadingKind =
        recommendedIds.length === chosenSorted.length &&
        recommendedIds.every((id, i) => id === chosenSorted[i])
          ? "recommended"
          : "selected";

      const generatedAt = new Date().toISOString();
      const isCsv = format === "csv";
      const content = isCsv
        ? pilotPlanToCsv(set, gaps, generatedAt)
        : pilotPlanToMarkdown(set, gaps, generatedAt, headingKind);

      const clientInfo = getClientInfo(req);
      await storage.createAuditLog({
        jobId: null,
        action: "file_downloaded",
        details: {
          op: isCsv ? "pilot_plan_csv" : "pilot_plan_md",
          jobCount: set.length,
          gapCount: gaps.length,
        },
        ...clientInfo,
      });

      res.setHeader("Content-Type", isCsv ? "text/csv; charset=utf-8" : "text/markdown; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${isCsv ? "pilot-plan.csv" : "pilot-plan.md"}"`,
      );
      res.send(content);
    }),
  );
}
