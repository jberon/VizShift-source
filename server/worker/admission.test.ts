/**
 * Task #294 — ByteBudgetSemaphore invariants.
 *
 * The whole point of admission control is a hard cap on cumulative
 * in-flight parse bytes, so these tests assert the invariant directly on
 * the semaphore's byte accounting (RSS assertions are GC/allocator-
 * dependent and flaky in CI — bytes-consumed accounting is the stable
 * proxy).
 */
import { describe, it, expect } from "vitest";
import { ByteBudgetSemaphore, AdmissionWaitCeilingError } from "./admission";
import { isTransientError } from "./transientErrors";

/** Let queued microtasks / resolved promises settle. */
async function tick(times = 3): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

/** Track whether a promise has settled without awaiting it. */
function probe<T>(p: Promise<T>): { settled: () => boolean; promise: Promise<T> } {
  let done = false;
  const wrapped = p.then((v) => {
    done = true;
    return v;
  });
  return { settled: () => done, promise: wrapped };
}

describe("ByteBudgetSemaphore", () => {
  it("admits immediately while cumulative bytes fit the budget", async () => {
    const sem = new ByteBudgetSemaphore(1000);
    const r1 = await sem.acquire(400);
    const r2 = await sem.acquire(600);
    expect(sem.inFlightBytes).toBe(1000);
    r1();
    r2();
    expect(sem.inFlightBytes).toBe(0);
  });

  it("never lets in-flight bytes exceed the budget", async () => {
    const sem = new ByteBudgetSemaphore(1000);
    const r1 = await sem.acquire(600);
    const p2 = probe(sem.acquire(600));
    await tick();
    expect(p2.settled()).toBe(false);
    expect(sem.inFlightBytes).toBe(600);
    expect(sem.queueDepth).toBe(1);
    r1();
    await tick();
    expect(p2.settled()).toBe(true);
    expect(sem.inFlightBytes).toBe(600);
    (await p2.promise)();
    expect(sem.inFlightBytes).toBe(0);
  });

  it("is strictly FIFO — a large head waiter is not starved by smaller followers", async () => {
    const sem = new ByteBudgetSemaphore(100);
    const r1 = await sem.acquire(80);
    const big = probe(sem.acquire(90));
    const small = probe(sem.acquire(20));
    await tick();
    // 20 would fit next to 80, but it must NOT jump the 90 at the head.
    expect(big.settled()).toBe(false);
    expect(small.settled()).toBe(false);
    expect(sem.inFlightBytes).toBe(80);
    r1();
    await tick();
    expect(big.settled()).toBe(true);
    expect(small.settled()).toBe(false); // 90 + 20 > 100
    (await big.promise)();
    await tick();
    expect(small.settled()).toBe(true);
    (await small.promise)();
    expect(sem.inFlightBytes).toBe(0);
  });

  it("clamps an oversize request to the budget so it can run alone instead of deadlocking", async () => {
    const sem = new ByteBudgetSemaphore(100);
    const rBig = await sem.acquire(5000); // > budget: clamped to 100
    expect(sem.inFlightBytes).toBe(100);
    const follower = probe(sem.acquire(1));
    await tick();
    expect(follower.settled()).toBe(false); // oversize job runs ALONE
    rBig();
    await tick();
    expect(follower.settled()).toBe(true);
    (await follower.promise)();
    expect(sem.inFlightBytes).toBe(0);
  });

  it("release is idempotent — double release cannot free bytes twice", async () => {
    const sem = new ByteBudgetSemaphore(100);
    const r1 = await sem.acquire(60);
    const r2 = await sem.acquire(40);
    r1();
    r1(); // second call must be a no-op
    expect(sem.inFlightBytes).toBe(40);
    r2();
    expect(sem.inFlightBytes).toBe(0);
  });

  it("releases budget when the guarded section throws (finally pattern)", async () => {
    const sem = new ByteBudgetSemaphore(100);
    const run = async () => {
      const release = await sem.acquire(100);
      try {
        throw new Error("parse exploded");
      } finally {
        release();
      }
    };
    await expect(run()).rejects.toThrow("parse exploded");
    expect(sem.inFlightBytes).toBe(0);
    // Budget is fully available again.
    const r = await sem.acquire(100);
    r();
  });

  it("treats budget <= 0 as disabled (acquire is a no-op)", async () => {
    const sem = new ByteBudgetSemaphore(0);
    const r1 = await sem.acquire(10_000_000);
    const r2 = await sem.acquire(10_000_000);
    expect(sem.inFlightBytes).toBe(0);
    r1();
    r2();
    expect(sem.inFlightBytes).toBe(0);
  });

  it("normalizes garbage byte counts to zero-cost instead of corrupting accounting", async () => {
    const sem = new ByteBudgetSemaphore(100);
    const rNaN = await sem.acquire(Number.NaN);
    const rNeg = await sem.acquire(-500);
    expect(sem.inFlightBytes).toBe(0);
    rNaN();
    rNeg();
    expect(sem.inFlightBytes).toBe(0);
  });
});

