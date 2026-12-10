/**
 * Tests for the readiness check registry — Task #164.
 *
 * We don't hit the DB or storage here; we exercise the autoDetect
 * functions against a controlled `process.env` matrix.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  CHECKS,
  getCheck,
  buildReadinessAttestation,
  computeReadiness,
  computeMeasuredFidelitySignal,
  runKekProbe,
  runSecretsProbe,
  checkKekProvider,
  resetProviderProbeCachesForTests,
  evaluateDependencyAudit,
  type ReadinessSnapshot,
  type CheckResult,
  type MeasuredFidelitySignal,
} from "./readinessChecks";
import { storage } from "../storage";
import { resolveMeasureFidelityReadinessLive } from "./measureFidelitySettings";
import type { MeasureFidelityReadiness } from "./measureFidelitySelfTest";
import type { MeasureFidelityAggregate } from "@shared/schema";

// Mock only the IO seams `computeReadiness` / `computeMeasuredFidelitySignal`
// reach out to. Everything else (the pure autoDetect env matrix,
// `verdictForAggregate`, `buildReadinessAttestation`) runs for real so the
// wiring — not a stub of it — is what's under test.
vi.mock("../storage", () => ({
  storage: {
    getAppSetting: vi.fn(async () => null),
    getLatestMeasureFidelityAggregate: vi.fn(async () => null),
  },
}));

vi.mock("./measureFidelitySettings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./measureFidelitySettings")>();
  return {
    ...actual,
    resolveMeasureFidelityReadinessLive: vi.fn(),
  };
});

// `db` is only touched by the database check, which try/catches its own query;
// an empty object makes that check fail fast instead of hanging on a real TDS
// connection attempt.
vi.mock("../db.mssql", () => ({ db: {} }));

// Keep the AI-provider check deterministic and side-effect free.
vi.mock("./openaiClient", () => ({
  getAiStatus: () => ({ configured: false, provider: null, source: null }),
}));

const mockedResolveReadiness = vi.mocked(resolveMeasureFidelityReadinessLive);
const mockedGetLatestAggregate = vi.mocked(
  storage.getLatestMeasureFidelityAggregate,
);

function mkReadiness(
  overrides: Partial<MeasureFidelityReadiness> = {},
): MeasureFidelityReadiness {
  return {
    densityOff: false,
    samplingDensity: "medium",
    sampleCount: 1000,
    xmlaEndpointResolved: true,
    xmlaEndpoint: "https://xmla.example",
    xmlaTokenPresent: true,
    xmlaDatasetId: "ds-1",
    qlikUrlResolved: true,
    qlikUrl: "wss://qlik.example",
    qlikUrlSource: "admin-ui",
    qlikTokenPresent: true,
    qlikDefaultAppId: "app-1",
    wouldRun: true,
    blockers: [],
    warnings: [],
    ...overrides,
  };
}

function mkAggregate(
  overrides: Partial<MeasureFidelityAggregate> = {},
): MeasureFidelityAggregate {
  return {
    total: 10,
    matched: 10,
    mismatched: 0,
    qlikErrors: 0,
    pbixErrors: 0,
    manual: 0,
    dataMatchPct: 1,
    ...overrides,
  };
}

function mkFidelity(
  overrides: Partial<MeasuredFidelitySignal> = {},
): MeasuredFidelitySignal {
  return {
    configResolved: false,
    measured: false,
    verdictLabel: "Heuristic estimate",
    dataPct: null,
    samplingDensity: "off",
    xmlaEndpointResolved: false,
    qlikUrlResolved: false,
    qlikUrlSource: null,
    blockers: [],
    warnings: [],
    lastRun: null,
    ...overrides,
  };
}

function mkCheck(overrides: Partial<CheckResult> = {}): CheckResult {
  return {
    id: "c1",
    title: "Check One",
    category: "security",
    severity: "critical",
    description: "d",
    helpMarkdown: "h",
    status: "pass",
    detail: "ok",
    acked: null,
    effectiveStatus: "pass",
    ...overrides,
  };
}

function mkSnapshot(overrides: Partial<ReadinessSnapshot> = {}): ReadinessSnapshot {
  const checks = overrides.checks ?? [mkCheck()];
  const blocking = checks.filter(
    (c) => c.severity === "critical" && c.effectiveStatus !== "pass",
  ).length;
  return {
    total: checks.length,
    ready: checks.filter((c) => c.effectiveStatus === "pass").length,
    blocking,
    acknowledged: checks.filter((c) => c.acked !== null).length,
    environment: "development",
    checks,
    ...overrides,
  };
}

function findCheck(id: string) {
  const c = getCheck(id);
  if (!c) throw new Error(`Missing check: ${id}`);
  return c;
}

describe("readinessChecks", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("registry exposes a stable set of checks", () => {
    expect(CHECKS.length).toBeGreaterThan(10);
    const ids = CHECKS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of CHECKS) {
      expect(c.title).toBeTruthy();
      expect(c.helpMarkdown).toBeTruthy();
      expect(["critical", "operational", "optional"]).toContain(c.severity);
    }
  });

  describe("session-secret check", () => {
    it("fails when missing", async () => {
      delete process.env.SESSION_SECRET;
      const result = await Promise.resolve(findCheck("session-secret").autoDetect());
      expect(result.status).toBe("fail");
    });

    it("fails when too short", async () => {
      process.env.SESSION_SECRET = "x".repeat(20);
      const result = await Promise.resolve(findCheck("session-secret").autoDetect());
      expect(result.status).toBe("fail");
    });

    it("passes when long enough", async () => {
      process.env.SESSION_SECRET = "x".repeat(40);
      const result = await Promise.resolve(findCheck("session-secret").autoDetect());
      expect(result.status).toBe("pass");
    });
  });

  describe("gate-password check", () => {
    it("fails when default", async () => {
      process.env.SHARED_GATE_PASSWORD = "vizshift";
      const result = await Promise.resolve(findCheck("gate-password").autoDetect());
      expect(result.status).toBe("fail");
    });

    it("fails when too short", async () => {
      process.env.SHARED_GATE_PASSWORD = "short";
      const result = await Promise.resolve(findCheck("gate-password").autoDetect());
      expect(result.status).toBe("fail");
    });

    it("warns (not fails) in the 8-11 char informed-choice band", async () => {
      process.env.SHARED_GATE_PASSWORD = "gatekeeper";
      const result = await Promise.resolve(findCheck("gate-password").autoDetect());
      expect(result.status).toBe("warn");
      expect(result.detail).toContain("12+ recommended");
    });

    it("passes when strong", async () => {
      process.env.SHARED_GATE_PASSWORD = "a-very-long-and-strong-passphrase";
      const result = await Promise.resolve(findCheck("gate-password").autoDetect());
      expect(result.status).toBe("pass");
    });
  });

  describe("worker-mode-external check", () => {
    it("passes when external", async () => {
      process.env.WORKER_MODE = "external";
      const result = await Promise.resolve(findCheck("worker-mode-external").autoDetect());
      expect(result.status).toBe("pass");
    });

    it("passes when supervised (app-managed worker child)", async () => {
      process.env.WORKER_MODE = "supervised";
      const result = await Promise.resolve(findCheck("worker-mode-external").autoDetect());
      expect(result.status).toBe("pass");
    });

    it("warns in dev when not set", async () => {
      delete process.env.WORKER_MODE;
      delete process.env.NODE_ENV;
      const result = await Promise.resolve(findCheck("worker-mode-external").autoDetect());
      expect(result.status).toBe("warn");
    });

    it("fails in production when not external", async () => {
      process.env.WORKER_MODE = "inline";
      process.env.NODE_ENV = "production";
      const result = await Promise.resolve(findCheck("worker-mode-external").autoDetect());
      expect(result.status).toBe("fail");
    });
  });

  describe("service-tokens check", () => {
    it("passes when all three set ≥32", async () => {
      process.env.WATCHER_SERVICE_TOKEN = "x".repeat(40);
      process.env.POSTPROCESS_SERVICE_TOKEN = "x".repeat(40);
      process.env.VISUAL_FIDELITY_SERVICE_TOKEN = "x".repeat(40);
      const result = await Promise.resolve(findCheck("service-tokens").autoDetect());
      expect(result.status).toBe("pass");
    });

    it("warns in dev when missing", async () => {
      delete process.env.WATCHER_SERVICE_TOKEN;
      delete process.env.POSTPROCESS_SERVICE_TOKEN;
      delete process.env.VISUAL_FIDELITY_SERVICE_TOKEN;
      delete process.env.NODE_ENV;
      const result = await Promise.resolve(findCheck("service-tokens").autoDetect());
      expect(result.status).toBe("warn");
    });
  });

  describe("kek-provider check", () => {
    it("passes for azure", async () => {
      process.env.KEK_PROVIDER = "azure";
      const result = await Promise.resolve(findCheck("kek-provider").autoDetect());
      expect(result.status).toBe("pass");
    });

    it("warns for local", async () => {
      process.env.KEK_PROVIDER = "local";
      const result = await Promise.resolve(findCheck("kek-provider").autoDetect());
      expect(result.status).toBe("warn");
    });
  });

  describe("manual checks", () => {
    it("systemd-timers is manual", async () => {
      const result = await Promise.resolve(findCheck("systemd-timers").autoDetect());
      expect(result.status).toBe("manual");
    });

    it("dr-exercise is manual", async () => {
      const result = await Promise.resolve(findCheck("dr-exercise").autoDetect());
      expect(result.status).toBe("manual");
    });

    it("pilot-charter is manual", async () => {
      const result = await Promise.resolve(findCheck("pilot-charter").autoDetect());
      expect(result.status).toBe("manual");
    });

    it("data-platform-stability is manual, operational, in the Data category", async () => {
      const check = findCheck("data-platform-stability");
      const result = await Promise.resolve(check.autoDetect());
      expect(result.status).toBe("manual");
      expect(check.severity).toBe("operational");
      expect(check.category).toBe("Data");
      // Points reviewers at the pilot-facing data-layer brief.
      expect(check.docHref).toBe("/docs/pilot-brief-data-layer.md");
    });
  });

  describe("buildReadinessAttestation", () => {
    it("refuses (ok:false) while any critical check is blocking, listing them", () => {
      const snapshot = mkSnapshot({
        checks: [
          mkCheck({ id: "a", title: "A", effectiveStatus: "pass" }),
          mkCheck({ id: "b", title: "B", status: "fail", effectiveStatus: "fail" }),
          mkCheck({ id: "c", title: "C", status: "warn", effectiveStatus: "warn" }),
        ],
      });
      const result = buildReadinessAttestation(snapshot);
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error("expected refusal");
      expect(result.blocking).toBe(2);
      expect(result.blockingChecks.map((c) => c.id).sort()).toEqual(["b", "c"]);
      expect(result.blockingChecks[0]).toHaveProperty("title");
      expect(result.blockingChecks[0]).toHaveProperty("status");
    });

    it("does NOT treat a non-critical failure as blocking", () => {
      const snapshot = mkSnapshot({
        checks: [
          mkCheck({ id: "a", effectiveStatus: "pass" }),
          mkCheck({ id: "op", severity: "operational", status: "warn", effectiveStatus: "warn" }),
        ],
      });
      const result = buildReadinessAttestation(snapshot);
      expect(result.ok).toBe(true);
    });

    it("produces a truthful attestation when zero blockers remain", () => {
      const snapshot = mkSnapshot({
        environment: "production",
        checks: [
          mkCheck({ id: "a", title: "A", effectiveStatus: "pass" }),
          mkCheck({
            id: "b",
            title: "B",
            severity: "operational",
            status: "manual",
            effectiveStatus: "pass",
            acked: { ackedBy: "admin", ackedAt: "2026-07-01T00:00:00.000Z", note: null },
          }),
        ],
      });
      const result = buildReadinessAttestation(snapshot);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error("expected attestation");
      expect(result.attestation.environment).toBe("production");
      expect(result.attestation.total).toBe(2);
      expect(result.attestation.checks).toHaveLength(2);
      expect(result.attestation.attestedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      // Attestation must not invent state — it mirrors the real checks verbatim.
      expect(result.attestation.checks.map((c) => c.id).sort()).toEqual(["a", "b"]);
    });

    it("carries snapshot.measuredFidelity through the attestation unchanged", () => {
      const fidelity = mkFidelity({
        configResolved: true,
        measured: true,
        verdictLabel: "Measured: 100% data",
        dataPct: 100,
        samplingDensity: "medium",
      });
      const snapshot = mkSnapshot({
        checks: [mkCheck({ id: "a", effectiveStatus: "pass" })],
        measuredFidelity: fidelity,
      });
      const result = buildReadinessAttestation(snapshot);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error("expected attestation");
      // Same reference, verbatim — never reshaped, filtered, or recomputed.
      expect(result.attestation.measuredFidelity).toBe(fidelity);
    });

    it("records measuredFidelity as null when the snapshot omits it", () => {
      const snapshot = mkSnapshot({
        checks: [mkCheck({ id: "a", effectiveStatus: "pass" })],
      });
      delete snapshot.measuredFidelity;
      const result = buildReadinessAttestation(snapshot);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error("expected attestation");
      expect(result.attestation.measuredFidelity).toBeNull();
    });

    it("measuredFidelity NEVER flips the attestation ok/blocking outcome (non-blocking invariant)", () => {
      // Worst-possible fidelity signal on a clean snapshot: still OK.
      const clean = mkSnapshot({
        checks: [mkCheck({ id: "a", effectiveStatus: "pass" })],
        measuredFidelity: mkFidelity({ measured: false, configResolved: false }),
      });
      const cleanResult = buildReadinessAttestation(clean);
      expect(cleanResult.ok).toBe(true);

      // Best-possible fidelity signal cannot rescue a snapshot with a real
      // critical blocker: still refused, blocking count untouched.
      const blocked = mkSnapshot({
        checks: [
          mkCheck({ id: "a", effectiveStatus: "pass" }),
          mkCheck({ id: "b", status: "fail", effectiveStatus: "fail" }),
        ],
        measuredFidelity: mkFidelity({
          measured: true,
          configResolved: true,
          verdictLabel: "Measured: 100% data",
          dataPct: 100,
        }),
      });
      const blockedResult = buildReadinessAttestation(blocked);
      expect(blockedResult.ok).toBe(false);
      if (blockedResult.ok) throw new Error("expected refusal");
      expect(blockedResult.blocking).toBe(1);
    });
  });

  describe("computeMeasuredFidelitySignal (wiring)", () => {
    beforeEach(() => {
      mockedResolveReadiness.mockReset();
      mockedGetLatestAggregate.mockReset();
    });

    it("reports measured numbers when the resolver + latest aggregate are live", async () => {
      mockedResolveReadiness.mockResolvedValue(mkReadiness());
      const capturedAt = new Date("2026-07-03T12:00:00.000Z");
      mockedGetLatestAggregate.mockResolvedValue({
        jobId: "job-42",
        capturedAt,
        aggregate: mkAggregate(),
      });

      const signal = await computeMeasuredFidelitySignal();
      expect(signal.configResolved).toBe(true);
      expect(signal.measured).toBe(true);
      expect(signal.verdictLabel).toBe("Measured: 100% data");
      expect(signal.dataPct).toBe(100);
      expect(signal.samplingDensity).toBe("medium");
      expect(signal.lastRun).toEqual({
        jobId: "job-42",
        capturedAt: capturedAt.toISOString(),
        matched: 10,
        mismatched: 0,
        qlikErrors: 0,
        pbixErrors: 0,
      });
    });

    it("stays honest (Heuristic estimate) when the config resolves but no run has landed", async () => {
      mockedResolveReadiness.mockResolvedValue(mkReadiness());
      mockedGetLatestAggregate.mockResolvedValue(null);

      const signal = await computeMeasuredFidelitySignal();
      expect(signal.configResolved).toBe(true);
      expect(signal.measured).toBe(false);
      expect(signal.verdictLabel).toBe("Heuristic estimate");
      expect(signal.dataPct).toBeNull();
      expect(signal.lastRun).toBeNull();
    });

    it("degrades to the Heuristic default (never throws) when the resolver rejects", async () => {
      mockedResolveReadiness.mockRejectedValue(new Error("resolver blew up"));
      mockedGetLatestAggregate.mockResolvedValue({
        jobId: "job-1",
        capturedAt: new Date(),
        aggregate: mkAggregate(),
      });

      const signal = await computeMeasuredFidelitySignal();
      expect(signal).toEqual(mkFidelity());
    });

    it("does not throw when the storage aggregate read rejects — falls back to no measured run", async () => {
      mockedResolveReadiness.mockResolvedValue(mkReadiness());
      mockedGetLatestAggregate.mockRejectedValue(new Error("db down"));

      const signal = await computeMeasuredFidelitySignal();
      // Config still resolved from the live readiness; only the "did a run
      // land?" half degrades, so the badge stays honest.
      expect(signal.configResolved).toBe(true);
      expect(signal.measured).toBe(false);
      expect(signal.verdictLabel).toBe("Heuristic estimate");
      expect(signal.lastRun).toBeNull();
    });
  });

  describe("computeReadiness (wiring)", () => {
    beforeEach(() => {
      mockedResolveReadiness.mockReset();
      mockedGetLatestAggregate.mockReset();
      // Sensible defaults; individual tests override the fidelity seams.
      mockedResolveReadiness.mockResolvedValue(mkReadiness());
      mockedGetLatestAggregate.mockResolvedValue(null);
    });

    it("populates measuredFidelity on the snapshot", async () => {
      mockedGetLatestAggregate.mockResolvedValue({
        jobId: "job-7",
        capturedAt: new Date("2026-07-03T00:00:00.000Z"),
        aggregate: mkAggregate(),
      });
      const snapshot = await computeReadiness();
      expect(snapshot.measuredFidelity).toBeDefined();
      expect(snapshot.measuredFidelity?.measured).toBe(true);
      expect(snapshot.measuredFidelity?.verdictLabel).toBe("Measured: 100% data");
    });

    it("measuredFidelity NEVER changes total/ready/blocking (non-blocking invariant)", async () => {
      // Run once with the worst-possible fidelity signal…
      mockedResolveReadiness.mockResolvedValue(
        mkReadiness({ wouldRun: false, blockers: ["off"], samplingDensity: "off" }),
      );
      mockedGetLatestAggregate.mockResolvedValue(null);
      const a = await computeReadiness();

      // …and again with the best-possible one, same env.
      mockedResolveReadiness.mockResolvedValue(mkReadiness());
      mockedGetLatestAggregate.mockResolvedValue({
        jobId: "job-9",
        capturedAt: new Date(),
        aggregate: mkAggregate(),
      });
      const b = await computeReadiness();

      expect(a.total).toBe(b.total);
      expect(a.ready).toBe(b.ready);
      expect(a.blocking).toBe(b.blocking);
      expect(a.acknowledged).toBe(b.acknowledged);
      // The only thing that moved is the advisory signal itself.
      expect(a.measuredFidelity?.measured).toBe(false);
      expect(b.measuredFidelity?.measured).toBe(true);
    });

    it("still produces a snapshot when the fidelity seams reject (readiness page never breaks)", async () => {
      mockedResolveReadiness.mockRejectedValue(new Error("resolver down"));
      mockedGetLatestAggregate.mockRejectedValue(new Error("db down"));
      const snapshot = await computeReadiness();
      expect(snapshot.checks.length).toBe(CHECKS.length);
      expect(snapshot.measuredFidelity).toEqual(mkFidelity());
    });
  });
});

// ─── Task #546: self-verifying provider probes + evidence stamps ────────────

describe("runKekProbe (injected provider, uncached)", () => {
  const goodProvider = () => ({
    name: "fake-hsm",
    wrap: async (dek: Buffer) => ({
      wrappedDek: dek.toString("base64"),
      kekVersion: "v7",
    }),
    unwrap: async ({ wrappedDek }: { wrappedDek: string; kekVersion: string }) =>
      Buffer.from(wrappedDek, "base64"),
  });

  it("passes with a verifiedAt stamp when wrap→unwrap round-trips the same DEK", async () => {
    const result = await runKekProbe({ provider: goodProvider() });
    expect(result.status).toBe("pass");
    expect(result.verifiedAt).toBeTruthy();
    expect(Number.isNaN(Date.parse(result.verifiedAt!))).toBe(false);
    expect(result.detail).toContain("fake-hsm");
    expect(result.detail).toContain("v7");
  });

  it("warns when unwrap returns a DIFFERENT key — a broken round-trip must never pass", async () => {
    const provider = {
      ...goodProvider(),
      unwrap: async () => Buffer.alloc(32, 7),
    };
    const result = await runKekProbe({ provider });
    expect(result.status).toBe("warn");
    expect(result.detail).toContain("DIFFERENT");
    expect(result.verifiedAt).toBeUndefined();
  });

  it("degrades to warn (never throws) when the provider errors", async () => {
    const provider = {
      ...goodProvider(),
      wrap: async () => {
        throw new Error(
          "vault sealed — https://vault.corp.example.org:8200/v1/sys/health",
        );
      },
    };
    const result = await runKekProbe({ provider });
    expect(result.status).toBe("warn");
    // Classified, never raw: SDK error text can embed token-bearing URLs,
    // request payloads, or PEM fragments, and check details flow into the
    // snapshot and attestation exports.
    expect(result.detail).toContain("sealed");
    expect(result.detail).not.toContain("vault.corp.example.org");
  });

  it("times out a hung provider instead of hanging the readiness snapshot", async () => {
    const provider = {
      ...goodProvider(),
      wrap: () => new Promise<never>(() => {}),
    };
    const result = await runKekProbe({ provider, timeoutMs: 25 });
    expect(result.status).toBe("warn");
    expect(result.detail).toMatch(/timed out/);
  });
});

describe("checkKekProvider test-runner guard (#546 review)", () => {
  it("NODE_ENV=test alone does NOT skip the live probe — only the runner's own VITEST flag does", async () => {
    const saved = {
      vitest: process.env.VITEST,
      nodeEnv: process.env.NODE_ENV,
      kek: process.env.KEK_PROVIDER,
    };
    delete process.env.VITEST;
    process.env.NODE_ENV = "test";
    process.env.KEK_PROVIDER = "azure";
    resetProviderProbeCachesForTests();
    try {
      const result = await checkKekProvider();
      // A deployed process misconfigured with NODE_ENV=test must never get
      // a green "probe skipped" claim. Azure is declared but unconfigurable
      // in this environment, so the honest outcome is a warn from the real
      // probe path (constructor failure) — not a fabricated skip-pass.
      expect(result.detail).not.toMatch(/probe skipped/i);
      expect(result.status).toBe("warn");
    } finally {
      if (saved.vitest !== undefined) process.env.VITEST = saved.vitest;
      else delete process.env.VITEST;
      if (saved.nodeEnv !== undefined) process.env.NODE_ENV = saved.nodeEnv;
      else delete process.env.NODE_ENV;
      if (saved.kek !== undefined) process.env.KEK_PROVIDER = saved.kek;
      else delete process.env.KEK_PROVIDER;
      resetProviderProbeCachesForTests();
    }
  });
});

describe("runSecretsProbe (injected provider, uncached)", () => {
  it("passes with a verifiedAt stamp when SESSION_SECRET is readable — value never quoted", async () => {
    const provider = {
      name: "fake-vault",
      get: async () => ({ value: "super-sensitive-value" }),
    };
    const result = await runSecretsProbe({ provider });
    expect(result.status).toBe("pass");
    expect(result.verifiedAt).toBeTruthy();
    expect(result.detail).toContain("fake-vault");
    // Presence-only claim: the secret VALUE must never appear in the detail.
    expect(result.detail).not.toContain("super-sensitive-value");
  });

  it("warns when the provider answers but the secret is missing at the path", async () => {
    const provider = { name: "fake-vault", get: async () => null };
    const result = await runSecretsProbe({ provider });
    expect(result.status).toBe("warn");
    expect(result.detail).toMatch(/not found/i);
    expect(result.verifiedAt).toBeUndefined();
  });

  it("degrades to warn (never throws) when the read fails", async () => {
    const provider = {
      name: "fake-vault",
      get: async () => {
        throw new Error("connect ECONNREFUSED 10.20.30.40:8200");
      },
    };
    const result = await runSecretsProbe({ provider });
    expect(result.status).toBe("warn");
    // Classified, never raw: driver text names hosts; only the bare network
    // code survives into the check detail.
    expect(result.detail).toContain("ECONNREFUSED");
    expect(result.detail).not.toContain("10.20.30.40");
  });
});

describe("phi-policy check (persisted-provenance driven)", () => {
  it("stays manual — never a fabricated pass — when no policy row was ever saved", async () => {
    const check = getCheck("phi-policy");
    expect(check).toBeTruthy();
    const result = await Promise.resolve(check!.autoDetect());
    expect(result.status).toBe("manual");
    expect(result.detail).toContain("No policy saved yet");
  });
});

describe("evaluateDependencyAudit evidence stamps (#546)", () => {
  const at = "2026-08-24T12:00:00.000Z";

  it("pass carries verifiedAt = the measurement time", () => {
    const r = evaluateDependencyAudit(
      { metadata: { vulnerabilities: { critical: 0, high: 0, moderate: 1, low: 2 } } },
      at,
    );
    expect(r.status).toBe("pass");
    expect(r.verifiedAt).toBe(at);
  });

  it("fail carries verifiedAt too — bad news is also evidence", () => {
    const r = evaluateDependencyAudit(
      { metadata: { vulnerabilities: { critical: 1, high: 0 } } },
      at,
    );
    expect(r.status).toBe("fail");
    expect(r.verifiedAt).toBe(at);
  });

  it("manual (no metadata) never stamps verifiedAt — unmeasured is unmeasured", () => {
    const r = evaluateDependencyAudit(null, at);
    expect(r.status).toBe("manual");
    expect(r.verifiedAt).toBeUndefined();
  });
});

describe("computeReadiness evidence stamps (#546)", () => {
  it("stamps computedAt; verifiedAt appears ONLY where a detection measured evidence", async () => {
    mockedResolveReadiness.mockResolvedValue(mkReadiness());
    mockedGetLatestAggregate.mockResolvedValue(null);
    const snapshot = await computeReadiness();
    expect(snapshot.computedAt).toBeTruthy();
    expect(Number.isNaN(Date.parse(snapshot.computedAt!))).toBe(false);
    // Never defaulted: a manual check has no measurement, and a fabricated
    // stamp would read "verified just now" in the UI and the attestation.
    for (const c of snapshot.checks.filter((c) => c.status === "manual")) {
      expect(c.verifiedAt).toBeUndefined();
    }
    // Checks that DID measure carry a parseable stamp.
    for (const c of snapshot.checks.filter((c) => c.verifiedAt !== undefined)) {
      expect(Number.isNaN(Date.parse(c.verifiedAt!))).toBe(false);
    }
  });
});
