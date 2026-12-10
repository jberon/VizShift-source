/**
 * Sprint #8 unit tests for centralized worker config defaults + env parsing.
 * We test the helper indirectly by reloading the module under different env
 * vars (vitest module isolation via vi.resetModules + dynamic import).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const ENV_KEYS = [
  "STALE_MS",
  "REAP_INTERVAL_MS",
  "POLL_INTERVAL_MS",
  "MAX_CLAIM_ATTEMPTS",
  "RETRY_BASE_MS",
  "HEARTBEAT_INTERVAL_MS",
  "JOB_WATCHDOG_MS",
] as const;

describe("workerConfig", () => {
  let saved: Record<string, string | undefined>;

  beforeEach(() => {
    saved = {};
    for (const k of ENV_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    vi.resetModules();
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  // Task #302 regression: `0 = disabled` is a documented contract, and the
  // plain envInt helper floors at 1 — an explicit disable would silently
  // become the 30-minute default. Must go through envIntAllowZero.
  it("JOB_WATCHDOG_MS: defaults to 30 min and honors an explicit 0 (disable)", async () => {
    let { workerConfig } = await import("./config");
    expect(workerConfig.jobWatchdogMs).toBe(30 * 60_000);
    process.env.JOB_WATCHDOG_MS = "0";
    vi.resetModules();
    ({ workerConfig } = await import("./config"));
    expect(workerConfig.jobWatchdogMs).toBe(0);
  });

  it("provides the documented defaults when env is unset", async () => {
    const { workerConfig } = await import("./config");
    expect(workerConfig.staleMs).toBe(15 * 60_000);
    expect(workerConfig.reapIntervalMs).toBe(60_000);
    expect(workerConfig.pollIntervalMs).toBe(30_000);
    expect(workerConfig.maxClaimAttempts).toBe(3);
    expect(workerConfig.retryBaseMs).toBe(5000);
    expect(workerConfig.heartbeatIntervalMs).toBe(30_000);
  });

  it("honors valid env overrides", async () => {
    process.env.STALE_MS = "60000";
    process.env.MAX_CLAIM_ATTEMPTS = "7";
    process.env.RETRY_BASE_MS = "1000";
    const { workerConfig } = await import("./config");
    expect(workerConfig.staleMs).toBe(60_000);
    expect(workerConfig.maxClaimAttempts).toBe(7);
    expect(workerConfig.retryBaseMs).toBe(1000);
  });

  it("falls back to defaults on invalid (non-positive / non-numeric) env values", async () => {
    process.env.STALE_MS = "not-a-number";
    process.env.MAX_CLAIM_ATTEMPTS = "0";
    process.env.RETRY_BASE_MS = "-50";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { workerConfig } = await import("./config");
    expect(workerConfig.staleMs).toBe(15 * 60_000);
    expect(workerConfig.maxClaimAttempts).toBe(3);
    expect(workerConfig.retryBaseMs).toBe(5000);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
