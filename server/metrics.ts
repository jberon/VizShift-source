/**
 * Lightweight Prometheus text-exposition metrics for the worker queue
 * (Sprint #8). Avoids the prom-client dependency — we only need a handful of
 * counters + on-scrape gauges from the DB.
 *
 * Counters live in-memory per-process (so each worker has its own numbers).
 * Gauges are computed at scrape time from `storage.getJobStats()` so they
 * always reflect database truth across the whole cluster.
 */

import {
  computeFleetDown,
  resolveSidecarFailCloseConfig,
} from "./services/sidecarFailClose";

interface CounterMap {
  [key: string]: number;
}

const counters: CounterMap = {
  vizshift_jobs_claimed_total: 0,
  vizshift_jobs_reaped_requeued_total: 0,
  vizshift_jobs_reaped_failed_total: 0,
  vizshift_jobs_completed_total: 0,
  vizshift_jobs_failed_terminal_total: 0,
  vizshift_jobs_force_requeued_total: 0,
  vizshift_jobs_force_failed_total: 0,
  vizshift_conversions_completed_unverified_total: 0,
  vizshift_pbix_writer_fallback_total: 0,
  vizshift_pbix_writer_sidecar_absent_total: 0,
};

export function incrementCounter(
  name: keyof typeof counters,
  by = 1,
): void {
  counters[name] = (counters[name] ?? 0) + by;
}

// ---------------------------------------------------------------------------
// Task #251 — bucketed duration histograms (hand-rendered, no prom-client).
// Each histogram keeps NON-cumulative per-bucket counts plus a running sum and
// total count; renderMetrics turns them into the cumulative `_bucket{le=...}`
// series Prometheus expects so dashboards can derive p50/p95/p99 via
// histogram_quantile(). Like the counters above these live in-memory
// per-process; worker pods expose their own /metrics (Helm worker-service),
// so external-mode observations are still scraped.
// ---------------------------------------------------------------------------

/** Shared upper bounds (seconds) — tuned to SLO the "20-minute conversion". */
const HISTOGRAM_BUCKETS = [1, 5, 15, 30, 60, 120, 300, 600, 1200] as const;

interface Histogram {
  help: string;
  /** Finite upper bounds (seconds), ascending. The implicit +Inf == count. */
  buckets: number[];
  /** Per-bucket NON-cumulative observation counts, aligned with `buckets`. */
  counts: number[];
  /** Observations larger than the biggest finite bucket (the +Inf remainder). */
  overflow: number;
  sum: number;
  count: number;
}

function makeHistogram(help: string): Histogram {
  return {
    help,
    buckets: [...HISTOGRAM_BUCKETS],
    counts: HISTOGRAM_BUCKETS.map(() => 0),
    overflow: 0,
    sum: 0,
    count: 0,
  };
}

const histograms: Record<string, Histogram> = {
  vizshift_conversion_duration_seconds: makeHistogram(
    "Wall-clock seconds a conversion spent processing (claim→terminal). Task #251.",
  ),
  vizshift_queue_wait_seconds: makeHistogram(
    "Seconds a job waited in the queue before a worker claimed it (create→claim). Task #251.",
  ),
};

/**
 * Task #251 — record one observation (in seconds) into a duration histogram.
 * Unknown names and non-finite / negative values are ignored so a caller in a
 * best-effort metrics block can never throw or corrupt the series.
 */
export function observeHistogram(
  name: keyof typeof histograms,
  valueSeconds: number,
): void {
  const h = histograms[name];
  if (!h) return;
  if (!Number.isFinite(valueSeconds) || valueSeconds < 0) return;
  h.sum += valueSeconds;
  h.count += 1;
  for (let i = 0; i < h.buckets.length; i++) {
    if (valueSeconds <= h.buckets[i]) {
      h.counts[i] += 1;
      return;
    }
  }
  h.overflow += 1;
}

export interface MetricsSnapshot {
  pending: number;
  inFlight: number;
  failed: number;
  completed: number;
  stalled: number;
  /** Distinct workers currently holding leases. */
  activeWorkers: number;
}

/**
 * Task #79 — Windows sidecar queue depths surfaced as gauges so the
 * Prometheus alerts in `deploy/prometheus/alerts.yml` can warn /
 * page on stuck queues. `lastClaimAgeSeconds` is `-1` when the
 * sidecar has never claimed a row (Prometheus has no NaN; -1 is
 * the conventional "no data" sentinel for monotonic-up gauges).
 */
