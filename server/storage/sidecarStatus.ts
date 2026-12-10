/**
 * Task #79 — Sidecar liveness aggregator.
 *
 * Computes a single snapshot of both Windows sidecar queues
 * (`pbix_postprocess_jobs`, `visual_fidelity_jobs`) for the
 * `/api/sidecar-status` UI banner and the Prometheus
 * `vizshift_*_queue_depth` gauges.
 *
 * Stale thresholds (matching `deploy/prometheus/alerts.yml`):
 *   warn  = 30 minutes since last successful claim
 *   page  =  2 hours
 * The route + UI surface "stale" using the warn threshold.
 *
 * Best-effort: if the queue table is empty (sidecar enabled but
 * no work yet), `lastClaimAt` is null and `stale` is reported as
 * false — we don't cry wolf on a freshly-installed cluster.
 */
import { sql } from "kysely";
import type { AppDatabase } from "../db";

export const SIDECAR_STALE_WARN_MS = 30 * 60 * 1000;
export const SIDECAR_STALE_PAGE_MS = 2 * 60 * 60 * 1000;

export interface SidecarQueueSnapshot {
  /** True when the server has the matching SERVICE_TOKEN env set. */
  enabled: boolean;
  /** Pending rows the sidecar should pick up. */
  queueDepth: number;
  /** Currently `running` rows (sidecar holds the lease). */
  inFlight: number;
  /** Distinct worker_id values across pending+running rows. */
  activeWorkers: number;
  /** Most recent `claimed_at` across all rows. */
  lastClaimAt: Date | null;
  /** Age of the oldest pending row in ms (queue backpressure). */
  oldestPendingAgeMs: number | null;
  /**
   * True when the sidecar is enabled AND either:
   *   - the most recent claim is older than `SIDECAR_STALE_WARN_MS`, OR
   *   - the oldest pending row has been waiting longer than
   *     `SIDECAR_STALE_WARN_MS` even though the sidecar has never
   *     claimed anything (covers the freshly-installed-but-broken
   *     case where Credential Manager is empty / token is wrong /
   *     the service never started — without this branch a backed-up
   *     queue with `lastClaimAt=null` is silently invisible).
   */
  stale: boolean;
}

export interface SidecarStatusSnapshot {
  pbixPostprocess: SidecarQueueSnapshot;
  visualFidelity: SidecarQueueSnapshot;
  thresholds: {
    warnMs: number;
    pageMs: number;
  };
}

interface AggRow {
  pending: number;
  in_flight: number;
  active_workers: number;
  last_claim_at: Date | null;
  oldest_pending_at: Date | null;
}

async function aggregate(
  db: AppDatabase,
  table: "pbix_postprocess_jobs" | "visual_fidelity_jobs",
): Promise<Omit<SidecarQueueSnapshot, "enabled" | "stale">> {
  // SQL Server doesn't allow parameterizing identifiers, but
  // `table` is a hardcoded literal union — never user input — so
  // string interpolation here is safe.
  const result = await sql<AggRow>`
    SELECT
      SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN status = 'running' THEN 1 ELSE 0 END) AS in_flight,
      COUNT(DISTINCT CASE WHEN worker_id IS NOT NULL AND status IN ('pending','running') THEN worker_id END) AS active_workers,
      MAX(claimed_at) AS last_claim_at,
      MIN(CASE WHEN status = 'pending' THEN created_at END) AS oldest_pending_at
    FROM ${sql.raw(table)}
  `.execute(db);
  const row = ((result as unknown) as { rows?: AggRow[] }).rows?.[0] ?? {
    pending: 0,
    in_flight: 0,
    active_workers: 0,
    last_claim_at: null,
    oldest_pending_at: null,
  };
  const oldestPendingAt = row.oldest_pending_at
    ? new Date(row.oldest_pending_at as unknown as string)
    : null;
  const lastClaimAt = row.last_claim_at
    ? new Date(row.last_claim_at as unknown as string)
    : null;
  return {
    queueDepth: Number(row.pending ?? 0),
    inFlight: Number(row.in_flight ?? 0),
    activeWorkers: Number(row.active_workers ?? 0),
    lastClaimAt,
    oldestPendingAgeMs: oldestPendingAt
      ? Math.max(0, Date.now() - oldestPendingAt.getTime())
      : null,
  };
}

export function computeStale(
  enabled: boolean,
  lastClaimAt: Date | null,
  warnMs: number,
  now: number = Date.now(),
  oldestPendingAgeMs: number | null = null,
  queueDepth: number = 0,
): boolean {
  if (!enabled) return false;
  // Stale only matters when there is pending work — an idle queue
  // with an old `lastClaimAt` is normal during low-traffic periods
  // and would otherwise produce a persistent "offline" banner with
  // no user-actionable signal (review-pass alert-fatigue concern).
  if (queueDepth === 0) return false;
  // Branch A: the sidecar has historical claims — measure recency.
  if (lastClaimAt !== null) {
    return now - lastClaimAt.getTime() > warnMs;
  }
  // Branch B: never claimed. Fail-OPEN only when the queue is empty
  // or young; if there's pending work older than warn, the sidecar
  // is stuck (token wrong / service down / never installed).
  if (oldestPendingAgeMs !== null && oldestPendingAgeMs > warnMs) {
    return true;
  }
  return false;
}

export function createSidecarStatusMethods(db: AppDatabase) {
  return {
    async getSidecarStatus(opts?: {
      postprocessTokenSet?: boolean;
      visualFidelityTokenSet?: boolean;
    }): Promise<SidecarStatusSnapshot> {
      const postprocessEnabled =
        opts?.postprocessTokenSet ??
        Boolean(process.env.POSTPROCESS_SERVICE_TOKEN);
      const visualEnabled =
        opts?.visualFidelityTokenSet ??
        Boolean(process.env.VISUAL_FIDELITY_SERVICE_TOKEN);

      const [pp, vf] = await Promise.all([
        aggregate(db, "pbix_postprocess_jobs"),
        aggregate(db, "visual_fidelity_jobs"),
      ]);

      return {
        pbixPostprocess: {
          enabled: postprocessEnabled,
          ...pp,
          stale: computeStale(
            postprocessEnabled,
            pp.lastClaimAt,
            SIDECAR_STALE_WARN_MS,
            Date.now(),
            pp.oldestPendingAgeMs,
            pp.queueDepth,
          ),
        },
        visualFidelity: {
          enabled: visualEnabled,
          ...vf,
          stale: computeStale(
            visualEnabled,
            vf.lastClaimAt,
            SIDECAR_STALE_WARN_MS,
            Date.now(),
            vf.oldestPendingAgeMs,
            vf.queueDepth,
          ),
        },
        thresholds: {
          warnMs: SIDECAR_STALE_WARN_MS,
          pageMs: SIDECAR_STALE_PAGE_MS,
        },
      };
    },
  };
}
