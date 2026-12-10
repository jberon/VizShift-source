/**
 * Task #129 — sidecar fail-closed unit tests.
 *
 * Pure helper module — no DB, no I/O. Covers:
 *   1. parseBoolEnv (true / false / unset / garbage / casing)
 *   2. resolveSidecarFailCloseConfig (env defaults + explicit override
 *      + threshold env override)
 *   3. computeFleetDown (disabled / lastClaim recent / lastClaim old /
 *      null lastClaim with idle queue / null lastClaim with old backlog)
 *   4. evaluateSidecarFleets (per-fleet rollup + anyDown + downFleets)
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  SIDECAR_FLEET_DOWN_MS_DEFAULT,
  computeFleetDown,
  computeFleetDownForAlert,
  evaluateSidecarFleets,
  isSidecarFailClosed,
  parseBoolEnv,
  resolveSidecarFailCloseConfig,
} from "../sidecarFailClose";
import type { SidecarStatusSnapshot } from "../../storage/sidecarStatus";

const NOW = 1_700_000_000_000;

function fleet(overrides: Partial<{
  enabled: boolean;
  queueDepth: number;
  oldestPendingAgeMs: number | null;
  lastClaimAt: Date | null;
}> = {}) {
  return {
    enabled: true,
    queueDepth: 0,
    oldestPendingAgeMs: null,
    lastClaimAt: null,
    ...overrides,
  };
}

afterEach(() => {
  delete process.env.SIDECAR_FAIL_CLOSED;
  delete process.env.SIDECAR_FLEET_DOWN_MS;
  delete process.env.NODE_ENV;
});

describe("parseBoolEnv", () => {
  it("recognizes truthy tokens (case-insensitive)", () => {
    for (const t of ["1", "true", "TRUE", "yes", "On"]) {
      expect(parseBoolEnv(t)).toBe(true);
    }
  });
  it("recognizes falsy tokens", () => {
    for (const t of ["0", "false", "no", "OFF"]) {
      expect(parseBoolEnv(t)).toBe(false);
    }
  });
  it("returns null for unset / empty / garbage", () => {
    expect(parseBoolEnv(undefined)).toBeNull();
    expect(parseBoolEnv("")).toBeNull();
    expect(parseBoolEnv("   ")).toBeNull();
    expect(parseBoolEnv("maybe")).toBeNull();
  });
});

describe("resolveSidecarFailCloseConfig", () => {
  it("defaults to true in production", () => {
    expect(resolveSidecarFailCloseConfig({ NODE_ENV: "production" }).failClosed).toBe(true);
  });
  it("defaults to false outside production", () => {
    expect(resolveSidecarFailCloseConfig({ NODE_ENV: "development" }).failClosed).toBe(false);
    expect(resolveSidecarFailCloseConfig({}).failClosed).toBe(false);
  });
  it("explicit env wins over defaults (both directions)", () => {
    expect(
      resolveSidecarFailCloseConfig({ NODE_ENV: "production", SIDECAR_FAIL_CLOSED: "false" })
        .failClosed,
    ).toBe(false);
    expect(
      resolveSidecarFailCloseConfig({ NODE_ENV: "development", SIDECAR_FAIL_CLOSED: "true" })
        .failClosed,
    ).toBe(true);
  });
  it("uses default threshold when env unset", () => {
    expect(resolveSidecarFailCloseConfig({}).downThresholdMs).toBe(SIDECAR_FLEET_DOWN_MS_DEFAULT);
  });
  it("honors valid SIDECAR_FLEET_DOWN_MS override", () => {
    expect(
      resolveSidecarFailCloseConfig({ SIDECAR_FLEET_DOWN_MS: "60000" }).downThresholdMs,
    ).toBe(60_000);
  });
  it("falls back to default for non-positive / non-numeric override", () => {
    expect(
      resolveSidecarFailCloseConfig({ SIDECAR_FLEET_DOWN_MS: "0" }).downThresholdMs,
    ).toBe(SIDECAR_FLEET_DOWN_MS_DEFAULT);
    expect(
      resolveSidecarFailCloseConfig({ SIDECAR_FLEET_DOWN_MS: "garbage" }).downThresholdMs,
    ).toBe(SIDECAR_FLEET_DOWN_MS_DEFAULT);
  });
  it("isSidecarFailClosed convenience reads process.env", () => {
    process.env.NODE_ENV = "production";
    expect(isSidecarFailClosed()).toBe(true);
  });
});

describe("computeFleetDown", () => {
  const T = 5 * 60 * 1000;
  it("returns false when fleet is disabled (regardless of staleness)", () => {
    expect(
      computeFleetDown(
        fleet({ enabled: false, lastClaimAt: new Date(NOW - 24 * 60 * 60 * 1000) }),
        T,
        NOW,
      ),
    ).toBe(false);
  });
  it("returns false when lastClaim is recent", () => {
    expect(
      computeFleetDown(fleet({ lastClaimAt: new Date(NOW - 60 * 1000) }), T, NOW),
    ).toBe(false);
  });
  it("(worker view) returns true when lastClaim is older than threshold (regardless of backlog)", () => {
    expect(
      computeFleetDown(
        fleet({ lastClaimAt: new Date(NOW - 10 * 60 * 1000) }),
        T,
        NOW,
      ),
    ).toBe(true);
  });
  it("returns false when never-claimed AND queue is idle", () => {
    expect(computeFleetDown(fleet({ queueDepth: 0, oldestPendingAgeMs: null }), T, NOW)).toBe(false);
  });
  it("returns true when never-claimed AND backlog older than threshold", () => {
    expect(
      computeFleetDown(
        fleet({ queueDepth: 3, oldestPendingAgeMs: 10 * 60 * 1000 }),
        T,
        NOW,
      ),
    ).toBe(true);
  });
  it("returns false when never-claimed AND backlog younger than threshold", () => {
    expect(
      computeFleetDown(
        fleet({ queueDepth: 3, oldestPendingAgeMs: 2 * 60 * 1000 }),
        T,
        NOW,
      ),
    ).toBe(false);
  });
});

describe("evaluateSidecarFleets", () => {
  const T = 5 * 60 * 1000;
  const baseSnapshot = (): SidecarStatusSnapshot => ({
    pbixPostprocess: {
      enabled: true,
      queueDepth: 0,
      inFlight: 0,
      activeWorkers: 0,
      lastClaimAt: new Date(NOW - 60 * 1000),
      oldestPendingAgeMs: null,
      stale: false,
    },
    visualFidelity: {
      enabled: true,
      queueDepth: 0,
      inFlight: 0,
      activeWorkers: 0,
      lastClaimAt: new Date(NOW - 60 * 1000),
      oldestPendingAgeMs: null,
      stale: false,
    },
    thresholds: { warnMs: 0, pageMs: 0 },
  });

  it("reports anyDown=false when both fleets healthy", () => {
    const v = evaluateSidecarFleets(baseSnapshot(), T, NOW);
    expect(v.anyDown).toBe(false);
    expect(v.downFleets).toEqual([]);
  });
  it("flags pbix only when only pbix is stale (worker view)", () => {
    const s = baseSnapshot();
    s.pbixPostprocess.lastClaimAt = new Date(NOW - 10 * 60 * 1000);
    const v = evaluateSidecarFleets(s, T, NOW);
    expect(v.pbixPostprocessDown).toBe(true);
    expect(v.visualFidelityDown).toBe(false);
    expect(v.downFleets).toEqual(["pbix_postprocess"]);
    expect(v.anyDown).toBe(true);
  });
  it("flags both when both are stale (worker view)", () => {
    const s = baseSnapshot();
    s.pbixPostprocess.lastClaimAt = new Date(NOW - 10 * 60 * 1000);
    s.visualFidelity.lastClaimAt = new Date(NOW - 10 * 60 * 1000);
    const v = evaluateSidecarFleets(s, T, NOW);
    expect(v.downFleets).toEqual(["pbix_postprocess", "visual_fidelity"]);
    expect(v.anyDown).toBe(true);
  });
  it("ignores disabled fleets even when 'stale'", () => {
    const s = baseSnapshot();
    s.pbixPostprocess.enabled = false;
    s.pbixPostprocess.lastClaimAt = new Date(NOW - 24 * 60 * 60 * 1000);
    const v = evaluateSidecarFleets(s, T, NOW);
    expect(v.anyDown).toBe(false);
  });
});

describe("computeFleetDownForAlert (deprecated alias)", () => {
  it("is exported for backwards compatibility but mirrors computeFleetDown", () => {
    const f = fleet({ lastClaimAt: new Date(NOW - 10 * 60 * 1000) });
    expect(computeFleetDownForAlert(f, 5 * 60 * 1000, NOW)).toBe(
      computeFleetDown(f, 5 * 60 * 1000, NOW),
    );
  });
});
