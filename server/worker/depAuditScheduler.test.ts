/**
 * Task #546 — dependency-audit refresh scheduler.
 *
 * Everything is injected (timers, runner, logger); no real npm audit and
 * no real clock. The real refreshDependencyAudit is mocked out at module
 * scope so this suite never drags in the readiness module's IO graph.
 */
import { describe, it, expect, vi } from "vitest";
import { startDepAuditScheduler } from "./depAuditScheduler";
import { refreshDependencyAudit } from "../services/readinessChecks";
import type { CheckDetectionResult } from "../services/readinessChecks";
import { refreshWindowsSecurity } from "../releases/windowsSecurity";
import type { WindowsSecurityInfo } from "../releases/windowsSecurity";

vi.mock("../services/readinessChecks", () => ({
  refreshDependencyAudit: vi.fn(async () => ({
    status: "pass",
    detail: "stubbed refresh",
  })),
}));

vi.mock("../releases/windowsSecurity", () => ({
  refreshWindowsSecurity: vi.fn(async () => ({
    status: "unavailable",
    policy: "withhold-unless-fresh-and-clean",
    identity: null,
    checkedAt: null,
    attemptedAt: null,
    expiresAt: null,
    nextCheckAllowedAt: null,
    full: null,
    production: null,
    findings: [],
    message: "Windows artifact is unavailable.",
  })),
}));

type TimerEntry = { cb: () => void; ms: number; cleared: boolean };
type WindowsResult = Pick<WindowsSecurityInfo, "status" | "message">;

function harness() {
  const timers: TimerEntry[] = [];
  const setTimer = vi.fn((cb: () => void, ms: number) => {
    const entry: TimerEntry = { cb, ms, cleared: false };
    timers.push(entry);
    return entry as unknown as ReturnType<typeof setTimeout>;
  });
  const clearTimer = vi.fn((t: unknown) => {
    (t as TimerEntry).cleared = true;
  });
  const logs: Array<{ message: string; level: "info" | "warn" }> = [];
  const logger = (message: string, level: "info" | "warn") =>
    logs.push({ message, level });
  // Let the async tick body (runner await + finally reschedule) settle.
  const flush = () => new Promise<void>((r) => setImmediate(r));
  return { timers, setTimer, clearTimer, logs, logger, flush };
}

