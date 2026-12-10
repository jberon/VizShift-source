/**
 * Sprint #8 unit tests for the Prometheus exposition module.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { renderMetrics, incrementCounter, observeHistogram, _resetCounters } from "./metrics";

describe("metrics", () => {
  beforeEach(() => _resetCounters());

  it("renders all counters and gauges with HELP/TYPE lines", () => {
    incrementCounter("vizshift_jobs_claimed_total", 5);
    incrementCounter("vizshift_jobs_completed_total");
    incrementCounter("vizshift_jobs_force_requeued_total", 2);
    const out = renderMetrics({
      pending: 4, inFlight: 2, failed: 1, completed: 10, stalled: 0, activeWorkers: 3,
    });
    // Counters
    expect(out).toMatch(/^# HELP vizshift_jobs_claimed_total /m);
    expect(out).toMatch(/^# TYPE vizshift_jobs_claimed_total counter$/m);
    expect(out).toMatch(/^vizshift_jobs_claimed_total 5$/m);
    expect(out).toMatch(/^vizshift_jobs_completed_total 1$/m);
    expect(out).toMatch(/^vizshift_jobs_force_requeued_total 2$/m);
    // Gauges
    expect(out).toMatch(/^# TYPE vizshift_jobs_pending gauge$/m);
    expect(out).toMatch(/^vizshift_jobs_pending 4$/m);
    expect(out).toMatch(/^vizshift_jobs_in_flight 2$/m);
    expect(out).toMatch(/^vizshift_jobs_failed 1$/m);
    expect(out).toMatch(/^vizshift_jobs_completed 10$/m);
    expect(out).toMatch(/^vizshift_jobs_stalled 0$/m);
    expect(out).toMatch(/^vizshift_workers_active 3$/m);
    // Trailing newline (Prometheus convention)
    expect(out.endsWith("\n")).toBe(true);
  });

  it("counters start at zero and accumulate", () => {
    const a = renderMetrics({ pending: 0, inFlight: 0, failed: 0, completed: 0, stalled: 0, activeWorkers: 0 });
    expect(a).toMatch(/^vizshift_jobs_claimed_total 0$/m);
    incrementCounter("vizshift_jobs_claimed_total");
    incrementCounter("vizshift_jobs_claimed_total");
    const b = renderMetrics({ pending: 0, inFlight: 0, failed: 0, completed: 0, stalled: 0, activeWorkers: 0 });
    expect(b).toMatch(/^vizshift_jobs_claimed_total 2$/m);
  });

  it("_resetCounters zeroes everything for test isolation", () => {
    incrementCounter("vizshift_jobs_failed_terminal_total", 99);
    _resetCounters();
    const out = renderMetrics({ pending: 0, inFlight: 0, failed: 0, completed: 0, stalled: 0, activeWorkers: 0 });
    expect(out).toMatch(/^vizshift_jobs_failed_terminal_total 0$/m);
  });
});

// ---------------------------------------------------------------------------
// Task #251 — bucketed duration histograms.
// ---------------------------------------------------------------------------
const ZERO = { pending: 0, inFlight: 0, failed: 0, completed: 0, stalled: 0, activeWorkers: 0 };

describe("metrics histograms (Task #251)", () => {
  beforeEach(() => _resetCounters());

  const H = "vizshift_conversion_duration_seconds";

  it("renders HELP/TYPE histogram lines and a zeroed series before any observation", () => {
    const out = renderMetrics(ZERO);
    expect(out).toContain(`# TYPE ${H} histogram`);
    expect(out).toContain(`${H}_bucket{le="1"} 0`);
    expect(out).toContain(`${H}_bucket{le="+Inf"} 0`);
    expect(out).toContain(`${H}_sum 0`);
    expect(out).toContain(`${H}_count 0`);
  });

  it("accumulates into cumulative buckets with +Inf == _count and an exact _sum", () => {
    observeHistogram(H, 0.5); // le="1"
    observeHistogram(H, 3); //   le="5"
    observeHistogram(H, 100); // le="120"
    const out = renderMetrics(ZERO);
    // Cumulative (non-decreasing) bucket counts.
    expect(out).toContain(`${H}_bucket{le="1"} 1`);
    expect(out).toContain(`${H}_bucket{le="5"} 2`);
    expect(out).toContain(`${H}_bucket{le="15"} 2`);
    expect(out).toContain(`${H}_bucket{le="60"} 2`);
    expect(out).toContain(`${H}_bucket{le="120"} 3`);
    expect(out).toContain(`${H}_bucket{le="1200"} 3`);
    // +Inf equals the total count; sum is exact.
    expect(out).toContain(`${H}_bucket{le="+Inf"} 3`);
    expect(out).toContain(`${H}_sum 103.5`);
    expect(out).toContain(`${H}_count 3`);
  });

  it("counts an over-max observation only in +Inf / _count, never a finite bucket", () => {
    observeHistogram(H, 5000); // > 1200 (largest finite bound)
    const out = renderMetrics(ZERO);
    expect(out).toContain(`${H}_bucket{le="1200"} 0`);
    expect(out).toContain(`${H}_bucket{le="+Inf"} 1`);
    expect(out).toContain(`${H}_sum 5000`);
    expect(out).toContain(`${H}_count 1`);
  });

  it("counts a boundary observation in its own le= bucket (observation <= bound)", () => {
    observeHistogram(H, 1); //  exactly the first bound
    observeHistogram(H, 60); // exactly a middle bound
    const out = renderMetrics(ZERO);
    expect(out).toContain(`${H}_bucket{le="1"} 1`);
    expect(out).toContain(`${H}_bucket{le="60"} 2`);
    expect(out).toContain(`${H}_count 2`);
  });

  it("ignores negative, NaN, and non-finite observations", () => {
    observeHistogram(H, -1);
    observeHistogram(H, Number.NaN);
    observeHistogram(H, Number.POSITIVE_INFINITY);
    const out = renderMetrics(ZERO);
    expect(out).toContain(`${H}_bucket{le="+Inf"} 0`);
    expect(out).toContain(`${H}_sum 0`);
    expect(out).toContain(`${H}_count 0`);
  });

  it("ignores an unknown histogram name without throwing", () => {
    expect(() => observeHistogram("vizshift_not_a_histogram" as never, 5)).not.toThrow();
  });

  it("_resetCounters zeroes histogram buckets, sum, and count across all histograms", () => {
    observeHistogram(H, 42);
    observeHistogram("vizshift_queue_wait_seconds", 7);
    _resetCounters();
    const out = renderMetrics(ZERO);
    expect(out).toContain(`${H}_count 0`);
    expect(out).toContain(`${H}_sum 0`);
    expect(out).toContain(`${H}_bucket{le="+Inf"} 0`);
    expect(out).toContain(`vizshift_queue_wait_seconds_count 0`);
    expect(out).toContain(`vizshift_queue_wait_seconds_sum 0`);
  });
});
