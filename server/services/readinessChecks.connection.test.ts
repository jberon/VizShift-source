/**
 * connection-readiness Go-Live check (Task #399).
 *
 * The check is advisory by construction (severity "operational" — blocking
 * counts only critical non-pass). These tests pin the tri-state → status
 * mapping, the staleness warning, and the never-swept / empty-registry
 * manual states.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// readinessChecks pulls storage/db at module scope for other checks; keep
// those seams inert exactly like readinessChecks.depAudit.test.ts does.
vi.mock("../storage", () => ({
  storage: {
    getAppSetting: vi.fn(async () => null),
    getLatestMeasureFidelityAggregate: vi.fn(async () => null),
  },
}));
vi.mock("../db.mssql", () => ({ db: {} }));

const getLastSweepMock = vi.hoisted(() => vi.fn());
vi.mock("./connectionReadinessStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./connectionReadinessStore")>();
  return { ...actual, getLastConnectionSweep: () => getLastSweepMock() };
});

import { getCheck, evaluateCheck } from "./readinessChecks";

function sweepWith(
  totals: { total: number; verified: number; unverified: number; failed: number },
  sweptAt = new Date().toISOString(),
) {
  return { sweptAt, trigger: "manual", runBy: "admin", totals, rows: [] };
}

const check = getCheck("connection-readiness")!;

beforeEach(() => {
  getLastSweepMock.mockReset();
});

describe("connection-readiness check", () => {
  it("is registered as an operational (non-blocking) Data check", () => {
    expect(check).toBeTruthy();
    expect(check.category).toBe("Data");
    expect(check.severity).toBe("operational");
  });

  it("never swept → manual with pointer to the sweep surfaces", async () => {
    getLastSweepMock.mockResolvedValue(null);
    const r = await evaluateCheck(check);
    expect(r.status).toBe("manual");
    expect(r.detail).toContain("No connection sweep recorded yet");
  });

  it("empty registry → manual, not a fake pass", async () => {
    getLastSweepMock.mockResolvedValue(sweepWith({ total: 0, verified: 0, unverified: 0, failed: 0 }));
    const r = await evaluateCheck(check);
    expect(r.status).toBe("manual");
    expect(r.detail).toContain("Registry is empty");
  });

  it("failures dominate: warn with full counts in the five-word vocabulary", async () => {
    getLastSweepMock.mockResolvedValue(sweepWith({ total: 5, verified: 2, unverified: 1, failed: 2 }));
    const r = await evaluateCheck(check);
    expect(r.status).toBe("warn");
    expect(r.detail).toContain("2 of 5 connections failed");
    expect(r.detail).toContain("2 signed in");
    expect(r.detail).toContain("1 reachable only or not supported");
  });

  it("reachable-only rows warn with the upgrade hint — never summed into signed in", async () => {
    getLastSweepMock.mockResolvedValue(sweepWith({ total: 4, verified: 3, unverified: 1, failed: 0 }));
    const r = await evaluateCheck(check);
    expect(r.status).toBe("warn");
    expect(r.detail).toContain("3 of 4 connections signed in");
    expect(r.detail).toContain("1 reachable only or not supported");
    expect(r.detail).toContain("probe credentials");
  });

  it("all verified but stale sweep warns for freshness", async () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000).toISOString();
    getLastSweepMock.mockResolvedValue(
      sweepWith({ total: 3, verified: 3, unverified: 0, failed: 0 }, tenDaysAgo),
    );
    const r = await evaluateCheck(check);
    expect(r.status).toBe("warn");
    expect(r.detail).toContain("10 days old");
  });

  it("all signed in and fresh → pass", async () => {
    getLastSweepMock.mockResolvedValue(sweepWith({ total: 3, verified: 3, unverified: 0, failed: 0 }));
    const r = await evaluateCheck(check);
    expect(r.status).toBe("pass");
    expect(r.detail).toContain("All 3 connections signed in");
  });

  it("store throwing is contained by evaluateCheck (warn, never crash)", async () => {
    getLastSweepMock.mockRejectedValue(new Error("sqlite locked"));
    const r = await evaluateCheck(check);
    expect(r.status).toBe("warn");
  });
});
