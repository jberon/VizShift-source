/**
 * Connection-readiness store (Task #399; vocabulary re-based on the shared
 * five-word classifier in Task #413).
 *
 * The honesty-critical piece is `classifyProbe`: `verified` may ONLY come
 * from a structured signed_in verification — a TCP-only "ok", a
 * file-accessible "ok" (app-server view ≠ gateway view), or a missing
 * verification field must land in `unverified` ("Reachable only"). The rest
 * covers endpoint/target derivation (config only, never credentials),
 * summary folding, and the tolerant persisted-snapshot roundtrip (which
 * relabels legacy snapshots at read time).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const settings = new Map<string, { key: string; value: string; updatedAt: Date; updatedBy: string | null }>();

vi.mock("../storage", () => ({
  storage: {
    getAppSetting: vi.fn(async (key: string) => settings.get(key)),
    setAppSetting: vi.fn(async (key: string, value: string, updatedBy: string | null) => {
      settings.set(key, { key, value, updatedAt: new Date(), updatedBy });
    }),
  },
}));

// Identity-ish crypto so tests can corrupt stored blobs deliberately.
vi.mock("./secretCrypto", () => ({
  encryptSecret: (s: string) => `enc:${s}`,
  decryptSecret: (s: string) => {
    if (!s.startsWith("enc:")) throw new Error("not an encrypted blob");
    return s.slice(4);
  },
}));

import {
  classifyProbe,
  describeEndpoint,
  describeTarget,
  sanitizeProbeDetail,
  buildSweepSummary,
  recordConnectionSweep,
  getLastConnectionSweep,
  sweepAgeDays,
  CONNECTION_SWEEP_SETTING_KEY,
  type BuildSweepInput,
} from "./connectionReadinessStore";

beforeEach(() => {
  settings.clear();
});

describe("classifyProbe (honesty contract, five-word vocabulary)", () => {
  it("ok + signed_in → verified, labeled with the one green word", () => {
    expect(classifyProbe("ok", "signed_in")).toEqual({
      state: "verified",
      stateLabel: "Signed in",
    });
  });

  it("ok + file_accessible is DEMOTED to unverified (gateway view unproven)", () => {
    // Task #413: file access from the app server proves nothing about
    // the gateway machine's filesystem view — it must never read as a
    // verified green.
    const r = classifyProbe("ok", "file_accessible");
    expect(r.state).toBe("unverified");
    expect(r.stateLabel).toBe("Reachable only");
  });

  it("ok + reachability_only must NOT read as verified", () => {
    const r = classifyProbe("ok", "reachability_only");
    expect(r.state).toBe("unverified");
    expect(r.stateLabel).toBe("Reachable only");
  });

  it("ok with ABSENT verification fails toward unverified", () => {
    const r = classifyProbe("ok", undefined);
    expect(r.state).toBe("unverified");
    expect(r.stateLabel).toBe("Reachable only");
  });

  it("not_supported → unverified with its own word", () => {
    const r = classifyProbe("not_supported", "none");
    expect(r.state).toBe("unverified");
    expect(r.stateLabel).toBe("Not supported");
  });

  it("table_missing is Failed even when sign-in worked (nuance lives in detail, not the label)", () => {
    const withLogin = classifyProbe("table_missing", "signed_in");
    expect(withLogin.state).toBe("failed");
    expect(withLogin.stateLabel).toBe("Failed");
    expect(classifyProbe("table_missing", undefined)).toEqual({
      state: "failed",
      stateLabel: "Failed",
    });
  });

  it("unreachable / error → failed", () => {
    expect(classifyProbe("unreachable", "none")).toEqual({
      state: "failed",
      stateLabel: "Failed",
    });
    expect(classifyProbe("error", undefined).stateLabel).toBe("Failed");
  });
});

describe("describeEndpoint / describeTarget", () => {
  it("server kinds show the server string", () => {
    expect(describeEndpoint("sql_server", { server: "db01,1433" })).toBe("db01,1433");
    expect(describeEndpoint("fabric_warehouse", { server: "wh.datawarehouse.fabric.microsoft.com" })).toBe(
      "wh.datawarehouse.fabric.microsoft.com",
    );
  });

  it("oracle prefers server, falls back to tns:, then placeholder", () => {
    expect(describeEndpoint("oracle", { server: "ora01:1521", tnsName: "PROD" })).toBe("ora01:1521");
    expect(describeEndpoint("oracle", { tnsName: "PROD" })).toBe("tns:PROD");
    expect(describeEndpoint("oracle", {})).toBe("(no server or TNS name)");
  });

  it("odbc shows dsn:, files show the path, absences are explicit", () => {
    expect(describeEndpoint("odbc", { dsn: "WAREHOUSE" })).toBe("dsn:WAREHOUSE");
    expect(describeEndpoint("odbc", {})).toBe("(no DSN configured)");
    expect(describeEndpoint("csv", { filePath: "\\\\srv\\share\\x.csv" })).toBe("\\\\srv\\share\\x.csv");
    expect(describeEndpoint("parquet", {})).toBe("(no file path configured)");
  });

  it("target joins db.schema.table, notes custom queries, empty for files", () => {
    expect(describeTarget("sql_server", { database: "dw", schema: "dbo", table: "Sales" })).toBe(
      "dw.dbo.Sales",
    );
    expect(describeTarget("postgres", { database: "dw", query: "select 1" })).toBe("(custom query)");
    expect(describeTarget("csv", { filePath: "/x.csv" })).toBe("");
  });
});

function sweepInput(over: Partial<BuildSweepInput> = {}): BuildSweepInput {
  return {
    checkedAt: "2026-08-20T12:00:00.000Z",
    trigger: "manual",
    runBy: "admin",
    entries: [
      {
        id: "a",
        filenamePattern: "Sales_*.qvd",
        upstreamKind: "sql_server",
        upstreamConfig: { server: "db01,1433", database: "dw", schema: "dbo", table: "Sales" },
      },
      {
        id: "b",
        filenamePattern: "Ref_*.qvd",
        upstreamKind: "csv",
        upstreamConfig: { filePath: "/mnt/share/ref.csv" },
      },
    ],
    results: [
      { id: "a", status: "ok", message: "db01:1433 dw.dbo.Sales verified", durationMs: 40, verification: "signed_in" },
      { id: "b", status: "unreachable", message: "not found", durationMs: 2, verification: "none" },
    ],
    ...over,
  };
}

describe("buildSweepSummary", () => {
  it("folds totals and rows in probe order", () => {
    const s = buildSweepSummary(sweepInput());
    expect(s.totals).toEqual({ total: 2, verified: 1, unverified: 0, failed: 1 });
    expect(s.rows.map((r) => r.registryId)).toEqual(["a", "b"]);
    expect(s.rows[0]).toMatchObject({
      state: "verified",
      endpoint: "db01,1433",
      target: "dw.dbo.Sales",
      verification: "signed_in",
    });
    expect(s.rows[1].state).toBe("failed");
    expect(s.sweptAt).toBe("2026-08-20T12:00:00.000Z");
    expect(s.runBy).toBe("admin");
  });

  it("skips results whose entry vanished mid-run instead of inventing rows", () => {
    const input = sweepInput();
    input.results.push({ id: "ghost", status: "ok", message: "x", durationMs: 1, verification: "signed_in" });
    const s = buildSweepSummary(input);
    expect(s.totals.total).toBe(2);
    expect(s.rows.find((r) => r.registryId === "ghost")).toBeUndefined();
  });

  it("never copies raw driver text into the snapshot (export boundary)", () => {
    const input = sweepInput();
    input.results[0] = {
      id: "a",
      status: "unreachable",
      message: 'db01:1433 ELOGIN: Login failed for user "svc_probe_user". Password: hunter2-like',
      durationMs: 30,
      verification: "none",
    };
    input.results[1] = {
      id: "b",
      status: "unreachable",
      message: "open /mnt/share/ref.csv: ENOENT with token sk-3vJq9XyZ embedded",
      durationMs: 3,
      verification: "none",
    };
    const s = buildSweepSummary(input);
    const serialized = JSON.stringify(s);
    expect(serialized).not.toContain("svc_probe_user");
    expect(serialized).not.toContain("hunter2");
    expect(serialized).not.toContain("sk-3vJq9XyZ");
    expect(s.rows[0].message).toContain("authentication failure");
    expect(s.rows[1].message).toBe("Connection failed (ENOENT).");
  });
});

describe("sanitizeProbeDetail (export boundary)", () => {
  it("emits fixed template text per state", () => {
    expect(sanitizeProbeDetail("ok", "signed_in", "anything")).toContain("Sign-in succeeded");
    expect(sanitizeProbeDetail("ok", "file_accessible", "x")).toContain("File readable");
    expect(sanitizeProbeDetail("not_supported", "none", "x")).toContain("cannot be probed");
    expect(sanitizeProbeDetail("table_missing", "signed_in", "Invalid object name 'dbo.Gone'")).toBe(
      "Sign-in succeeded, but the configured target was not found at the upstream.",
    );
    expect(sanitizeProbeDetail("error", undefined, "whatever")).toContain("configuration is incomplete");
  });

  it("TCP-only ok keeps our own actionable notes but nothing else", () => {
    const tenant = sanitizeProbeDetail(
      "ok",
      "reachability_only",
      "host reachable (stored sign-in is missing the Entra tenant ID — add it)",
    );
    expect(tenant).toContain("Entra tenant ID");
    const driverless = sanitizeProbeDetail("ok", "reachability_only", "reachable (DB probe driver unavailable)");
    expect(driverless).toContain("driver is unavailable");
    const plain = sanitizeProbeDetail("ok", "reachability_only", "host:5432 reachable (Power Query uses analyst credentials)");
    expect(plain).toContain("Store a read-only probe credential");
    expect(plain).not.toContain("analyst");
  });

  it("auth failures collapse to a fixed remediation line — user names never pass through", () => {
    for (const raw of [
      'ELOGIN: Login failed for user "svc_probe"',
      "FATAL: 28P01 password authentication failed for user \"reporting_ro\"",
      "ER_ACCESS_DENIED_ERROR: Access denied for user 'probe'@'10.0.0.5'",
      "ORA-01017: invalid username/password; logon denied",
    ]) {
      const out = sanitizeProbeDetail("unreachable", "none", raw);
      expect(out).toBe(
        "The upstream rejected the stored sign-in (authentication failure). Update the probe credential in the registry.",
      );
    }
  });

  it("network failures surface only the allowlisted code or timeout fragment", () => {
    expect(sanitizeProbeDetail("unreachable", "none", "connect ECONNREFUSED 10.1.2.3:1433 extra")).toBe(
      "Connection failed (ECONNREFUSED).",
    );
    expect(sanitizeProbeDetail("unreachable", "none", "db01:1433 timeout after 4000ms")).toBe(
      "Connection failed (timeout after 4000ms).",
    );
    expect(sanitizeProbeDetail("unreachable", "none", "weird driver blob with hostnames and users")).toBe(
      "Connection failed.",
    );
  });
});

describe("persisted snapshot roundtrip", () => {
  it("recordConnectionSweep → getLastConnectionSweep roundtrips, encrypted at rest", async () => {
    const written = await recordConnectionSweep(sweepInput());
    const raw = settings.get(CONNECTION_SWEEP_SETTING_KEY);
    expect(raw?.value.startsWith("enc:")).toBe(true);
    expect(raw?.updatedBy).toBe("admin");
    const read = await getLastConnectionSweep();
    expect(read).toEqual(written);
  });

  it("returns null when nothing was ever persisted", async () => {
    expect(await getLastConnectionSweep()).toBeNull();
  });

  it("returns null (never throws) on corrupt or wrong-shape blobs", async () => {
    settings.set(CONNECTION_SWEEP_SETTING_KEY, {
      key: CONNECTION_SWEEP_SETTING_KEY,
      value: "enc:not json {",
      updatedAt: new Date(),
      updatedBy: null,
    });
    expect(await getLastConnectionSweep()).toBeNull();

    settings.set(CONNECTION_SWEEP_SETTING_KEY, {
      key: CONNECTION_SWEEP_SETTING_KEY,
      value: `enc:${JSON.stringify({ hello: "world" })}`,
      updatedAt: new Date(),
      updatedBy: null,
    });
    expect(await getLastConnectionSweep()).toBeNull();

    settings.set(CONNECTION_SWEEP_SETTING_KEY, {
      key: CONNECTION_SWEEP_SETTING_KEY,
      value: "raw-unencrypted-garbage",
      updatedAt: new Date(),
      updatedBy: null,
    });
    expect(await getLastConnectionSweep()).toBeNull();
  });
});

describe("sweepAgeDays", () => {
  it("computes whole days, clamps at zero, null for garbage", () => {
    const now = new Date("2026-08-20T12:00:00.000Z");
    expect(sweepAgeDays("2026-08-20T09:00:00.000Z", now)).toBe(0);
    expect(sweepAgeDays("2026-08-12T12:00:00.000Z", now)).toBe(8);
    expect(sweepAgeDays("2026-08-21T12:00:00.000Z", now)).toBe(0);
    expect(sweepAgeDays("not-a-date", now)).toBeNull();
  });
});
