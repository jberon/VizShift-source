import { describe, it, expect } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { planGoLive, readEnvValue, upsertEnvValue, writeEnvAtomic } from "./go-live";

const gen = {
  sessionSecret: () => "S".repeat(64),
  gatePassword: () => "GATE-PW-STUB-1234567",
};

const CONN =
  "Server=localhost,1433;Database=vizshift;User Id=sa;Password=pw;Encrypt=true";

const enterpriseDevEnv =
  [
    "DB_PROVIDER=mssql",
    `MSSQL_CONNECTION_STRING=${CONN}`,
    "SESSION_SECRET=" + "a".repeat(64),
    "NODE_ENV=development",
  ].join("\n") + "\n";

describe("env helpers", () => {
  it("readEnvValue returns the last assignment and strips quotes", () => {
    const text = 'FOO=one\nBAR=x\nFOO="two"\n';
    expect(readEnvValue(text, "FOO")).toBe("two");
    expect(readEnvValue(text, "BAR")).toBe("x");
    expect(readEnvValue(text, "MISSING")).toBeUndefined();
  });

  it("readEnvValue ignores commented-out lines", () => {
    const text = "# FOO=commented\nFOO=real\n";
    expect(readEnvValue(text, "FOO")).toBe("real");
  });

  it("upsertEnvValue replaces in place (including duplicates)", () => {
    const text = "A=1\nFOO=old\nB=2\nFOO=older\n";
    const out = upsertEnvValue(text, "FOO", "new");
    expect(out).toBe("A=1\nFOO=new\nB=2\nFOO=new\n");
  });

  it("upsertEnvValue appends when the key is missing", () => {
    expect(upsertEnvValue("A=1\n", "FOO", "v")).toBe("A=1\nFOO=v\n");
    expect(upsertEnvValue("A=1", "FOO", "v")).toBe("A=1\nFOO=v\n");
    expect(upsertEnvValue("", "FOO", "v")).toBe("FOO=v\n");
  });
});

describe("writeEnvAtomic", () => {
  it("replaces an existing .env and leaves no temp files behind", () => {
    const dir = mkdtempSync(join(tmpdir(), "golive-atomic-"));
    const envPath = join(dir, ".env");
    writeFileSync(envPath, "OLD=1\n");
    writeEnvAtomic(envPath, "NEW=2\n");
    expect(readFileSync(envPath, "utf8")).toBe("NEW=2\n");
    expect(readdirSync(dir)).toEqual([".env"]); // no tmp leftovers
  });

  it("writes the file with owner-only permissions (holds secrets)", () => {
    const dir = mkdtempSync(join(tmpdir(), "golive-atomic-"));
    const envPath = join(dir, ".env");
    writeEnvAtomic(envPath, "A=1\n");
    expect(statSync(envPath).mode & 0o777).toBe(0o600);
  });

  it("leaves the original untouched and cleans up when the rename fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "golive-atomic-"));
    // A non-empty directory at the target path makes renameSync fail after
    // the temp file was fully written — simulating a mid-cutover fault.
    const target = join(dir, ".env");
    mkdirSync(target);
    writeFileSync(join(target, "keep"), "x");
    expect(() => writeEnvAtomic(target, "NEW=2\n")).toThrow();
    expect(readFileSync(join(target, "keep"), "utf8")).toBe("x"); // untouched
    expect(readdirSync(dir)).toEqual([".env"]); // temp file cleaned up
  });
});

