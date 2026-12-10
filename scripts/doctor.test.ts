// Hermetic unit tests for the pure check functions in scripts/doctor.ts.
// No database, no network, no filesystem — the connectivity paths are
// covered by running the script itself against a live server.

import { describe, it, expect } from "vitest";
import { checkNodeVersion, checkEnvConfig } from "./doctor";
import { computeApplyPlan } from "./mssql-migrate";

describe("checkNodeVersion", () => {
  it("passes on Node 20+", () => {
    expect(checkNodeVersion("v20.20.0").status).toBe("pass");
    expect(checkNodeVersion("v22.1.0").status).toBe("pass");
  });

  it("warns on Node 18/19", () => {
    expect(checkNodeVersion("v18.19.0").status).toBe("warn");
    expect(checkNodeVersion("v19.9.0").status).toBe("warn");
  });

  it("fails below Node 18", () => {
    expect(checkNodeVersion("v16.20.2").status).toBe("fail");
    expect(checkNodeVersion("v14.0.0").status).toBe("fail");
  });

  it("warns (not crashes) on unparseable versions", () => {
    expect(checkNodeVersion("garbage").status).toBe("warn");
    expect(checkNodeVersion("").status).toBe("warn");
  });
});

describe("checkEnvConfig", () => {
  const byName = (rs: ReturnType<typeof checkEnvConfig>, name: string) => {
    const r = rs.find((x) => x.name === name);
    if (!r) throw new Error(`missing check: ${name}`);
    return r;
  };

  it("fails when MSSQL_CONNECTION_STRING is missing", () => {
    const rs = checkEnvConfig({});
    expect(byName(rs, "MSSQL_CONNECTION_STRING").status).toBe("fail");
  });

  it("passes when MSSQL_CONNECTION_STRING is set", () => {
    const rs = checkEnvConfig({ MSSQL_CONNECTION_STRING: "Server=x;Database=y" });
    expect(byName(rs, "MSSQL_CONNECTION_STRING").status).toBe("pass");
  });

  it("warns on missing or short SESSION_SECRET, passes at 32+ chars", () => {
    expect(byName(checkEnvConfig({}), "SESSION_SECRET").status).toBe("warn");
    expect(
      byName(checkEnvConfig({ SESSION_SECRET: "short" }), "SESSION_SECRET").status,
    ).toBe("warn");
    expect(
      byName(checkEnvConfig({ SESSION_SECRET: "x".repeat(32) }), "SESSION_SECRET").status,
    ).toBe("pass");
  });

  it("never echoes the secret value in the detail text", () => {
    const secret = "super-sensitive-value-abcdefghijklmn";
    const rs = checkEnvConfig({
      SESSION_SECRET: secret,
      SHARED_GATE_PASSWORD: "another-secret-value",
      MSSQL_CONNECTION_STRING: "Server=h;Password=dbpw123456",
    });
    for (const r of rs) {
      expect(r.detail).not.toContain(secret);
      expect(r.detail).not.toContain("another-secret-value");
      expect(r.detail).not.toContain("dbpw123456");
    }
  });

  it("warns on default/short gate password, passes at 12+ custom chars", () => {
    expect(byName(checkEnvConfig({}), "SHARED_GATE_PASSWORD").status).toBe("warn");
    expect(
      byName(checkEnvConfig({ SHARED_GATE_PASSWORD: "vizshift" }), "SHARED_GATE_PASSWORD")
        .status,
    ).toBe("warn");
    expect(
      byName(checkEnvConfig({ SHARED_GATE_PASSWORD: "shortpw" }), "SHARED_GATE_PASSWORD")
        .status,
    ).toBe("warn");
    expect(
      byName(
        checkEnvConfig({ SHARED_GATE_PASSWORD: "a-long-custom-password" }),
        "SHARED_GATE_PASSWORD",
      ).status,
    ).toBe("pass");
  });

  it("requires S3 vars only when STORAGE_DRIVER=s3", () => {
    const local = checkEnvConfig({ STORAGE_DRIVER: "local" });
    expect(local.find((r) => r.name === "S3 storage config")).toBeUndefined();

    const missing = checkEnvConfig({ STORAGE_DRIVER: "s3", S3_BUCKET: "b" });
    const s3 = byName(missing, "S3 storage config");
    expect(s3.status).toBe("fail");
    expect(s3.detail).toContain("S3_ENDPOINT");
    expect(s3.detail).not.toContain("S3_BUCKET,");

    const full = checkEnvConfig({
      STORAGE_DRIVER: "s3",
      S3_ENDPOINT: "e",
      S3_BUCKET: "b",
      S3_ACCESS_KEY_ID: "k",
      S3_SECRET_ACCESS_KEY: "s",
    });
    expect(byName(full, "S3 storage config").status).toBe("pass");
  });

  it("does not require MSSQL_CONNECTION_STRING under the sqlite provider", () => {
    const rs = checkEnvConfig({}, "sqlite");
    expect(rs.find((r) => r.name === "MSSQL_CONNECTION_STRING")).toBeUndefined();
    expect(byName(rs, "Database provider").status).toBe("pass");
  });

  it("treats an unset SESSION_SECRET as pass under sqlite (auto-minted, persistent)", () => {
    expect(byName(checkEnvConfig({}, "sqlite"), "SESSION_SECRET").status).toBe("pass");
    // Explicit operator value still gets the length rules.
    expect(
      byName(checkEnvConfig({ SESSION_SECRET: "short" }, "sqlite"), "SESSION_SECRET").status,
    ).toBe("warn");
  });

  it("reports the shared gate as not required under sqlite", () => {
    expect(byName(checkEnvConfig({}, "sqlite"), "SHARED_GATE_PASSWORD").status).toBe("info");
  });

  it("reports AI configuration as informational only", () => {
    expect(byName(checkEnvConfig({}), "AI features").status).toBe("info");
    expect(
      byName(checkEnvConfig({ OPENAI_API_KEY: "sk-test" }), "AI features").status,
    ).toBe("info");
  });
});

