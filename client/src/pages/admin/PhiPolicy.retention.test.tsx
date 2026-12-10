import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RetentionOperations, type RetentionResponse } from "./PhiPolicy";

function response(overrides: Partial<RetentionResponse["purge"]> = {}): RetentionResponse {
  const states = {
    pending: 0,
    running: 0,
    succeeded: 4,
    retryable_failed: 0,
    terminal_failed: 0,
  };
  const latestSweep = {
    id: "sweep-1",
    startedAt: "2026-07-09T00:00:00.000Z",
    completedAt: "2026-07-09T00:00:01.000Z",
    status: "succeeded" as const,
    discoveredJobs: 4,
    claimedJobs: 4,
    deletedObjects: 8,
    retryableFailures: 0,
    terminalFailures: 0,
    reconciliationDrift: 0,
    reconciliationUnknown: 0,
    lastError: null,
  };
  return {
    policy: {
      enabled: true,
      purgeAfterDays: 30,
      sweepIntervalMs: 1000,
      batchSize: 10,
      leaseMs: 60_000,
      deleteTimeoutMs: 30_000,
      retryBaseMs: 60_000,
      retryCapMs: 21_600_000,
      maxAttempts: 8,
      reconciliationBatchSize: 100,
    },
    counts: { terminalJobs: 4, purgedJobs: 4, eligibleJobs: 0 },
    purge: {
      parentsByState: states,
      objectsByState: states,
      oldestUnfinishedEligibleAt: null,
      nextAttemptAt: null,
      lastSuccessfulAt: "2026-07-09T00:00:01.000Z",
      driftCount: 0,
      unknownCount: 0,
      latestSweepAt: latestSweep.startedAt,
      latestSuccessfulSweepAt: latestSweep.completedAt,
      latestSweep,
      operatorItems: [],
      ...overrides,
    },
    lastRun: latestSweep,
  };
}

describe("RetentionOperations", () => {
  it("distinguishes a healthy completed sweep from proof that every object is purged", () => {
    render(<RetentionOperations data={response()} />);
    expect(screen.getByText("Latest sweep completed successfully")).toBeInTheDocument();
    expect(screen.getByText(/not that every retained object has been purged/i)).toBeInTheDocument();
    expect(screen.getByTestId("retention-attention-empty")).toBeInTheDocument();
  });

  it("renders retry, terminal, running, drift and sanitized operator details without paths", () => {
    const data = response({
      parentsByState: {
        pending: 2, running: 1, succeeded: 4, retryable_failed: 1, terminal_failed: 1,
      },
      driftCount: 1,
      unknownCount: 2,
      nextAttemptAt: "2026-07-10T00:00:00.000Z",
      operatorItems: [{
        jobId: "job-17",
        jobName: "Claims import",
        objectKind: "source",
        state: "retryable_failed",
        attempts: 3,
        nextAttemptAt: "2026-07-10T00:00:00.000Z",
        leaseExpiresAt: null,
        reconciliationState: "drift_present",
        lastError: "Authorization: [REDACTED]",
      }],
    });
    render(<RetentionOperations data={data} />);
    expect(screen.getByText("Purge operation needs attention")).toBeInTheDocument();
    expect(screen.getByText("Claims import")).toBeInTheDocument();
    expect(screen.getByText("job-17")).toBeInTheDocument();
    expect(screen.getByText("retryable failed")).toBeInTheDocument();
    expect(screen.getByText("drift present")).toBeInTheDocument();
    expect(screen.getByText("Authorization: [REDACTED]")).toBeInTheDocument();
    expect(screen.queryByText(/object[_ /-]?key/i)).not.toBeInTheDocument();
  });

  it("renders an honest never-run state", () => {
    const data = response({
      latestSweep: null,
      latestSweepAt: null,
      latestSuccessfulSweepAt: null,
    });
    data.lastRun = null;
    render(<RetentionOperations data={data} />);
    expect(screen.getByText("No durable sweep has run")).toBeInTheDocument();
    expect(screen.getByText(/no worker sweep is recorded yet/i)).toBeInTheDocument();
  });
});