describe("startDepAuditScheduler", () => {
  it("schedules the first run after initialDelayMs and logs the plan", () => {
    const h = harness();
    const handle = startDepAuditScheduler({
      runner: vi.fn(async () => ({ status: "pass", detail: "x" }) as CheckDetectionResult),
      setTimer: h.setTimer,
      clearTimer: h.clearTimer,
      logger: h.logger,
      intervalMs: 60_000,
      initialDelayMs: 50,
    });
    expect(h.timers).toHaveLength(1);
    expect(h.timers[0].ms).toBe(50);
    expect(h.logs[0].message).toContain("scheduled");
    handle.stop();
  });

  it("a tick runs the runner once and reschedules at intervalMs", async () => {
    const h = harness();
    const runner = vi.fn(
      async () =>
        ({ status: "pass", detail: "0 critical / 0 high" }) as CheckDetectionResult,
    );
    const windowsRunner = vi.fn(async () => ({
      status: "clean",
      message: "No advisories found.",
    }) as WindowsResult);
    const handle = startDepAuditScheduler({
      runner,
      windowsRunner,
      setTimer: h.setTimer,
      clearTimer: h.clearTimer,
      logger: h.logger,
      intervalMs: 60_000,
      initialDelayMs: 50,
    });
    h.timers[0].cb();
    await h.flush();
    expect(runner).toHaveBeenCalledTimes(1);
    expect(windowsRunner).toHaveBeenCalledTimes(1);
    expect(h.timers).toHaveLength(2);
    expect(h.timers[1].ms).toBe(60_000);
    expect(
      h.logs.some(
        (l) => l.level === "info" && l.message.includes("dependency audit refreshed: pass"),
      ),
    ).toBe(true);
    expect(
      h.logs.some(
        (l) => l.level === "info" && l.message.includes("Windows security refreshed: clean"),
      ),
    ).toBe(true);
    handle.stop();
  });

  it("contains either task's failure without preventing the other task", async () => {
    const h = harness();
    const windowsRunner = vi.fn(async () => ({
      status: "affected",
      message: "Affected artifact.",
    }) as WindowsResult);
    const handle = startDepAuditScheduler({
      runner: vi.fn(async () => {
        throw new Error("npm exploded");
      }),
      windowsRunner,
      setTimer: h.setTimer,
      clearTimer: h.clearTimer,
      logger: h.logger,
      intervalMs: 60_000,
      initialDelayMs: 50,
    });
    h.timers[0].cb();
    await h.flush();
    expect(windowsRunner).toHaveBeenCalledTimes(1);
    expect(
      h.logs.some((l) => l.level === "warn" && l.message.includes("npm exploded")),
    ).toBe(true);
    expect(
      h.logs.some(
        (l) => l.level === "warn" && l.message.includes("Windows security refreshed: affected"),
      ),
    ).toBe(true);
    expect(h.timers).toHaveLength(2);
    handle.stop();
  });

  it("contains a Windows task failure while the dependency audit still completes", async () => {
    const h = harness();
    const runner = vi.fn(async () => ({
      status: "pass",
      detail: "audit completed",
    }) as CheckDetectionResult);
    const handle = startDepAuditScheduler({
      runner,
      windowsRunner: vi.fn(async () => {
        throw new Error("sensitive raw failure");
      }),
      setTimer: h.setTimer,
      clearTimer: h.clearTimer,
      logger: h.logger,
      intervalMs: 60_000,
      initialDelayMs: 50,
    });
    h.timers[0].cb();
    await h.flush();
    expect(runner).toHaveBeenCalledTimes(1);
    expect(
      h.logs.some(
        (l) => l.level === "info" && l.message.includes("dependency audit refreshed: pass"),
      ),
    ).toBe(true);
    expect(
      h.logs.some(
        (l) => l.level === "warn" && l.message === "Windows security refresh failed",
      ),
    ).toBe(true);
    expect(h.logs.some((l) => l.message.includes("sensitive raw failure"))).toBe(false);
    expect(h.timers).toHaveLength(2);
    handle.stop();
  });

  it("logs a fail result at warn level (visible in ops logs)", async () => {
    const h = harness();
    const handle = startDepAuditScheduler({
      runner: vi.fn(
        async () =>
          ({ status: "fail", detail: "1 critical / 0 high" }) as CheckDetectionResult,
      ),
      setTimer: h.setTimer,
      clearTimer: h.clearTimer,
      logger: h.logger,
      intervalMs: 60_000,
      initialDelayMs: 50,
    });
    h.timers[0].cb();
    await h.flush();
    expect(
      h.logs.some(
        (l) => l.level === "warn" && l.message.includes("dependency audit refreshed: fail"),
      ),
    ).toBe(true);
    handle.stop();
  });

  it("contains a rejecting runner and keeps the schedule alive", async () => {
    const h = harness();
    const handle = startDepAuditScheduler({
      runner: vi.fn(async () => {
        throw new Error("npm exploded");
      }),
      setTimer: h.setTimer,
      clearTimer: h.clearTimer,
      logger: h.logger,
      intervalMs: 60_000,
      initialDelayMs: 50,
    });
    h.timers[0].cb();
    await h.flush();
    expect(
      h.logs.some((l) => l.level === "warn" && l.message.includes("npm exploded")),
    ).toBe(true);
    // Still rescheduled — one bad tick never kills the cadence.
    expect(h.timers).toHaveLength(2);
    handle.stop();
  });

  it("stop() clears the pending timer", () => {
    const h = harness();
    const handle = startDepAuditScheduler({
      runner: vi.fn(async () => ({ status: "pass", detail: "x" }) as CheckDetectionResult),
      setTimer: h.setTimer,
      clearTimer: h.clearTimer,
      logger: h.logger,
      intervalMs: 60_000,
      initialDelayMs: 50,
    });
    handle.stop();
    expect(h.clearTimer).toHaveBeenCalledTimes(1);
    expect(h.timers[0].cleared).toBe(true);
  });

  it("stop() during an in-flight tick suppresses the reschedule", async () => {
    const h = harness();
    let resolveRun!: (v: CheckDetectionResult) => void;
    const runner = vi.fn(
      () => new Promise<CheckDetectionResult>((r) => (resolveRun = r)),
    );
    const handle = startDepAuditScheduler({
      runner,
      setTimer: h.setTimer,
      clearTimer: h.clearTimer,
      logger: h.logger,
      intervalMs: 60_000,
      initialDelayMs: 50,
    });
    h.timers[0].cb(); // tick starts, runner pending
    handle.stop();
    resolveRun({ status: "pass", detail: "late" } as CheckDetectionResult);
    await h.flush();
    expect(h.timers).toHaveLength(1); // no new timer after stop
  });

  it("falls back to safe defaults when env values sit below the floors", async () => {
    const savedInterval = process.env.DEP_AUDIT_INTERVAL_MS;
    const savedDelay = process.env.DEP_AUDIT_INITIAL_DELAY_MS;
    process.env.DEP_AUDIT_INTERVAL_MS = "1000"; // below 15min floor
    process.env.DEP_AUDIT_INITIAL_DELAY_MS = "5"; // below 10s floor
    try {
      const h = harness();
      const handle = startDepAuditScheduler({
        runner: vi.fn(async () => ({ status: "pass", detail: "x" }) as CheckDetectionResult),
        setTimer: h.setTimer,
        clearTimer: h.clearTimer,
        logger: h.logger,
      });
      expect(h.timers[0].ms).toBe(5 * 60_000); // default initial delay
      h.timers[0].cb();
      await h.flush();
      expect(h.timers[1].ms).toBe(24 * 60 * 60_000); // default interval
      handle.stop();
    } finally {
      if (savedInterval === undefined) delete process.env.DEP_AUDIT_INTERVAL_MS;
      else process.env.DEP_AUDIT_INTERVAL_MS = savedInterval;
      if (savedDelay === undefined) delete process.env.DEP_AUDIT_INITIAL_DELAY_MS;
      else process.env.DEP_AUDIT_INITIAL_DELAY_MS = savedDelay;
    }
  });

  it("the default runner is refreshDependencyAudit({ force: true })", async () => {
    const h = harness();
    const mocked = vi.mocked(refreshDependencyAudit);
    const mockedWindows = vi.mocked(refreshWindowsSecurity);
    mocked.mockClear();
    mockedWindows.mockClear();
    const handle = startDepAuditScheduler({
      setTimer: h.setTimer,
      clearTimer: h.clearTimer,
      logger: h.logger,
      intervalMs: 60_000,
      initialDelayMs: 50,
    });
    h.timers[0].cb();
    await h.flush();
    expect(mocked).toHaveBeenCalledWith({ force: true });
    expect(mockedWindows).toHaveBeenCalledTimes(1);
    handle.stop();
  });
});
