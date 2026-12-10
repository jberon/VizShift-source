/**
 * Task #498 — "Where your data lives" endpoints.
 *
 *   GET /api/jobs/:id/data-location   → per-app posture (session + item ABAC,
 *                                       same as reading the job)
 *   GET /api/data-location/estate     → estate roll-up (session; scope pushed
 *                                       into the jobs query like triage-summary,
 *                                       so a scoped user never rolls up jobs
 *                                       they couldn't individually read)
 *
 * The `/api/data-location/*` prefix deliberately dodges the `/api/jobs/:id`
 * dynamic-segment trap. Classification is pure and shared
 * (`@shared/dataLocationPosture`); this file only assembles the LIVE facts a
 * pure module can't reach: the current QVD Source Registry (through the one
 * shared composite matcher — never a local re-implementation) and Fabric
 * movement state.
 *
 * Honesty boundaries enforced here:
 *  - A movement verification verdict counts ONLY when its jobInstanceId is
 *    the item's lastRun (a verdict for an earlier run proves nothing about
 *    the current copy).
 *  - `reasonDetail` (raw driver/API text) is never read, so it can never
 *    leak into responses.
 *  - Rows whose original QVD path wasn't recorded in linkable form get
 *    status "unlinkable" — disclosed, not guessed.
 */
import type { Express, Request, Response } from "express";
import { storage } from "../storage";
import { asyncHandler } from "../middleware/errorHandler";
import { requireAuth } from "../middleware/auth";
import { requireScope, scopeFromRequest } from "../middleware/scope";
import {
  buildQvdLookupFromEntries,
  qvdLookupCtxForJob,
} from "../services/qvdRegistryLookup";
import { getMovementState } from "../services/fabricMovementStore";
import type { MovementState } from "../services/fabricMovementStore";
import { kindDeploymentInfo } from "@shared/deploymentManifest";
import {
  classifyDataLocation,
  summarizeDataLocationEstate,
  type DataLocationAppRollup,
  type LiveQvdBindingFacts,
  type RawDataSource,
} from "@shared/dataLocationPosture";
import type { ConversionReport } from "@shared/schema";

type JobLike = {
  id: string;
  name: string;
  status: string;
  sourceFileName?: string | null;
  conversionReport: ConversionReport | null;
};

/**
 * The original QVD path for a dataSources row, when it survived in linkable
 * form. Registry bindings to FILE upstreams (parquet/csv) overwrite
 * `filePath` with the upstream's path, so for those rows we fall back to
 * `name` (stamped from the original basename before the override). A row
 * where neither looks like a QVD path is honestly unlinkable.
 */
function qvdLinkPath(raw: RawDataSource): string | null {
  if (raw.filePath && /\.qvd$/i.test(raw.filePath)) return raw.filePath;
  if (raw.name && /\.qvd$/i.test(raw.name)) return raw.name;
  return null;
}

/** Build-time vs live binding drift (kind/server/database/dsn only —
 * `filePath` is skipped because file-upstream bindings rewrite it, which
 * would read as false drift). Missing a subtler drift only costs a
 * disclosure note, never a bucket change. */
function bindingChanged(
  raw: RawDataSource,
  hit: { upstreamKind: string; upstreamConfig: { server?: string; database?: string; dsn?: string } },
): boolean {
  if (raw.upstreamKind !== hit.upstreamKind) return true;
  const cfg = hit.upstreamConfig ?? {};
  const norm = (v: string | undefined) => (v && v.trim() ? v.trim() : undefined);
  return (
    norm(raw.server) !== norm(cfg.server) ||
    norm(raw.database) !== norm(cfg.database) ||
    norm(raw.dsn) !== norm(cfg.dsn)
  );
}

