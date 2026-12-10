/**
 * Tests for the in-process job notifier.
 *
 * The original test suite (Sprint #6) targeted a Postgres LISTEN/NOTIFY
 * implementation that took a `pg.Pool` client, issued `LISTEN vizshift_jobs`,
 * and emitted notifications cross-process. With the SQL Server re-platform
 * (see .local/tasks/sqlserver-port.md step 6) cross-process notification was
 * dropped — workers in other processes pick up jobs on their next ~1s poll
 * tick — and `notifier.ts` is now a small in-process wakeup primitive with
 * no DB dependency at all. These tests cover the new public surface:
 *
 *   - `subscribeToJobs()` returns a `JobNotifier` with `waitForJob` + `close`
 *   - `waitForJob(timeout)` resolves "notified" when `notifyJobAvailable()`
 *     fires while the waiter is parked
 *   - A wakeup that fires *between* waits is not lost (resolves the next
 *     `waitForJob` immediately as "notified")
 *   - `waitForJob` resolves "timeout" when no wakeup arrives
 *   - `close()` is idempotent and resolves any in-flight waiter
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  NOTIFY_CHANNEL,
  notifyJobAvailable,
  subscribeToJobs,
} from "./notifier";

beforeEach(async () => {
  // Drain any leftover wakeup-pending flag from a previous test by
  // subscribing-then-consuming. Cheap and keeps tests independent.
  const drain = await subscribeToJobs();
  await drain.waitForJob(0).catch(() => {});
  await drain.close();
});

describe("notifier — channel constant", () => {
  it("exports the legacy channel name for backward compatibility", () => {
    expect(NOTIFY_CHANNEL).toBe("vizshift_jobs");
  });
});

describe("subscribeToJobs / waitForJob / notifyJobAvailable", () => {
  it("returns an object with waitForJob and close functions", async () => {
    const n = await subscribeToJobs();
    try {
      expect(typeof n.waitForJob).toBe("function");
      expect(typeof n.close).toBe("function");
    } finally {
      await n.close();
    }
  });

  it("waitForJob resolves 'notified' when notifyJobAvailable fires", async () => {
    const n = await subscribeToJobs();
    try {
      const p = n.waitForJob(1000);
      // Fire the wakeup on a microtask so the waiter is already parked.
      setImmediate(() => {
        void notifyJobAvailable();
      });
      await expect(p).resolves.toBe("notified");
    } finally {
      await n.close();
    }
  });

  it("waitForJob resolves 'timeout' when no wakeup arrives", async () => {
    const n = await subscribeToJobs();
    try {
      await expect(n.waitForJob(20)).resolves.toBe("timeout");
    } finally {
      await n.close();
    }
  });

  it("a wakeup fired between waits is not lost", async () => {
    const n = await subscribeToJobs();
    try {
      // Fire when there are no waiters parked yet.
      await notifyJobAvailable();
      // The very next waitForJob should resolve immediately.
      await expect(n.waitForJob(1000)).resolves.toBe("notified");
    } finally {
      await n.close();
    }
  });

  it("close() is idempotent and unblocks any in-flight waiter", async () => {
    const n = await subscribeToJobs();
    const p = n.waitForJob(5000);
    await n.close();
    // close() resolves in-flight waiters as 'notified' so the worker loop
    // re-checks the queue (and exits cleanly on shutdown).
    await expect(p).resolves.toMatch(/notified|timeout/);
    // Second close is a no-op.
    await expect(n.close()).resolves.toBeUndefined();
  });

  it("waitForJob on a closed notifier returns 'timeout' without hanging", async () => {
    const n = await subscribeToJobs();
    await n.close();
    await expect(n.waitForJob(5000)).resolves.toBe("timeout");
  });

  it("notifyJobAvailable wakes multiple concurrent waiters", async () => {
    const a = await subscribeToJobs();
    const b = await subscribeToJobs();
    try {
      const pa = a.waitForJob(1000);
      const pb = b.waitForJob(1000);
      setImmediate(() => {
        void notifyJobAvailable();
      });
      const [ra, rb] = await Promise.all([pa, pb]);
      expect(ra).toBe("notified");
      expect(rb).toBe("notified");
    } finally {
      await a.close();
      await b.close();
    }
  });
});