export interface SidecarMetricsSnapshot {
  pbixPostprocess: {
    enabled: number;
    queueDepth: number;
    inFlight: number;
    activeWorkers: number;
    lastClaimAgeSeconds: number;
    /** Age of oldest pending row (-1 = no pending work). */
    oldestPendingAgeSeconds: number;
  };
  visualFidelity: {
    enabled: number;
    queueDepth: number;
    inFlight: number;
    activeWorkers: number;
    lastClaimAgeSeconds: number;
    oldestPendingAgeSeconds: number;
  };
  /**
   * Task #129 — per-fleet "DOWN" indicator (1 = down, 0 = up). DOWN
   * means the fleet is enabled AND its most recent claim is older
   * than `SIDECAR_FLEET_DOWN_MS` (default 5 min, env-tunable). The
   * worker uses the same predicate to decide whether to mark a
   * conversion `completed_unverified`; the alert in
   * `deploy/prometheus/alerts.yml` pages on this gauge being 1 for
   * 5 minutes.
   */
  pbixPostprocessFleetDown: number;
  visualFidelityFleetDown: number;
}

const HELP: Record<string, { help: string; type: "counter" | "gauge" }> = {
  vizshift_jobs_claimed_total: { help: "Total jobs claimed by workers", type: "counter" },
  vizshift_jobs_reaped_requeued_total: { help: "Stalled jobs requeued by reaper", type: "counter" },
  vizshift_jobs_reaped_failed_total: { help: "Stalled jobs marked failed by reaper", type: "counter" },
  vizshift_jobs_completed_total: { help: "Conversions completed successfully", type: "counter" },
  vizshift_jobs_failed_terminal_total: { help: "Conversions failed (terminal)", type: "counter" },
  vizshift_jobs_force_requeued_total: { help: "Admin force-requeue actions", type: "counter" },
  vizshift_jobs_force_failed_total: { help: "Admin force-fail actions", type: "counter" },
  vizshift_jobs_pending: { help: "Jobs currently pending (eligible)", type: "gauge" },
  vizshift_jobs_in_flight: { help: "Jobs currently being processed (claimed/parsing/converting/generating)", type: "gauge" },
  vizshift_jobs_failed: { help: "Jobs in failed state", type: "gauge" },
  vizshift_jobs_completed: { help: "Jobs in completed state", type: "gauge" },
  vizshift_jobs_stalled: { help: "In-flight jobs whose lease is older than stale threshold", type: "gauge" },
  vizshift_workers_active: { help: "Distinct workers currently holding leases", type: "gauge" },
  vizshift_pbix_postprocess_enabled: { help: "1 if POSTPROCESS_SERVICE_TOKEN is set on the server", type: "gauge" },
  vizshift_pbix_postprocess_queue_depth: { help: "Pending PBIX postprocess sidecar jobs", type: "gauge" },
  vizshift_pbix_postprocess_in_flight: { help: "Running PBIX postprocess sidecar jobs", type: "gauge" },
  vizshift_pbix_postprocess_active_workers: { help: "Distinct PBIX postprocess sidecars holding leases", type: "gauge" },
  vizshift_pbix_postprocess_last_claim_age_seconds: { help: "Seconds since the most recent PBIX postprocess claim (-1 = never)", type: "gauge" },
  vizshift_pbix_postprocess_oldest_pending_age_seconds: { help: "Age of the oldest pending PBIX postprocess job (-1 = none)", type: "gauge" },
  vizshift_visual_fidelity_enabled: { help: "1 if VISUAL_FIDELITY_SERVICE_TOKEN is set on the server", type: "gauge" },
  vizshift_visual_fidelity_queue_depth: { help: "Pending visual-fidelity sidecar jobs", type: "gauge" },
  vizshift_visual_fidelity_in_flight: { help: "Running visual-fidelity sidecar jobs", type: "gauge" },
  vizshift_visual_fidelity_active_workers: { help: "Distinct visual-fidelity sidecars holding leases", type: "gauge" },
  vizshift_visual_fidelity_last_claim_age_seconds: { help: "Seconds since the most recent visual-fidelity claim (-1 = never)", type: "gauge" },
  vizshift_visual_fidelity_oldest_pending_age_seconds: { help: "Age of the oldest pending visual-fidelity job (-1 = none)", type: "gauge" },
  vizshift_pbix_postprocess_fleet_down: { help: "1 if the PBIX postprocess sidecar fleet is DOWN (Task #129) — most recent claim older than SIDECAR_FLEET_DOWN_MS while enabled", type: "gauge" },
  vizshift_visual_fidelity_fleet_down: { help: "1 if the visual-fidelity sidecar fleet is DOWN (Task #129) — most recent claim older than SIDECAR_FLEET_DOWN_MS while enabled", type: "gauge" },
  vizshift_conversions_completed_unverified_total: { help: "Conversions marked completed_unverified due to sidecar fleet outage in fail-closed mode (Task #129)", type: "counter" },
  vizshift_pbix_writer_fallback_total: { help: "PBIX emissions where a configured/preferred writer threw and we fell back to the legacy writer (Task #253)", type: "counter" },
  vizshift_pbix_writer_sidecar_absent_total: { help: "PBIX emissions where auto mode resolved to the legacy writer because the pbi-tools sidecar was unavailable — pin PBIX_WRITER=legacy to silence on intentionally Linux-only installs (Task #253)", type: "counter" },
  // Task #130 — Out-of-process gauge written by the periodic auditor
  // (`scripts/audit-bucket-encryption.ts`, deployed as a k8s CronJob
  // — see deploy/helm/vizshift/templates/cronjob-bucket-audit.yaml).
  // The script writes a Prometheus textfile that the node_exporter
  // textfile collector picks up, so this entry exists in HELP only
  // for documentation + the alert in deploy/prometheus/alerts.yml.
  // The web-pod /metrics endpoint never emits it because there is no
  // in-process counter to render.
  vizshift_bucket_unencrypted_objects: { help: "Objects in the VizShift bucket that are neither envelope-wrapped nor SSE-KMS encrypted (Task #130; written by scripts/audit-bucket-encryption.ts)", type: "gauge" },
};

