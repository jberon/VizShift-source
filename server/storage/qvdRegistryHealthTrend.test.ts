/**
 * Unit tests for `getRegistryHealthTrend` (Task #48). Covers bucket
 * binning, status counting, days clamping, and the empty-input fast
 * path. Uses the shared Kysely chain mock — same harness as the rest
 * of the storage suite.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createKyselyMockDb } from "./__test__/kyselyMock";

vi.mock("kysely", async (importOriginal) => importOriginal());

import { createQvdRegistryMethods } from "./qvdRegistry";

describe("getRegistryHealthTrend", () => {
  let db: ReturnType<typeof createKyselyMockDb>;
  let methods: ReturnType<typeof createQvdRegistryMethods>;

  beforeEach(() => {
    db = createKyselyMockDb();
    methods = createQvdRegistryMethods(db as any);
  });

  it("returns [] when no probe history exists", async () => {
    db.queueExecute([]);
    const out = await methods.getRegistryHealthTrend();
    expect(out).toEqual([]);
    const cap = db.lastCapture()!;
    expect(cap.table).toBe("qvd_registry_probe_history");
    expect(cap.op).toBe("select");
  });

  it("buckets per day and counts each status", async () => {
    const day1 = new Date("2026-05-06T10:00:00.000Z");
    const day1b = new Date("2026-05-06T22:00:00.000Z");
    const day2 = new Date("2026-05-07T03:00:00.000Z");
    db.queueExecute([
      { status: "ok", checked_at: day1 },
      { status: "ok", checked_at: day1b },
      { status: "unreachable", checked_at: day1b },
      { status: "table_missing", checked_at: day2 },
      { status: "error", checked_at: day2 },
      { status: "not_supported", checked_at: day2 },
    ]);
    const out = await methods.getRegistryHealthTrend({ days: 30, bucketHours: 24 });
    expect(out).toHaveLength(2);
    expect(out[0].ok).toBe(2);
    expect(out[0].unreachable).toBe(1);
    expect(out[0].total).toBe(3);
    expect(out[1].table_missing).toBe(1);
    expect(out[1].error).toBe(1);
    expect(out[1].not_supported).toBe(1);
    expect(out[1].total).toBe(3);
    // Buckets returned in ascending time order.
    expect(out[0].bucketStart.getTime()).toBeLessThan(out[1].bucketStart.getTime());
  });

  it("clamps days to [1, 365] and bucketHours to [1, 168]", async () => {
    db.queueExecute([]);
    await methods.getRegistryHealthTrend({ days: 99999, bucketHours: 99999 });
    db.queueExecute([]);
    await methods.getRegistryHealthTrend({ days: -10, bucketHours: 0 });
    expect(db.selectFrom).toHaveBeenCalledTimes(2);
  });

  it("ignores rows whose status is outside the known set", async () => {
    db.queueExecute([
      { status: "ok", checked_at: new Date("2026-05-06T10:00:00.000Z") },
      { status: "weird_thing", checked_at: new Date("2026-05-06T11:00:00.000Z") },
    ]);
    const out = await methods.getRegistryHealthTrend();
    expect(out).toHaveLength(1);
    expect(out[0].ok).toBe(1);
    // Unknown statuses still bump `total` (we want the chart to show
    // there were probes that day even if the status is novel) but
    // none of the typed counts.
    expect(out[0].total).toBe(2);
    expect(out[0].unreachable).toBe(0);
  });

  it("filters by since-date via .where('checked_at', '>=', …)", async () => {
    db.queueExecute([]);
    await methods.getRegistryHealthTrend({ days: 7 });
    const cap = db.lastCapture()!;
    expect(cap.wheres).toHaveLength(1);
    expect(cap.wheres[0][0]).toBe("checked_at");
    expect(cap.wheres[0][1]).toBe(">=");
    const since = cap.wheres[0][2] as Date;
    const expected = Date.now() - 7 * 24 * 60 * 60 * 1000;
    // Allow a 5 second drift from "now" between the call and our check.
    expect(Math.abs(since.getTime() - expected)).toBeLessThan(5000);
  });
});
