/**
 * TLS posture tests for the Postgres/MySQL registry probes (the TDS
 * kinds pin their posture in code: encrypt is always on there).
 *
 * Drivers are mocked at module level — these tests pin the CONTRACT:
 *   - TLS is attempted first, with full certificate verification by
 *     default (and for mysql2, hostname verification via verifyIdentity
 *     — rejectUnauthorized alone checks only the chain)
 *   - trustServerCertificate relaxes verification only, never TLS itself
 *   - NO automatic plaintext fallback: the pre-auth "no TLS" signal
 *     fails closed unless the credential sets allowPlaintext
 *   - the permitted plaintext retry must fit inside the ORIGINAL probe
 *     deadline (a stalling peer can't grant itself a second window)
 *   - certificate-verification failures never downgrade, and surface an
 *     actionable hint naming the trust toggle
 *   - the transport actually used is disclosed in the success detail
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { FakePgClient, pgState, mysqlState, mysqlCreate } = vi.hoisted(() => {
  type Step = { connectError?: unknown; queryError?: unknown; delayMs?: number };
  const pgState = {
    plan: [] as Step[],
    calls: [] as Array<Record<string, unknown>>,
  };
  class FakePgClient {
    private step: Step;
    constructor(opts: Record<string, unknown>) {
      pgState.calls.push(opts);
      this.step = pgState.plan.shift() ?? {};
    }
    async connect() {
      if (this.step.delayMs) await new Promise((r) => setTimeout(r, this.step.delayMs));
      if (this.step.connectError) throw this.step.connectError;
    }
    async query(_sql: string) {
      if (this.step.queryError) throw this.step.queryError;
      return { rows: [] };
    }
    async end() {}
  }
  const mysqlState = {
    plan: [] as Step[],
    calls: [] as Array<Record<string, unknown>>,
  };
  const mysqlCreate = async (opts: Record<string, unknown>) => {
    mysqlState.calls.push(opts);
    const step = mysqlState.plan.shift() ?? {};
    if (step.delayMs) await new Promise((r) => setTimeout(r, step.delayMs));
    if (step.connectError) throw step.connectError;
    return {
      async query(_sql: string) {
        if (step.queryError) throw step.queryError;
        return [[], []];
      },
      async end() {},
    };
  };
  return { FakePgClient, pgState, mysqlState, mysqlCreate };
});

vi.mock("pg", () => ({ Client: FakePgClient, default: { Client: FakePgClient } }));
vi.mock("mysql2/promise", () => ({
  createConnection: mysqlCreate,
  default: { createConnection: mysqlCreate },
}));

import {
  defaultDbProbe,
  isNoTlsSupportError,
  isTlsCertVerificationError,
} from "./qvdRegistryDbProbe";

const PG_NO_TLS = () => new Error("The server does not support SSL connections");
const MYSQL_NO_TLS = () =>
  Object.assign(new Error("Server does not support secure connection"), {
    code: "HANDSHAKE_NO_SSL_SUPPORT",
  });

function probeInput(
  kind: "postgres" | "mysql",
  credExtra: Record<string, unknown> = {},
  timeoutMs = 5000,
) {
  return {
    kind,
    host: "db.internal",
    port: kind === "postgres" ? 5432 : 3306,
    credentials: { user: "probe", password: "pw", ...credExtra },
    cfg: { server: "db.internal", table: "orders" },
    timeoutMs,
  } as unknown as Parameters<typeof defaultDbProbe>[0];
}

beforeEach(() => {
  pgState.plan.length = 0;
  pgState.calls.length = 0;
  mysqlState.plan.length = 0;
  mysqlState.calls.length = 0;
});

describe("postgres probe TLS posture", () => {
  it("attempts TLS with full verification by default and discloses it", async () => {
    pgState.plan.push({});
    const r = await defaultDbProbe(probeInput("postgres"));
    expect(r).toMatchObject({ supported: true, ok: true });
    expect((r as { detail?: string }).detail).toContain("(TLS)");
    expect(pgState.calls).toHaveLength(1);
    expect(pgState.calls[0].ssl).toEqual({ rejectUnauthorized: true });
  });

  it("relaxes verification only (TLS stays on) when trustServerCertificate is set", async () => {
    pgState.plan.push({});
    const r = await defaultDbProbe(probeInput("postgres", { trustServerCertificate: true }));
    expect((r as { detail?: string }).detail).toContain("TLS, unverified certificate");
    expect(pgState.calls[0].ssl).toEqual({ rejectUnauthorized: false });
  });

  it("FAILS CLOSED on the no-TLS signal when plaintext was not explicitly allowed", async () => {
    pgState.plan.push({ connectError: PG_NO_TLS() });
    const r = await defaultDbProbe(probeInput("postgres"));
    expect(r).toMatchObject({ supported: true, ok: false });
    expect(pgState.calls).toHaveLength(1); // no plaintext attempt
    expect((r as { error?: string }).error).toContain("Allow unencrypted connection");
  });

  it("permits ONE plaintext retry when the credential opts in, and discloses it", async () => {
    pgState.plan.push({ connectError: PG_NO_TLS() });
    pgState.plan.push({});
    const r = await defaultDbProbe(probeInput("postgres", { allowPlaintext: true }));
    expect(r).toMatchObject({ supported: true, ok: true });
    expect((r as { detail?: string }).detail).toContain("plaintext allowed by stored credential");
    expect(pgState.calls).toHaveLength(2);
    expect(pgState.calls[0].ssl).toEqual({ rejectUnauthorized: true });
    expect("ssl" in pgState.calls[1]).toBe(false);
  });

  it("refuses the permitted retry when TLS negotiation ate the probe budget", async () => {
    // Peer stalls its pre-auth no-TLS answer: 300ms of a 400ms budget.
    pgState.plan.push({ connectError: PG_NO_TLS(), delayMs: 300 });
    const r = await defaultDbProbe(probeInput("postgres", { allowPlaintext: true }, 400));
    expect(r).toMatchObject({ supported: true, ok: false });
    expect(pgState.calls).toHaveLength(1); // second window denied
    expect((r as { error?: string }).error).toContain("consumed the probe budget");
  });

  it("never downgrades on a certificate-verification failure — even with allowPlaintext set", async () => {
    pgState.plan.push({
      connectError: Object.assign(new Error("self-signed certificate"), {
        code: "DEPTH_ZERO_SELF_SIGNED_CERT",
      }),
    });
    const r = await defaultDbProbe(probeInput("postgres", { allowPlaintext: true }));
    expect(r).toMatchObject({ supported: true, ok: false });
    expect(pgState.calls).toHaveLength(1); // no plaintext attempt
    expect((r as { error?: string }).error).toContain("trust server certificate");
  });

  it("does not retry (and does not hint) on an auth failure", async () => {
    pgState.plan.push({
      connectError: Object.assign(new Error('password authentication failed for user "probe"'), {
        code: "28P01",
      }),
    });
    const r = await defaultDbProbe(probeInput("postgres", { allowPlaintext: true }));
    expect(r).toMatchObject({ supported: true, ok: false });
    expect(pgState.calls).toHaveLength(1);
    expect((r as { error?: string }).error).not.toContain("trust server certificate");
  });

  it("still classifies tableMissing through the TLS path", async () => {
    pgState.plan.push({
      queryError: Object.assign(new Error('relation "orders" does not exist'), { code: "42P01" }),
    });
    const r = await defaultDbProbe(probeInput("postgres"));
    expect(r).toMatchObject({ supported: true, ok: false, tableMissing: true });
  });
});

describe("mysql probe TLS posture", () => {
  it("attempts TLS with chain AND hostname verification and discloses it", async () => {
    mysqlState.plan.push({});
    const r = await defaultDbProbe(probeInput("mysql"));
    expect(r).toMatchObject({ supported: true, ok: true });
    expect((r as { detail?: string }).detail).toContain("(TLS)");
    expect(mysqlState.calls).toHaveLength(1);
    // verifyIdentity is the hostname half — mysql2 installs a no-op
    // checkServerIdentity without it, so rejectUnauthorized alone would
    // accept a trusted cert issued for the WRONG host.
    expect(mysqlState.calls[0].ssl).toEqual({ rejectUnauthorized: true, verifyIdentity: true });
  });

  it("turns both verification halves off together under the self-signed opt-in", async () => {
    mysqlState.plan.push({});
    const r = await defaultDbProbe(probeInput("mysql", { trustServerCertificate: true }));
    expect((r as { detail?: string }).detail).toContain("TLS, unverified certificate");
    expect(mysqlState.calls[0].ssl).toEqual({ rejectUnauthorized: false, verifyIdentity: false });
  });

  it("FAILS CLOSED on HANDSHAKE_NO_SSL_SUPPORT without the plaintext opt-in", async () => {
    mysqlState.plan.push({ connectError: MYSQL_NO_TLS() });
    const r = await defaultDbProbe(probeInput("mysql"));
    expect(r).toMatchObject({ supported: true, ok: false });
    expect(mysqlState.calls).toHaveLength(1);
    expect((r as { error?: string }).error).toContain("Allow unencrypted connection");
  });

  it("permits the plaintext retry with the opt-in and discloses it", async () => {
    mysqlState.plan.push({ connectError: MYSQL_NO_TLS() });
    mysqlState.plan.push({});
    const r = await defaultDbProbe(probeInput("mysql", { allowPlaintext: true }));
    expect(r).toMatchObject({ supported: true, ok: true });
    expect((r as { detail?: string }).detail).toContain("plaintext allowed by stored credential");
    expect(mysqlState.calls).toHaveLength(2);
    expect("ssl" in mysqlState.calls[1]).toBe(false);
  });

  it("refuses the permitted retry when the no-TLS answer arrived too late", async () => {
    mysqlState.plan.push({ connectError: MYSQL_NO_TLS(), delayMs: 300 });
    const r = await defaultDbProbe(probeInput("mysql", { allowPlaintext: true }, 400));
    expect(r).toMatchObject({ supported: true, ok: false });
    expect(mysqlState.calls).toHaveLength(1);
    expect((r as { error?: string }).error).toContain("consumed the probe budget");
  });

  it("does not retry on access-denied", async () => {
    mysqlState.plan.push({
      connectError: Object.assign(new Error("Access denied for user 'probe'@'host'"), {
        code: "ER_ACCESS_DENIED_ERROR",
        errno: 1045,
      }),
    });
    const r = await defaultDbProbe(probeInput("mysql", { allowPlaintext: true }));
    expect(r).toMatchObject({ supported: true, ok: false });
    expect(mysqlState.calls).toHaveLength(1);
  });
});

describe("TLS error classification", () => {
  it("recognizes the pg and mysql no-TLS signals", () => {
    expect(isNoTlsSupportError(PG_NO_TLS())).toBe(true);
    expect(isNoTlsSupportError(MYSQL_NO_TLS())).toBe(true);
  });

  it("does not treat timeouts, auth failures, or cert failures as no-TLS", () => {
    expect(isNoTlsSupportError(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }))).toBe(false);
    expect(isNoTlsSupportError(new Error('password authentication failed for user "probe"'))).toBe(false);
    expect(
      isNoTlsSupportError(
        Object.assign(new Error("self-signed certificate"), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" }),
      ),
    ).toBe(false);
    expect(isNoTlsSupportError(null)).toBe(false);
  });

  it("recognizes the certificate-verification failure family", () => {
    for (const code of [
      "SELF_SIGNED_CERT_IN_CHAIN",
      "CERT_HAS_EXPIRED",
      "ERR_TLS_CERT_ALTNAME_INVALID",
    ]) {
      expect(isTlsCertVerificationError(Object.assign(new Error("x"), { code }))).toBe(true);
    }
    expect(isTlsCertVerificationError(new Error("unable to verify the first certificate"))).toBe(true);
    expect(
      isTlsCertVerificationError(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" })),
    ).toBe(false);
  });
});
