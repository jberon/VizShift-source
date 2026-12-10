/**
 * Task #416 — server-log sanitizing for the registry route family.
 *
 * Two layers:
 *  1. Unit tests: `summarizeErrorForLog` / `logSafeError` never copy raw
 *     driver text (which can name the attempted login or embed a
 *     connection string) into the returned summary outside development.
 *  2. Source-scan guard: every `console.error` in the qvd registry route
 *     family that logs a caught error object routes it through
 *     `logSafeError(...)` — so a future catch block can't silently
 *     reintroduce raw driver text into shared log pipelines.
 */
import { describe, expect, it, afterEach, vi } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { logSafeError, summarizeErrorForLog } from "./logSafeError";

describe("summarizeErrorForLog", () => {
  it("drops the attempted user from SQL Server login failures", () => {
    const err = Object.assign(
      new Error("Login failed for user 'svc_probe_reader'."),
      { code: "ELOGIN" },
    );
    const out = summarizeErrorForLog(err);
    expect(out).not.toContain("svc_probe_reader");
    expect(out).toContain("authentication failure");
    expect(out).toContain("ELOGIN");
  });

  it("drops the user from Postgres 28P01 messages", () => {
    const err = Object.assign(
      new Error('password authentication failed for user "qvd_probe"'),
      { code: "28P01" },
    );
    const out = summarizeErrorForLog(err);
    expect(out).not.toContain("qvd_probe");
    expect(out).toContain("authentication failure");
  });

  it("never copies a connection string through", () => {
    const err = new Error(
      "connect failed for Server=corp-sql01;User Id=probe;Pwd=hunter2secret;",
    );
    const out = summarizeErrorForLog(err);
    expect(out).not.toContain("hunter2secret");
    expect(out).not.toContain("corp-sql01");
    // No fingerprint matches — everything is dropped to the fixed phrase.
    expect(out).toContain("detail redacted");
  });

  it("keeps bare safe network codes", () => {
    const err = Object.assign(
      new Error("connect ECONNREFUSED 10.20.30.40:1433"),
      { code: "ECONNREFUSED" },
    );
    const out = summarizeErrorForLog(err);
    expect(out).toContain("ECONNREFUSED");
    expect(out).not.toContain("10.20.30.40");
  });

  it("keeps the bounded timeout fragment only", () => {
    const out = summarizeErrorForLog(
      new Error("probe of corp-db.internal timeout after 5000ms while connecting"),
    );
    expect(out).toContain("timeout after 5000ms");
    expect(out).not.toContain("corp-db.internal");
  });

  it("redacts everything else to a fixed phrase", () => {
    const out = summarizeErrorForLog(
      new Error("table 'FinanceDW.dbo.PatientCensus' not found on corp-sql01"),
    );
    expect(out).not.toContain("PatientCensus");
    expect(out).not.toContain("corp-sql01");
    expect(out).toContain("detail redacted");
  });

  it("handles non-Error throwables without leaking them", () => {
    expect(summarizeErrorForLog("raw string with Pwd=abc")).not.toContain("abc");
    expect(summarizeErrorForLog(null)).toContain("null");
    expect(summarizeErrorForLog(42)).toContain("number");
  });

  it("ignores unsafe code values", () => {
    const err = Object.assign(new Error("boom"), {
      code: "weird code with spaces and secret=x",
    });
    expect(summarizeErrorForLog(err)).not.toContain("secret=x");
  });
});

describe("logSafeError", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("sanitizes outside development (NODE_ENV=test here)", () => {
    const err = new Error("Login failed for user 'svc_probe'.");
    const out = logSafeError(err);
    expect(typeof out).toBe("string");
    expect(String(out)).not.toContain("svc_probe");
  });

  it("sanitizes in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const out = logSafeError(new Error("Login failed for user 'svc_probe'."));
    expect(String(out)).not.toContain("svc_probe");
  });

  it("returns the raw error in development for local debugging", () => {
    vi.stubEnv("NODE_ENV", "development");
    const err = new Error("Login failed for user 'svc_probe'.");
    expect(logSafeError(err)).toBe(err);
  });
});

describe("registry route family console.error guard", () => {
  const files = [
    "../routes/qvdRegistry.ts",
    "../routes/qvdLineage.ts",
    "../routes/qvdCollisions.ts",
    "../routes/qvdSupplyChain.ts",
  ];

  it("every console.error that logs a caught error wraps it in logSafeError", () => {
    const offenders: string[] = [];
    files.forEach((rel) => {
      const full = path.resolve(__dirname, rel);
      const source = readFileSync(full, "utf8");
      source.split("\n").forEach((line, idx) => {
        if (!line.includes("console.error")) return;
        // Lines that pass a caught error identifier must sanitize it.
        const passesError =
          /console\.error\([^)]*\b(err|error|auditErr|e)\b/.test(line) ||
          /as Error\)\.message/.test(line);
        if (passesError && !line.includes("logSafeError(")) {
          offenders.push(`${rel}:${idx + 1}: ${line.trim()}`);
        }
      });
    });
    expect(offenders).toEqual([]);
  });
});
