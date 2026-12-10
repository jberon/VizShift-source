import type { Express, Request, Response } from "express";
import { z } from "zod";
import { requireAuth, requireMinRole } from "../../middleware/auth";
import { asyncHandler } from "../../middleware/errorHandler";
import { safeReqHeader, safeReqIp } from "../../lib/reqContext";
import { storage } from "../../storage";
import { runRegistryDriftCheck } from "../../services/qvdRegistryDriftDetector";
import {
  auditedRegistryTransaction,
  currentActor,
  registryRequestMetadata,
  reject,
} from "./shared";

export function registerValidationRoutes(app: Express): void {
  // ─── Drift detector (Task #32) ─────────────────────────────────────
  // Probe each registry entry's upstream and report status per row so
  // admins can catch upstream drift (table renamed, share moved,
  // firewall changed) before the broken PBIX reaches an analyst.
  // Probes are credential-free (TCP for DB kinds, fs.access for file
  // kinds) — see qvdRegistryProbe.ts for the rationale.
  app.post(
    "/api/admin/qvd-registry/validate",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      // Task #37: route the manual button through the same shared
      // function the nightly scheduler calls so results persist on the
      // registry rows and any newly-broken rows emit the
      // `qvd_registry_drift_detected` audit. Bit-identical probe code
      // between the manual + scheduled paths means a passing manual
      // run can't lull admins into trusting a divergent scheduled one.
      // The drift detector internally threads the credentialed +
      // verifying probe (`getProbeCredentialFor` + `defaultDbProbe`)
      // so admin-stored logins are honored on both paths.
      const summary = await runRegistryDriftCheck({
        trigger: "manual",
        actor: {
          userId: currentActor(req).id,
          username: currentActor(req).username,
          ipAddress: safeReqIp(req),
          userAgent: safeReqHeader(req, "user-agent"),
        },
      });
      res.json({
        checkedAt: summary.checkedAt,
        summary: summary.summary,
        // Task #413: split verification counts (signedIn is never summed
        // with reachableOnly) + per-result five-word `display` objects
        // ride along inside `results`.
        verificationSummary: summary.verificationSummary,
        results: summary.results,
        newlyBroken: summary.newlyBroken,
      });
    }),
  );

  // ─── Task #64: registry-driven re-queue ──────────────────────────────
  // Per-admin/hour cap on auto re-queues. Set generously — the goal
  // is to surface a runaway click-storm, not to block an admin who
  // genuinely just bulk-imported 200 patterns and wants every
  // covered job re-run. Override via env for sites with very large
  // estates.
  const REQUEUE_PER_ADMIN_PER_HOUR = (() => {
    const raw = Number.parseInt(
      process.env.REGISTRY_REQUEUE_PER_ADMIN_PER_HOUR ?? "500",
      10,
    );
    return Number.isFinite(raw) && raw > 0 ? raw : 500;
  })();

  // Preview: how many past conversions would be re-queued if the
  // admin accepted? Read-only, returns up to `previewLimit` rows so
  // the dialog can render a "first 50 of N" sample without bloating
  // the response. Open to admins (the underlying job names + status
  // aren't viewer-safe).
  app.get(
    "/api/admin/qvd-registry/:id/affected-jobs",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const entry = await storage.getQvdRegistryEntry(id);
      if (!entry) return reject(res, 404, "registry entry not found");
      const previewLimitRaw = Number.parseInt(
        String(req.query.previewLimit ?? "50"),
        10,
      );
      const previewLimit =
        Number.isFinite(previewLimitRaw) && previewLimitRaw > 0
          ? Math.min(previewLimitRaw, 200)
          : 50;
      const affected = await storage.findJobsAffectedByRegistryEntry(entry);
      const username = currentActor(req).username;
      const recentRequeues = await storage.countRecentConversionRequeues({
        username,
      });
      const capRemaining = Math.max(
        0,
        REQUEUE_PER_ADMIN_PER_HOUR - recentRequeues,
      );
      // Task #449 — the affected list is built from statically extracted
      // references, so an app whose QVD inventory is unconfirmed (variables/
      // loops the scan cannot evaluate, no reviewer confirmation) may
      // reference this file UNSEEN. Flag unconfirmed apps inside the list
      // and count the ones outside it, so "N affected" is never silently
      // read as "N is the whole story".
      const unconfirmed = await storage.listJobsWithUnconfirmedQvdInventory();
      const unconfirmedIds = new Set(unconfirmed.map((u) => u.id));
      const affectedIds = new Set(affected.map((a) => a.jobId));
      const outside = unconfirmed.filter((u) => !affectedIds.has(u.id));
      res.json({
        registryId: entry.id,
        registryPattern: entry.filenamePattern,
        count: affected.length,
        preview: affected.slice(0, previewLimit).map((a) => ({
          ...a,
          inventoryUnconfirmed: unconfirmedIds.has(a.jobId) || undefined,
        })),
        cap: REQUEUE_PER_ADMIN_PER_HOUR,
        capRemaining,
        recentRequeuesByMe: recentRequeues,
        unconfirmedInventories: {
          count: outside.length,
          preview: outside.slice(0, 10),
        },
      });
    }),
  );

  // Actually flip the rows. Audited per job (`conversion_requeued`)
  // plus one summary row (`conversion_requeue_evaluated`). The
  // per-admin/hour cap is enforced server-side; if the requested set
  // exceeds capRemaining we return 429 with the count and how many
  // would have fit, so the UI can surface "you can re-queue at most
  // N more this hour" without rejecting the entire batch silently.
  app.post(
    "/api/admin/qvd-registry/:id/requeue-affected",
    requireAuth,
    requireMinRole("admin"),
    asyncHandler(async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const entry = await storage.getQvdRegistryEntry(id);
      if (!entry) return reject(res, 404, "registry entry not found");

      const bodySchema = z.object({
        jobIds: z.array(z.string().min(1)).max(5_000).optional(),
        priority: z.enum(["critical", "high", "normal", "low"]).optional(),
      });
      const parsed = bodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reject(res, 400, parsed.error.issues[0]?.message ?? "invalid body");
      }
      const priority = parsed.data.priority ?? "low";

      // Always recompute the registry-affected set server-side. When
      // the caller supplies jobIds, intersect — this prevents a stale
      // or hand-crafted list from re-queuing jobs that aren't actually
      // covered by *this* registry entry. The endpoint is admin-only
      // so this isn't a security boundary, but it preserves the
      // contract that "/:id/requeue-affected" only ever touches jobs
      // affected by :id.
      const affected = await storage.findJobsAffectedByRegistryEntry(entry);
      const affectedIds = new Set(affected.map((a) => a.jobId));
      let jobIds: string[];
      let droppedAsUnrelated = 0;
      if (parsed.data.jobIds && parsed.data.jobIds.length > 0) {
        const before = parsed.data.jobIds.length;
        jobIds = parsed.data.jobIds.filter((id) => affectedIds.has(id));
        droppedAsUnrelated = before - jobIds.length;
      } else {
        jobIds = Array.from(affectedIds);
      }

      const username = currentActor(req).username;
      const recentRequeues = await storage.countRecentConversionRequeues({
        username,
      });
      const capRemaining = Math.max(
        0,
        REQUEUE_PER_ADMIN_PER_HOUR - recentRequeues,
      );
      if (jobIds.length > capRemaining) {
        return res.status(429).json({
          error: "per-admin/hour re-queue cap reached",
          code: "REQUEUE_CAP_EXCEEDED",
          requested: jobIds.length,
          cap: REQUEUE_PER_ADMIN_PER_HOUR,
          capRemaining,
          recentRequeuesByMe: recentRequeues,
        });
      }

      const actor = currentActor(req);
      const requestMetadata = registryRequestMetadata(req);
      const result = await auditedRegistryTransaction(
        (s) => s.requeueJobsForRegistryEntry({
          jobIds,
          priority,
        }),
        (result) => [
          ...result.requeued.map((j) => ({
            jobId: j.id,
            userId: actor.id,
            username,
            action: "conversion_requeued" as const,
            details: {
              triggerRegistryId: entry.id,
              registryPattern: entry.filenamePattern,
              priority,
            },
            ...requestMetadata,
          })),
          {
            jobId: null,
            userId: actor.id,
            username,
            action: "conversion_requeue_evaluated" as const,
            details: {
              triggerRegistryId: entry.id,
              registryPattern: entry.filenamePattern,
              requested: jobIds.length,
              requeued: result.requeued.length,
              skipped: result.skipped.length,
              priority,
              capRemaining: capRemaining - result.requeued.length,
            },
            ...requestMetadata,
          },
        ],
      );

      res.json({
        registryId: entry.id,
        priority,
        requeuedCount: result.requeued.length,
        requeuedIds: result.requeued.map((j) => j.id),
        skipped: result.skipped,
        droppedAsUnrelated,
        capRemaining: capRemaining - result.requeued.length,
      });
    }),
  );
}