/**
 * Render Prometheus text exposition format.
 * https://prometheus.io/docs/instrumenting/exposition_formats/
 */
export function renderMetrics(
  snapshot: MetricsSnapshot,
  sidecars?: SidecarMetricsSnapshot,
): string {
  const lines: string[] = [];
  const emit = (name: string, value: number) => {
    const meta = HELP[name];
    if (meta) {
      lines.push(`# HELP ${name} ${meta.help}`);
      lines.push(`# TYPE ${name} ${meta.type}`);
    }
    lines.push(`${name} ${value}`);
  };
  for (const [name, value] of Object.entries(counters)) emit(name, value);
  emit("vizshift_jobs_pending", snapshot.pending);
  emit("vizshift_jobs_in_flight", snapshot.inFlight);
  emit("vizshift_jobs_failed", snapshot.failed);
  emit("vizshift_jobs_completed", snapshot.completed);
  emit("vizshift_jobs_stalled", snapshot.stalled);
  emit("vizshift_workers_active", snapshot.activeWorkers);
  if (sidecars) {
    emit("vizshift_pbix_postprocess_enabled", sidecars.pbixPostprocess.enabled);
    emit("vizshift_pbix_postprocess_queue_depth", sidecars.pbixPostprocess.queueDepth);
    emit("vizshift_pbix_postprocess_in_flight", sidecars.pbixPostprocess.inFlight);
    emit("vizshift_pbix_postprocess_active_workers", sidecars.pbixPostprocess.activeWorkers);
    emit("vizshift_pbix_postprocess_last_claim_age_seconds", sidecars.pbixPostprocess.lastClaimAgeSeconds);
    emit("vizshift_pbix_postprocess_oldest_pending_age_seconds", sidecars.pbixPostprocess.oldestPendingAgeSeconds);
    emit("vizshift_visual_fidelity_enabled", sidecars.visualFidelity.enabled);
    emit("vizshift_visual_fidelity_queue_depth", sidecars.visualFidelity.queueDepth);
    emit("vizshift_visual_fidelity_in_flight", sidecars.visualFidelity.inFlight);
    emit("vizshift_visual_fidelity_active_workers", sidecars.visualFidelity.activeWorkers);
    emit("vizshift_visual_fidelity_last_claim_age_seconds", sidecars.visualFidelity.lastClaimAgeSeconds);
    emit("vizshift_visual_fidelity_oldest_pending_age_seconds", sidecars.visualFidelity.oldestPendingAgeSeconds);
    emit("vizshift_pbix_postprocess_fleet_down", sidecars.pbixPostprocessFleetDown);
    emit("vizshift_visual_fidelity_fleet_down", sidecars.visualFidelityFleetDown);
  }
  // Task #251 — histograms. HELP/TYPE once, then cumulative `_bucket` rows
  // (le ascending, then le="+Inf" == _count), followed by `_sum` / `_count`.
  for (const [name, h] of Object.entries(histograms)) {
    lines.push(`# HELP ${name} ${h.help}`);
    lines.push(`# TYPE ${name} histogram`);
    let cumulative = 0;
    for (let i = 0; i < h.buckets.length; i++) {
      cumulative += h.counts[i];
      lines.push(`${name}_bucket{le="${h.buckets[i]}"} ${cumulative}`);
    }
    lines.push(`${name}_bucket{le="+Inf"} ${h.count}`);
    lines.push(`${name}_sum ${h.sum}`);
    lines.push(`${name}_count ${h.count}`);
  }
  return lines.join("\n") + "\n";
}