/** Live facts per dataSources row (index-aligned; null for non-QVD rows). */
function liveFactsForJob(
  job: JobLike,
  lookupFor: (job: JobLike) => ReturnType<typeof buildQvdLookupFromEntries>,
  movement: MovementState,
): Array<LiveQvdBindingFacts | null> {
  const rows: RawDataSource[] = job.conversionReport?.mFidelity?.dataSources ?? [];
  if (rows.length === 0) return [];
  const lookup = lookupFor(job);
  return rows.map((raw) => {
    if (raw.kind !== "qvd") return null;
    const boundAtBuild = raw.registryBound === true;
    const path = qvdLinkPath(raw);
    if (!path) return { status: "unlinkable", boundAtBuild };
    const result = lookup(path);
    if (!result) return { status: "none", boundAtBuild };
    if ("ambiguous" in result) return { status: "ambiguous", boundAtBuild };

    // Unknown live kind classifies fail-closed: NOT cloud.
    const liveIsCloud =
      kindDeploymentInfo(result.upstreamKind)?.gateway === "not_required";
    const entryId = result.entryId;
    const facts: LiveQvdBindingFacts = {
      status: "matched",
      ...(entryId ? { entryId } : {}),
      liveUpstreamKind: result.upstreamKind,
      liveIsCloud,
      boundAtBuild,
      changedSinceBuild: boundAtBuild ? bindingChanged(raw, result) : false,
    };

    const st = entryId ? movement[entryId] : undefined;
    if (st) {
      // Run-keyed verification rule (Task #491): a verdict whose
      // jobInstanceId differs from lastRun's belongs to an EARLIER run —
      // it must never be presented as this item's current state.
      // Fail-closed: movement state is parsed from persisted JSON, so two
      // ABSENT ids must not compare equal — both sides must be non-empty.
      const v = st.verification;
      const runId = st.lastRun?.jobInstanceId;
      const runKeyed =
        typeof v?.jobInstanceId === "string" &&
        v.jobInstanceId.length > 0 &&
        typeof runId === "string" &&
        runId.length > 0 &&
        v.jobInstanceId === runId;
      if (v && v.verdict === "verified" && st.lastRun && runKeyed) {
        facts.movedVerifiedAt = v.checkedAt;
        if (v.destinationTable) facts.movedDestinationTable = v.destinationTable;
      } else if (st.lastRun) {
        facts.lastRunStatus = st.lastRun.status;
      }
    }
    return facts;
  });
}

/** True when any dataSources row is QVD-backed (live facts worth fetching). */
function hasQvdRows(job: JobLike): boolean {
  const rows = job.conversionReport?.mFidelity?.dataSources ?? [];
  return rows.some((r) => r.kind === "qvd");
}

export function registerDataLocationRoutes(app: Express): void {
  app.get(
    "/api/jobs/:id/data-location",
    requireAuth,
    requireScope({ action: "abac_scope_denied" }),
    asyncHandler(async (req: Request, res: Response) => {
      const job = (await storage.getConversionJob(String(req.params.id))) as
        | JobLike
        | undefined;
      if (!job) return res.status(404).json({ error: "Job not found" });

      let live: Array<LiveQvdBindingFacts | null> = [];
      if (hasQvdRows(job)) {
        const [entries, movement] = await Promise.all([
          storage.listQvdRegistry(),
          getMovementState(),
        ]);
        live = liveFactsForJob(
          job,
          (j) => buildQvdLookupFromEntries(entries, qvdLookupCtxForJob(j)),
          movement,
        );
      }
      const view = classifyDataLocation(job.conversionReport, live);
      res.json({
        jobId: job.id,
        generatedAt: new Date().toISOString(),
        ...view,
      });
    }),
  );

  app.get(
    "/api/data-location/estate",
    requireAuth,
    asyncHandler(async (req: Request, res: Response) => {
      const scope = scopeFromRequest(req);
      const jobs = (await storage.getConversionJobs({ scope })) as JobLike[];
      const completed = jobs.filter(
        (j) => j.status === "completed" && j.conversionReport,
      );

      // One consistent registry/movement snapshot for the whole roll-up.
      const needsLive = completed.some(hasQvdRows);
      const [entries, movement] = needsLive
        ? await Promise.all([storage.listQvdRegistry(), getMovementState()])
        : [[], {} as MovementState];

      const rows: DataLocationAppRollup[] = completed.map((job) => {
        const live = hasQvdRows(job)
          ? liveFactsForJob(
              job,
              (j) => buildQvdLookupFromEntries(entries, qvdLookupCtxForJob(j)),
              movement,
            )
          : [];
        const view = classifyDataLocation(job.conversionReport, live);
        return {
          jobId: job.id,
          jobName: job.name,
          posture: view.summary.appPosture,
          postureLabel: view.summary.appPostureLabel,
          totalSources: view.summary.totalSources,
          counts: view.summary.counts,
        };
      });

      res.json(summarizeDataLocationEstate(rows, new Date().toISOString()));
    }),
  );
}
