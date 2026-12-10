/**
 * dependency-audit readiness check.
 *
 * G11's "0 critical / 0 high" claim drifted out of truth twice on an idle
 * tree (advisories publish between pushes; the CI gate only ran on push),
 * so Go-Live Readiness now measures it live. These tests cover the pure
 * evaluator and the registration; the npm-spawn path is deliberately
 * guarded off under the test runner (asserted below) so suites that run
 * every autoDetect stay fast and offline-safe.
 */
import { describe, it, expect } from "vitest";
import { vi } from "vitest";
import { getCheck, evaluateDependencyAudit } from "./readinessChecks";

// checkDependencyAudit dynamically imports node:child_process; intercept
// execFile so the air-gap caching test below can simulate an offline box
// without ever spawning a real process. Everything else passes through.
const execFileMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, execFile: execFileMock };
});

// readinessChecks pulls storage/db at module scope for other checks; keep
// those seams inert here exactly like readinessChecks.test.ts does.
vi.mock("../storage", () => ({
  storage: {
    getAppSetting: vi.fn(async () => null),
    getLatestMeasureFidelityAggregate: vi.fn(async () => null),
  },
}));
vi.mock("../db.mssql", () => ({ db: {} }));

const AT = "2026-08-04T12:00:00.000Z";

function auditJson(v: Partial<Record<string, number>>) {
  return { metadata: { vulnerabilities: { critical: 0, high: 0, moderate: 0, low: 0, ...v } } };
}

describe("evaluateDependencyAudit", () => {
  it("passes on a clean production tree and stamps the measurement time", () => {
    const r = evaluateDependencyAudit(auditJson({}), AT);
    expect(r.status).toBe("pass");
    expect(r.detail).toContain("0 critical / 0 high");
    expect(r.detail).toContain(AT);
  });

  it("passes with moderates/lows present (G11 gates only critical/high) but discloses them", () => {
    const r = evaluateDependencyAudit(auditJson({ moderate: 3, low: 1 }), AT);
    expect(r.status).toBe("pass");
    expect(r.detail).toContain("3 moderate");
    expect(r.detail).toContain("1 low");
  });

  it("fails when critical or high vulnerabilities exist", () => {
    const r = evaluateDependencyAudit(auditJson({ critical: 1, high: 2 }), AT);
    expect(r.status).toBe("fail");
    expect(r.detail).toContain("1 critical / 2 high");
    expect(r.detail).toContain("G11");
  });

  it("returns manual (never a fabricated pass) on malformed audit output", () => {
    expect(evaluateDependencyAudit(null, AT).status).toBe("manual");
    expect(evaluateDependencyAudit({}, AT).status).toBe("manual");
    expect(evaluateDependencyAudit({ metadata: {} }, AT).status).toBe("manual");
  });
});

describe("dependency-audit check registration", () => {
  it("is registered as a critical Security check", () => {
    const check = getCheck("dependency-audit");
    expect(check).toBeDefined();
    expect(check!.severity).toBe("critical");
    expect(check!.category).toBe("Security");
    expect(check!.docHref).toBe("/docs/security.md");
  });

  it("refuses to spawn npm under the test runner and says so honestly", async () => {
    const check = getCheck("dependency-audit")!;
    const r = await check.autoDetect();
    expect(r.status).toBe("manual");
    expect(r.detail).toMatch(/test runner/i);
  });
});

describe("air-gapped failure caching (architect regression)", () => {
  it("caches a failed audit for the TTL and coalesces concurrent misses — one spawn total", async () => {
    // Drop the test-runner guard so the real spawn path runs (against the
    // execFile mock above — no actual npm process).
    vi.stubEnv("VITEST", "");
    vi.stubEnv("NODE_ENV", "development");
    execFileMock.mockImplementation(
      (_cmd: unknown, _args: unknown, _opts: unknown, cb: (err: Error, out: string) => void) => {
        cb(new Error("getaddrinfo ENOTFOUND registry.npmjs.org"), "");
      },
    );
    try {
      const check = getCheck("dependency-audit")!;
      // Two concurrent misses must share one in-flight measurement…
      const [a, b] = await Promise.all([check.autoDetect(), check.autoDetect()]);
      expect(a.status).toBe("manual");
      expect(a.detail).toMatch(/Could not run npm audit here/i);
      expect(b).toEqual(a);
      // …and a later call must hit the cached failure, not re-spawn: an
      // offline box re-spawning a 45s npm attempt per readiness load was
      // the availability bug.
      const c = await check.autoDetect();
      expect(c).toEqual(a);
      expect(execFileMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
