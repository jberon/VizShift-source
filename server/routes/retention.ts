/**
 * Task #293 — read-only admin visibility for the PHI retention/purge
 * policy.
 *
 *   GET /api/admin/retention — effective policy config (env-driven),
 *   legacy job counts, and DB-backed durable purge-ledger status.
 *
 * Admin-only (requireRole("admin"); the fail-closed /api gate + the
 * /api/admin adminLimiter apply automatically). Deliberately NO write
 * endpoint: the policy is env-configured (`RETENTION_PURGE_AFTER_DAYS`
 * etc.) so enabling PHI destruction requires an operator with shell /
 * deployment access, never just an app-level admin session.
 */
import type { Express, Request, Response } from "express";
import { asyncHandler } from "../middleware/errorHandler";
import { requireRole } from "../middleware/auth";
import { storage } from "../storage";
import { retentionConfig } from "../config";

/** No real job can pre-date Unix epoch; keeps disabled status queries read-only and empty. */
const RETENTION_DISABLED_CUTOFF = new Date(0);
const OPERATOR_ITEM_LIMIT = 50;

export function registerRetentionRoutes(app: Express): void {
  app.get(
    "/api/admin/retention",
    requireRole("admin"),
    asyncHandler(async (_req: Request, res: Response) => {
      const enabled = retentionConfig.purgeAfterDays > 0;
      const cutoff = enabled
        ? new Date(Date.now() - retentionConfig.purgeAfterDays * 86_400_000)
        : null;
      const [counts, purgeStatus] = await Promise.all([
        storage.getRetentionCounts({ cutoff }),
        storage.getRetentionPurgeStatus({
          cutoff: cutoff ?? RETENTION_DISABLED_CUTOFF,
          operatorLimit: OPERATOR_ITEM_LIMIT,
        }),
      ]);
      // Explicitly project the operator-safe fields. In particular, object keys,
      // lease owners, and provider details never cross this admin boundary.
      const purge = {
        parentsByState: purgeStatus.parentsByState,
        objectsByState: purgeStatus.objectsByState,
        oldestUnfinishedEligibleAt: purgeStatus.oldestUnfinishedEligibleAt,
        nextAttemptAt: purgeStatus.nextAttemptAt,
        lastSuccessfulAt: purgeStatus.lastSuccessfulAt,
        driftCount: purgeStatus.driftCount,
        unknownCount: purgeStatus.unknownCount,
        latestSweepAt: purgeStatus.latestSweepAt,
        latestSuccessfulSweepAt: purgeStatus.latestSuccessfulSweepAt,
        latestSweep: purgeStatus.latestSweep,
        operatorItems: purgeStatus.operatorItems.map((item) => ({
          jobId: item.jobId,
          jobName: item.jobName,
          objectKind: item.objectKind,
          state: item.state,
          reconciliationState: item.reconciliationState,
          attempts: item.attempts,
          leaseExpiresAt: item.leaseExpiresAt,
          nextAttemptAt: item.nextAttemptAt,
          lastError: item.lastError,
        })),
      };
      res.json({
        policy: {
          enabled,
          purgeAfterDays: retentionConfig.purgeAfterDays,
          sweepIntervalMs: retentionConfig.sweepIntervalMs,
          batchSize: retentionConfig.batchSize,
          leaseMs: retentionConfig.leaseMs,
          deleteTimeoutMs: retentionConfig.deleteTimeoutMs,
          retryBaseMs: retentionConfig.retryBaseMs,
          retryCapMs: retentionConfig.retryCapMs,
          maxAttempts: retentionConfig.maxAttempts,
          reconciliationBatchSize: retentionConfig.reconciliationBatchSize,
        },
        counts,
        purge,
        // Compatibility alias. Unlike the retired app_setting value, this is
        // the latest immutable sweep record from the durable database ledger.
        lastRun: purge.latestSweep,
      });
    }),
  );
}