/** Task #79 — convert the storage snapshot into the gauge shape. */
export function sidecarSnapshotToMetrics(
  s: import("./storage/sidecarStatus").SidecarStatusSnapshot,
  now: number = Date.now(),
): SidecarMetricsSnapshot {
  const ageSec = (d: Date | null): number =>
    d === null ? -1 : Math.max(0, Math.floor((now - d.getTime()) / 1000));
  const msToSec = (ms: number | null): number =>
    ms === null ? -1 : Math.max(0, Math.floor(ms / 1000));
  // Task #129 — same predicate the worker uses.
  const { downThresholdMs } = resolveSidecarFailCloseConfig();
  return {
    pbixPostprocess: {
      enabled: s.pbixPostprocess.enabled ? 1 : 0,
      queueDepth: s.pbixPostprocess.queueDepth,
      inFlight: s.pbixPostprocess.inFlight,
      activeWorkers: s.pbixPostprocess.activeWorkers,
      lastClaimAgeSeconds: ageSec(s.pbixPostprocess.lastClaimAt),
      oldestPendingAgeSeconds: msToSec(s.pbixPostprocess.oldestPendingAgeMs),
    },
    visualFidelity: {
      enabled: s.visualFidelity.enabled ? 1 : 0,
      queueDepth: s.visualFidelity.queueDepth,
      inFlight: s.visualFidelity.inFlight,
      activeWorkers: s.visualFidelity.activeWorkers,
      lastClaimAgeSeconds: ageSec(s.visualFidelity.lastClaimAt),
      oldestPendingAgeSeconds: msToSec(s.visualFidelity.oldestPendingAgeMs),
    },
    pbixPostprocessFleetDown: computeFleetDown(
      s.pbixPostprocess,
      downThresholdMs,
      now,
    )
      ? 1
      : 0,
    visualFidelityFleetDown: computeFleetDown(
      s.visualFidelity,
      downThresholdMs,
      now,
    )
      ? 1
      : 0,
  };
}

/**
 * Task #136 — render per-org metering as Prometheus gauges. Computed
 * at scrape time from the current period's `metering_events` rollup.
 * One line per (org_id, kind). Empty input → empty string so callers
 * can concatenate unconditionally.
 */
export function renderOrgMetering(
  rows: Array<{ orgId: string; period: string; usage: Record<string, number>; storageGb?: number }>,
): string {
  if (rows.length === 0) return "";
  const lines: string[] = [
    "# HELP vizshift_org_usage Per-org usage for the current period (Task #136).",
    "# TYPE vizshift_org_usage gauge",
  ];
  const escape = (s: string): string => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  for (const r of rows) {
    for (const [kind, value] of Object.entries(r.usage)) {
      lines.push(
        `vizshift_org_usage{org_id="${escape(r.orgId)}",kind="${escape(kind)}",period="${escape(r.period)}"} ${value}`,
      );
    }
  }
  // Task #136 (review-fix #4) — first-class storage occupancy gauge,
  // emitted alongside the event-rollup counters so dashboards have
  // both signals. Skipped when storageGb is undefined or 0.
  const storageRows = rows.filter((r) => typeof r.storageGb === "number" && r.storageGb > 0);
  if (storageRows.length > 0) {
    lines.push(
      "# HELP vizshift_org_storage_gb Per-org end-of-period storage occupancy in GB (Task #136).",
      "# TYPE vizshift_org_storage_gb gauge",
    );
    for (const r of storageRows) {
      lines.push(
        `vizshift_org_storage_gb{org_id="${escape(r.orgId)}",period="${escape(r.period)}"} ${r.storageGb}`,
      );
    }
  }
  return lines.join("\n") + "\n";
}

/** Test helper to reset counters (and Task #251 histograms) between runs. */
export function _resetCounters(): void {
  for (const k of Object.keys(counters)) counters[k] = 0;
  for (const h of Object.values(histograms)) {
    h.counts = h.buckets.map(() => 0);
    h.overflow = 0;
    h.sum = 0;
    h.count = 0;
  }
}