describe("planGoLive — enterprise install", () => {
  it("makes a dev-shaped installer .env production-ready in one pass", () => {
    const plan = planGoLive(enterpriseDevEnv, gen);
    expect(plan.localMode).toBe(false);
    expect(plan.blockers).toEqual([]);
    expect(plan.changed).toBe(true);
    expect(readEnvValue(plan.text, "NODE_ENV")).toBe("production");
    expect(readEnvValue(plan.text, "WORKER_MODE")).toBe("supervised");
    expect(readEnvValue(plan.text, "SHARED_GATE_PASSWORD")).toBe(
      "GATE-PW-STUB-1234567",
    );
    expect(plan.generatedGatePassword).toBe("GATE-PW-STUB-1234567");
    // Good existing secret is kept, not regenerated.
    expect(readEnvValue(plan.text, "SESSION_SECRET")).toBe("a".repeat(64));
    // Untouched lines survive verbatim.
    expect(readEnvValue(plan.text, "MSSQL_CONNECTION_STRING")).toBe(CONN);
  });

  it("is idempotent — a second run changes nothing", () => {
    const first = planGoLive(enterpriseDevEnv, gen);
    const second = planGoLive(first.text, gen);
    expect(second.changed).toBe(false);
    expect(second.changes).toEqual([]);
    expect(second.generatedGatePassword).toBeUndefined();
    expect(second.text).toBe(first.text);
  });

  it("keeps WORKER_MODE=external (scale-out installs) instead of forcing supervised", () => {
    const env = enterpriseDevEnv + "WORKER_MODE=external\n";
    const plan = planGoLive(env, gen);
    expect(readEnvValue(plan.text, "WORKER_MODE")).toBe("external");
    expect(plan.notes.join("\n")).toMatch(/external kept/);
  });

  it("replaces WORKER_MODE=inline in place", () => {
    const env = enterpriseDevEnv + "WORKER_MODE=inline\n";
    const plan = planGoLive(env, gen);
    expect(readEnvValue(plan.text, "WORKER_MODE")).toBe("supervised");
    expect(plan.text).not.toMatch(/WORKER_MODE=inline/);
  });

  it("regenerates a too-short SESSION_SECRET and the default gate password", () => {
    const env =
      [
        "DB_PROVIDER=mssql",
        `MSSQL_CONNECTION_STRING=${CONN}`,
        "SESSION_SECRET=short",
        "SHARED_GATE_PASSWORD=vizshift",
        "NODE_ENV=production",
      ].join("\n") + "\n";
    const plan = planGoLive(env, gen);
    expect(readEnvValue(plan.text, "SESSION_SECRET")).toBe("S".repeat(64));
    expect(readEnvValue(plan.text, "SHARED_GATE_PASSWORD")).toBe(
      "GATE-PW-STUB-1234567",
    );
    expect(plan.changes.join("\n")).toMatch(/regenerated/);
  });

  it("keeps a strong existing gate password", () => {
    const env = enterpriseDevEnv + "SHARED_GATE_PASSWORD=already-strong-pw\n";
    const plan = planGoLive(env, gen);
    expect(readEnvValue(plan.text, "SHARED_GATE_PASSWORD")).toBe(
      "already-strong-pw",
    );
    expect(plan.generatedGatePassword).toBeUndefined();
  });

  it("blocks when MSSQL_CONNECTION_STRING is missing and writes nothing", () => {
    const env = "DB_PROVIDER=mssql\nNODE_ENV=development\n";
    const plan = planGoLive(env, gen);
    expect(plan.blockers.length).toBe(1);
    expect(plan.blockers[0]).toMatch(/MSSQL_CONNECTION_STRING/);
    expect(plan.changed).toBe(false);
    expect(plan.text).toBe(env);
  });

  it("blocks on STORAGE_DRIVER=s3 without an UPLOAD_MODE choice", () => {
    const env = enterpriseDevEnv + "STORAGE_DRIVER=s3\n";
    const plan = planGoLive(env, gen);
    expect(plan.blockers.join("\n")).toMatch(/UPLOAD_MODE/);
    expect(plan.changed).toBe(false);
  });

  it("blocks presigned S3 mode without S3_SSE_KMS_KEY_ID", () => {
    const env =
      enterpriseDevEnv +
      "STORAGE_DRIVER=s3\nUPLOAD_MODE=presigned_put_with_sse_kms\n";
    const plan = planGoLive(env, gen);
    expect(plan.blockers.join("\n")).toMatch(/S3_SSE_KMS_KEY_ID/);
  });

  it("blocks server_mediated S3 mode without envelope encryption", () => {
    const env =
      enterpriseDevEnv + "STORAGE_DRIVER=s3\nUPLOAD_MODE=server_mediated\n";
    const plan = planGoLive(env, gen);
    expect(plan.blockers.join("\n")).toMatch(/ENVELOPE_ENCRYPTION_ENABLED/);
  });

  it("passes a fully-specified S3 install through", () => {
    const env =
      enterpriseDevEnv +
      "STORAGE_DRIVER=s3\nUPLOAD_MODE=server_mediated\nENVELOPE_ENCRYPTION_ENABLED=true\n";
    const plan = planGoLive(env, gen);
    expect(plan.blockers).toEqual([]);
    expect(plan.changed).toBe(true);
  });
});

describe("planGoLive — shape detection", () => {
  it("detects the local (embedded DB) shape and does nothing", () => {
    for (const env of [null, "", "PORT=5000\n", "DB_PROVIDER=sqlite\n"]) {
      const plan = planGoLive(env, gen);
      expect(plan.localMode).toBe(true);
      expect(plan.changed).toBe(false);
      expect(plan.blockers).toEqual([]);
      expect(plan.notes.join("\n")).toMatch(/npm start/);
    }
  });

  it("refuses the ambiguous shape (connection string without DB_PROVIDER=mssql)", () => {
    const plan = planGoLive(`MSSQL_CONNECTION_STRING=${CONN}\n`, gen);
    expect(plan.localMode).toBe(false);
    expect(plan.blockers.join("\n")).toMatch(/DB_PROVIDER=mssql/);
    expect(plan.changed).toBe(false);
  });

  it("refuses an unrecognized DB_PROVIDER", () => {
    const plan = planGoLive("DB_PROVIDER=postgres\n", gen);
    expect(plan.blockers.join("\n")).toMatch(/not a recognized provider/);
  });
});