// Task #553 — admission-wait ceiling. A waiter starved past the ceiling
// must fail out of the queue WITHOUT wedging the jobs behind it, and the
// error must classify PERMANENT so the auto-retry path can't bounce the
// job straight back into the same starved queue.
describe("admission-wait ceiling (Task #553)", () => {
  it("rejects a starved head waiter and DRAINS the queue behind it", async () => {
    const sem = new ByteBudgetSemaphore(100);
    const hold = await sem.acquire(90);
    // Head waiter can never fit behind the 90 while it holds; followers
    // (10 ≤ remaining budget) are blocked ONLY by FIFO order.
    // Generous ceiling: the pre-rejection FIFO assertion below runs on
    // microtask ticks and must never race a too-tight timer under CI load.
    const starved = sem.acquire(80, { maxWaitMs: 250 });
    const follower = probe(sem.acquire(10, { maxWaitMs: 10_000 }));
    await tick();
    expect(follower.settled()).toBe(false); // strict FIFO behind the 80
    await expect(starved).rejects.toBeInstanceOf(AdmissionWaitCeilingError);
    await tick();
    // Removing the ceilinged head let the follower in (90 + 10 = 100).
    expect(follower.settled()).toBe(true);
    expect(sem.queueDepth).toBe(0);
    (await follower.promise)();
    hold();
    // A ceilinged waiter never held budget — accounting stays exact.
    expect(sem.inFlightBytes).toBe(0);
  });

  it("names the knob in the error and never uses transient phrasing", async () => {
    const sem = new ByteBudgetSemaphore(100);
    const hold = await sem.acquire(100);
    try {
      await expect(sem.acquire(50, { maxWaitMs: 20 })).rejects.toThrow(
        /ADMISSION_WAIT_CEILING_MS/,
      );
    } finally {
      hold();
    }
  });

  it("classifies as PERMANENT for the auto-retry path", () => {
    const err = new AdmissionWaitCeilingError(60 * 60_000, 45 * 60_000);
    expect(isTransientError(err)).toBe(false);
  });

  it("does not fire after admission — the ceiling only covers the wait", async () => {
    const sem = new ByteBudgetSemaphore(100);
    const release = await sem.acquire(60, { maxWaitMs: 20 });
    // Let the ceiling window pass while ADMITTED; no phantom removal/reject.
    await new Promise((res) => setTimeout(res, 50));
    expect(sem.inFlightBytes).toBe(60);
    expect(sem.queueDepth).toBe(0);
    release();
    expect(sem.inFlightBytes).toBe(0);
  });

  it("waits indefinitely when no ceiling is given (legacy behavior)", async () => {
    const sem = new ByteBudgetSemaphore(100);
    const r1 = await sem.acquire(100);
    const waiter = probe(sem.acquire(50));
    await new Promise((res) => setTimeout(res, 50));
    expect(waiter.settled()).toBe(false);
    r1();
    await tick();
    expect(waiter.settled()).toBe(true);
    (await waiter.promise)();
    expect(sem.inFlightBytes).toBe(0);
  });

  it("removes an aborted waiter without releasing capacity held by another attempt", async () => {
    const sem = new ByteBudgetSemaphore(100);
    const hold = await sem.acquire(100);
    const controller = new AbortController();
    const waiting = sem.acquire(80, { signal: controller.signal });
    expect(sem.queueDepth).toBe(1);
    controller.abort(new Error("lease lost"));
    await expect(waiting).rejects.toThrow("lease lost");
    expect(sem.queueDepth).toBe(0);
    expect(sem.inFlightBytes).toBe(100);
    hold();
    expect(sem.inFlightBytes).toBe(0);
  });
});
