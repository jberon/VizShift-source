/**
 * Task #554 (draft #403) — the connection sweep's "Sign-in verified"
 * claim against a REAL SQL Server over TCP.
 *
 * The tri-state (verified / reachable-but-unverified / failed) is proven
 * with mocked drivers everywhere else. The one thing mocks cannot prove
 * is that REAL driver behavior maps honestly:
 *   - a real tedious login success           → ok + signed_in → "Signed in"
 *   - a real bad password (tedious ELOGIN)   → unreachable + none, raw text
 *     matches AUTH_FAILURE_FINGERPRINT, and the export-sanitized detail is
 *     our fixed template — never the driver text naming the login;
 *   - a real missing table (error 208)       → table_missing + signed_in
 *     ("sign-in OK, target missing" nuance);
 *   - a dead endpoint (stopped container)    → unreachable + none with a
 *     safe network-code detail.
 *
 * Read-only: probes issue SELECT TOP 0 against the shared test DB and
 * never write app tables, so this suite does NOT take the applock.
 *
 * GATED by `RUN_MSSQL_INTEGRATION=1`; reads MSSQL_CONNECTION_STRING for
 * the live endpoint. Run with --fileParallelism=false like its siblings.
 */
import { describe, expect, it } from "vitest";
import { probeUpstream, probeRegistry } from "./qvdRegistryProbe";
import { defaultDbProbe } from "./qvdRegistryDbProbe";
import { classifyProbe, sanitizeProbeDetail } from "./connectionReadinessStore";
import { AUTH_FAILURE_FINGERPRINT } from "./logSafeError";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";
const TAG = `qprb${process.pid}${Date.now().toString(36)}`.toLowerCase();

function parseConnString(cs: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of cs.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  return out;
}

const cs = parseConnString(process.env.MSSQL_CONNECTION_STRING ?? "");
const SERVER = cs["server"] ?? "";
const DATABASE = cs["database"] ?? cs["initial catalog"] ?? "";
const USER = cs["user id"] ?? cs["uid"] ?? "";
const PASSWORD = cs["password"] ?? cs["pwd"] ?? "";

/** The stored-credential shape, incl. the self-signed-cert opt-in. */
function creds(overrides?: { password?: string }) {
  return async () =>
    ({
      user: USER,
      password: overrides?.password ?? PASSWORD,
      database: DATABASE,
      trustServerCertificate: true,
    }) as any;
}

const PROBE_OPTS = { dbProbe: defaultDbProbe, timeoutMs: 10_000 } as const;

describe.skipIf(!GATED)("registry probe honesty (real SQL Server over TCP)", () => {
  it(
    "real login success → ok + signed_in → verified / 'Signed in'",
    async () => {
      const result = await probeUpstream(
        "sql_server",
        { server: SERVER, database: DATABASE, schema: "dbo", table: "app_settings" } as any,
        { ...PROBE_OPTS, getCredentials: creds() },
      );
      expect(result.status).toBe("ok");
      expect(result.verification).toBe("signed_in");

      const cls = classifyProbe(result.status, result.verification);
      expect(cls.state).toBe("verified");
      expect(cls.stateLabel).toBe("Signed in");
      expect(sanitizeProbeDetail(result.status, result.verification, result.message)).toBe(
        "Sign-in succeeded and the configured target was confirmed.",
      );
    },
    30_000,
  );

  it(
    "real wrong password → authentication failure fingerprint, sanitized detail leaks nothing",
    async () => {
      const result = await probeUpstream(
        "sql_server",
        { server: SERVER, database: DATABASE, schema: "dbo", table: "app_settings" } as any,
        { ...PROBE_OPTS, getCredentials: creds({ password: `${PASSWORD}-wrong-${TAG}` }) },
      );
      expect(result.status).toBe("unreachable");
      expect(result.verification).toBe("none");
      // The honesty claim mocks can't make: REAL tedious wording trips the
      // shared auth fingerprint (ELOGIN / "Login failed ...").
      expect(AUTH_FAILURE_FINGERPRINT.test(result.message)).toBe(true);

      const cls = classifyProbe(result.status, result.verification);
      expect(cls.state).toBe("failed");
      const sanitized = sanitizeProbeDetail(result.status, result.verification, result.message);
      expect(sanitized).toBe(
        "The upstream rejected the stored sign-in (authentication failure). Update the probe credential in the registry.",
      );
      // Raw driver text (which names the login) never survives the sanitizer.
      expect(sanitized).not.toMatch(/login failed/i);
      if (USER) expect(sanitized.toLowerCase()).not.toContain(`'${USER.toLowerCase()}'`);
    },
    30_000,
  );

  it(
    "real missing table → table_missing + signed_in ('sign-in OK, target missing')",
    async () => {
      const result = await probeUpstream(
        "sql_server",
        { server: SERVER, database: DATABASE, schema: "dbo", table: `zz_${TAG}_absent` } as any,
        { ...PROBE_OPTS, getCredentials: creds() },
      );
      expect(result.status).toBe("table_missing");
      // The login itself succeeded — that nuance must survive the driver.
      expect(result.verification).toBe("signed_in");

      const cls = classifyProbe(result.status, result.verification);
      expect(cls.state).toBe("failed"); // status is still a failure state
      expect(sanitizeProbeDetail(result.status, result.verification, result.message)).toBe(
        "Sign-in succeeded, but the configured target was not found at the upstream.",
      );
    },
    30_000,
  );

  it(
    "dead endpoint (stopped container) → unreachable + none, safe network detail",
    async () => {
      const result = await probeUpstream(
        "sql_server",
        // Nothing listens here — same failure class as a stopped container.
        { server: "127.0.0.1,59999", database: DATABASE, schema: "dbo", table: "app_settings" } as any,
        { ...PROBE_OPTS, getCredentials: creds(), timeoutMs: 5_000 },
      );
      expect(result.status).toBe("unreachable");
      expect(result.verification).toBe("none");
      // Must NOT read as an auth problem.
      expect(AUTH_FAILURE_FINGERPRINT.test(result.message)).toBe(false);

      const cls = classifyProbe(result.status, result.verification);
      expect(cls.state).toBe("failed");
      const sanitized = sanitizeProbeDetail(result.status, result.verification, result.message);
      expect(sanitized).toMatch(/^Connection failed/);
      // Sanitized detail is template text: no host, no port, no raw driver prose.
      expect(sanitized).not.toContain("127.0.0.1");
      expect(sanitized).not.toContain("59999");
    },
    30_000,
  );

  it(
    "probeRegistry preserves entry ids and order across mixed real outcomes",
    async () => {
      const results = await probeRegistry(
        [
          {
            id: "good",
            upstreamKind: "sql_server",
            upstreamConfig: { server: SERVER, database: DATABASE, schema: "dbo", table: "app_settings" },
          },
          {
            id: "dead",
            upstreamKind: "sql_server",
            upstreamConfig: { server: "127.0.0.1,59999", database: DATABASE, schema: "dbo", table: "app_settings" },
          },
        ] as any,
        { ...PROBE_OPTS, getCredentials: creds(), timeoutMs: 5_000 },
      );
      expect(results.map((r) => r.id)).toEqual(["good", "dead"]);
      expect(results[0].status).toBe("ok");
      expect(results[0].verification).toBe("signed_in");
      expect(results[1].status).toBe("unreachable");
    },
    45_000,
  );
});