// The doctor's migration check reuses the migration runner's computeApplyPlan
// (single source of truth — its full matrix lives in mssql-migrate.test.ts).
// These tests pin the doctor-relevant behaviors: pending, drift, superseded.
describe("migration diff via computeApplyPlan (doctor reuse)", () => {
  const disk = (filename: string, sha256: string) => ({ filename, sha256, body: "" });
  const row = (filename: string, sha256: string) => ({ filename, sha256 });

  it("reports none pending and no drift when ledger matches disk", () => {
    const plan = computeApplyPlan(
      [disk("0001.sql", "a"), disk("0002.sql", "b")],
      [row("0001.sql", "a"), row("0002.sql", "b")],
    );
    expect(plan.toApply).toEqual([]);
    expect(plan.drift).toEqual([]);
  });

  it("reports pending files missing from the ledger, preserving order", () => {
    const plan = computeApplyPlan(
      [disk("0001.sql", "a"), disk("0002.sql", "b"), disk("0003.sql", "c")],
      [row("0001.sql", "a")],
    );
    expect(plan.toApply.map((m) => m.filename)).toEqual(["0002.sql", "0003.sql"]);
    expect(plan.drift).toEqual([]);
  });

  it("flags SHA drift when an applied file changed on disk", () => {
    const plan = computeApplyPlan(
      [disk("0001.sql", "CHANGED"), disk("0002.sql", "b")],
      [row("0001.sql", "a"), row("0002.sql", "b")],
    );
    expect(plan.toApply).toEqual([]);
    expect(plan.drift).toEqual([
      { filename: "0001.sql", ledgerSha: "a", diskSha: "CHANGED" },
    ]);
  });

  it("ignores ledger entries with no on-disk file (superseded installs)", () => {
    const plan = computeApplyPlan(
      [disk("0002.sql", "b")],
      [row("0001.sql", "a"), row("0002.sql", "b")],
    );
    expect(plan.toApply).toEqual([]);
    expect(plan.drift).toEqual([]);
  });
});
