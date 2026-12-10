/**
 * Unit tests for the nightly drift scheduler (Task #37). Uses injected
 * timer + runner so the loop runs synchronously without any clock or
 * DB. Verifies that:
 *   - the first tick fires at initialDelayMs and subsequent ticks at
 *     intervalMs
 *   - stop() prevents further ticks
 *   - a thrown runner does not crash the scheduler — next tick still
 *     queues
 *   - drift > 0 logs at warn level; otherwise info
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { startRegistryDriftScheduler } from "./registryDriftScheduler";

interface PendingTimer {
  cb: () => void;
  ms: number;
  cancelled?: boolean;
}

function makeTimer() {
  const pending: PendingTimer[] = [];
  const setTimer = (cb: () => void, ms: number) => {
    const t: PendingTimer = { cb, ms };
    pending.push(t);
    return t;
  };
  const clearTimer = (h: unknown) => {
    (h as PendingTimer).cancelled = true;
  };
  const flushNext = async () => {
    const t = pending.shift();
    if (!t || t.cancelled) return;
    await t.cb();
  };
  return { setTimer, clearTimer, pending, flushNext };
}

describe("startRegistryDriftScheduler", () => {
  let logs: Array<{ msg: string; level: string }>;
  let logger: (m: string, l?: any) => void;

  beforeEach(() => {
    logs = [];
    logger = (m, l) => logs.push({ msg: m, level: l ?? "info" });
  });

  it("schedules first tick at initialDelayMs and reschedules at intervalMs", async () => {
    const timer = makeTimer();
    const runner = vi.fn().mockResolvedValue({ count: 3, newlyBroken: { length: 0 } });
    const stop = startRegistryDriftScheduler({
      initialDelayMs: 1000,
      intervalMs: 60_000,
      runner,
      setTimer: timer.setTimer,
      clearTimer: timer.clearTimer,
      logger,
    });
    expect(timer.pending).toHaveLength(1);
    expect(timer.pending[0].ms).toBe(1000);
    await timer.flushNext();
    expect(runner).toHaveBeenCalledTimes(1);
    expect(timer.pending).toHaveLength(1);
    expect(timer.pending[0].ms).toBe(60_000);
    await timer.flushNext();
    expect(runner).toHaveBeenCalledTimes(2);
    stop();
  });

  it("stop() cancels the pending timer and skips further ticks", async () => {
    const timer = makeTimer();
    const runner = vi.fn().mockResolvedValue({ count: 0, newlyBroken: { length: 0 } });
    const stop = startRegistryDriftScheduler({
      initialDelayMs: 0,
      intervalMs: 60_000,
      runner,
      setTimer: timer.setTimer,
      clearTimer: timer.clearTimer,
      logger,
    });
    stop();
    expect(timer.pending[0].cancelled).toBe(true);
    expect(runner).not.toHaveBeenCalled();
  });

  it("survives a thrown runner and reschedules", async () => {
    const timer = makeTimer();
    const runner = vi
      .fn()
      .mockRejectedValueOnce(new Error("DB exploded"))
      .mockResolvedValueOnce({ count: 1, newlyBroken: { length: 0 } });
    startRegistryDriftScheduler({
      initialDelayMs: 0,
      intervalMs: 1000,
      runner,
      setTimer: timer.setTimer,
      clearTimer: timer.clearTimer,
      logger,
    });
    await timer.flushNext();
    expect(logs.find((l) => l.level === "error" && /tick failed/.test(l.msg))).toBeTruthy();
    expect(timer.pending).toHaveLength(1);
    await timer.flushNext();
    expect(runner).toHaveBeenCalledTimes(2);
  });

  it("logs at warn level when newlyBroken > 0", async () => {
    const timer = makeTimer();
    const runner = vi.fn().mockResolvedValue({ count: 5, newlyBroken: { length: 2 } });
    startRegistryDriftScheduler({
      initialDelayMs: 0,
      intervalMs: 1000,
      runner,
      setTimer: timer.setTimer,
      clearTimer: timer.clearTimer,
      logger,
    });
    await timer.flushNext();
    const warn = logs.find((l) => l.level === "warn" && /newly-broken/.test(l.msg));
    expect(warn).toBeTruthy();
  });

  it("clamps intervalMs to a 60s minimum", async () => {
    const timer = makeTimer();
    const runner = vi.fn().mockResolvedValue({ count: 0, newlyBroken: { length: 0 } });
    startRegistryDriftScheduler({
      initialDelayMs: 0,
      intervalMs: 100,
      runner,
      setTimer: timer.setTimer,
      clearTimer: timer.clearTimer,
      logger,
    });
    await timer.flushNext();
    expect(timer.pending[0].ms).toBe(60_000);
  });
});
