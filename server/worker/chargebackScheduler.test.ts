/**
 * Chargeback scheduler unit tests — Task #136.
 *
 * Covers the trigger predicate + the prior-period computation. The
 * end-to-end emit-to-disk path is deferred to manual QA; it requires
 * a populated `metering_events` table.
 */
import { describe, it, expect } from "vitest";
import { _internal } from "./chargebackScheduler";

describe("chargebackScheduler.shouldEmitNow", () => {
  it("returns true on the 1st at 02:00 UTC", () => {
    expect(_internal.shouldEmitNow(new Date(Date.UTC(2026, 4, 1, 2, 30)))).toBe(true);
    expect(_internal.shouldEmitNow(new Date(Date.UTC(2026, 4, 1, 2, 0)))).toBe(true);
  });

  it("returns false off the 1st", () => {
    expect(_internal.shouldEmitNow(new Date(Date.UTC(2026, 4, 2, 2, 30)))).toBe(false);
    expect(_internal.shouldEmitNow(new Date(Date.UTC(2026, 4, 15, 2, 30)))).toBe(false);
  });

  it("returns false outside the 02:00 hour", () => {
    expect(_internal.shouldEmitNow(new Date(Date.UTC(2026, 4, 1, 3, 0)))).toBe(false);
    expect(_internal.shouldEmitNow(new Date(Date.UTC(2026, 4, 1, 1, 59)))).toBe(false);
  });
});

describe("chargebackScheduler.shouldCatchUpOnStartup (review-fix)", () => {
  it("true on day 1 at hour >= 2 (covers restart in/after the emit window)", () => {
    expect(_internal.shouldCatchUpOnStartup(new Date(Date.UTC(2026, 4, 1, 2, 0)))).toBe(true);
    expect(_internal.shouldCatchUpOnStartup(new Date(Date.UTC(2026, 4, 1, 5, 30)))).toBe(true);
    expect(_internal.shouldCatchUpOnStartup(new Date(Date.UTC(2026, 4, 1, 23, 59)))).toBe(true);
  });
  it("false before 02:00 UTC on day 1 (would race with the regular window)", () => {
    expect(_internal.shouldCatchUpOnStartup(new Date(Date.UTC(2026, 4, 1, 1, 59)))).toBe(false);
    expect(_internal.shouldCatchUpOnStartup(new Date(Date.UTC(2026, 4, 1, 0, 0)))).toBe(false);
  });
  it("false off day 1", () => {
    expect(_internal.shouldCatchUpOnStartup(new Date(Date.UTC(2026, 4, 2, 5, 0)))).toBe(false);
    expect(_internal.shouldCatchUpOnStartup(new Date(Date.UTC(2026, 4, 15, 12, 0)))).toBe(false);
  });
});

describe("chargebackScheduler.priorPeriod", () => {
  it("returns a YYYY-MM string", () => {
    expect(_internal.priorPeriod()).toMatch(/^\d{4}-\d{2}$/);
  });
});

describe("chargebackScheduler.chargebackRoot", () => {
  it("respects STORAGE_DIR env", () => {
    const original = process.env.STORAGE_DIR;
    process.env.STORAGE_DIR = "/tmp/foo";
    try {
      expect(_internal.chargebackRoot()).toBe("/tmp/foo/chargeback");
    } finally {
      if (original === undefined) delete process.env.STORAGE_DIR;
      else process.env.STORAGE_DIR = original;
    }
  });
});
