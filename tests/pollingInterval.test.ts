import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { pollingInterval, __resetPollingState, __evictPollingState } from "@/lib/queryClient";

type FakeState = { status: "success" | "error" | "pending"; errorUpdateCount: number };
function makeQuery(hash: string, state: FakeState) {
  return { queryHash: hash, state } as any;
}

describe("pollingInterval (F-04 resilient polling)", () => {
  beforeEach(() => {
    __resetPollingState();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the base interval while healthy", () => {
    const cb = pollingInterval(3000);
    const q = makeQuery("healthy", { status: "success", errorUpdateCount: 0 });
    expect(cb(q)).toBe(3000);
    expect(cb(q)).toBe(3000);
  });

  it("escalates with exponential backoff on consecutive failures", () => {
    // Math.random() => 1 makes the jitter factor exactly 1.0 (= target).
    vi.spyOn(Math, "random").mockReturnValue(1);
    const cb = pollingInterval(1000);
    const q = makeQuery("backoff", { status: "error", errorUpdateCount: 1 });
    expect(cb(q)).toBe(2000); // 1000 * 2^1
    q.state.errorUpdateCount = 2;
    expect(cb(q)).toBe(4000); // 1000 * 2^2
    q.state.errorUpdateCount = 3;
    expect(cb(q)).toBe(8000); // 1000 * 2^3
  });

  it("relaxes to the capped 60s heartbeat after the relax threshold", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const cb = pollingInterval(1000);
    const q = makeQuery("relax", { status: "error", errorUpdateCount: 0 });
    for (let i = 1; i <= 4; i++) {
      q.state.errorUpdateCount = i;
      cb(q);
    }
    q.state.errorUpdateCount = 5; // 5th consecutive failure
    expect(cb(q)).toBe(60_000);
  });

  it("caps the interval at 60s even before the relax threshold", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    // base 20s: 20s*2^3 = 160s would exceed the cap on the 3rd failure.
    const cb = pollingInterval(20_000);
    const q = makeQuery("cap", { status: "error", errorUpdateCount: 1 });
    expect(cb(q)).toBe(40_000); // 20s * 2^1
    q.state.errorUpdateCount = 2;
    expect(cb(q)).toBe(60_000); // 20s * 2^2 = 80s -> capped
  });

  it("applies jitter within the top half of the window (0.5x on random()=0)", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const cb = pollingInterval(1000);
    const q = makeQuery("jitter", { status: "error", errorUpdateCount: 1 });
    expect(cb(q)).toBe(1000); // target 2000 * 0.5
  });

  it("resets to the base interval when the query recovers", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const cb = pollingInterval(2000);
    const q = makeQuery("recover", { status: "error", errorUpdateCount: 1 });
    expect(cb(q)).toBe(4000);
    q.state.errorUpdateCount = 2;
    expect(cb(q)).toBe(8000);
    // recovery snaps back to base
    q.state.status = "success";
    expect(cb(q)).toBe(2000);
    // a fresh failure starts counting from 1 again
    q.state.status = "error";
    q.state.errorUpdateCount = 3;
    expect(cb(q)).toBe(4000);
  });

  it("counts each failure once even if the callback runs repeatedly", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const cb = pollingInterval(1000);
    const q = makeQuery("dedupe", { status: "error", errorUpdateCount: 1 });
    expect(cb(q)).toBe(2000);
    // Same error (errorUpdateCount unchanged) => no further escalation.
    expect(cb(q)).toBe(2000);
    expect(cb(q)).toBe(2000);
  });

  it("counts a failure present on first observation (sentinel seed)", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const cb = pollingInterval(1000);
    // Query is already in error with errorUpdateCount=1 on the very first call.
    const q = makeQuery("first-error", { status: "error", errorUpdateCount: 1 });
    expect(cb(q)).toBe(2000); // counted as the 1st failure, not skipped
  });

  it("evicts a query's failure state so it restarts from base after removal", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const cb = pollingInterval(1000);
    const q = makeQuery("evictable", { status: "error", errorUpdateCount: 1 });
    expect(cb(q)).toBe(2000);
    q.state.errorUpdateCount = 2;
    expect(cb(q)).toBe(4000);
    // Query removed from cache (unmounted + gcTime elapsed): drop its entry.
    __evictPollingState("evictable");
    // A fresh observation seeds a new entry and counts from 1 again.
    q.state.errorUpdateCount = 3;
    expect(cb(q)).toBe(2000);
  });

  it("tracks distinct queries independently by hash", () => {
    vi.spyOn(Math, "random").mockReturnValue(1);
    const cbA = pollingInterval(1000);
    const cbB = pollingInterval(1000);
    const qa = makeQuery("A", { status: "error", errorUpdateCount: 1 });
    const qb = makeQuery("B", { status: "success", errorUpdateCount: 0 });
    expect(cbA(qa)).toBe(2000); // A is failing
    expect(cbB(qb)).toBe(1000); // B is healthy, unaffected by A
  });
});
