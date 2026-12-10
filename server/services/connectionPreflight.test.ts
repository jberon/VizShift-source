/**
 * Task #414 — connection preflight ladder: error→guidance mapping and
 * runner behavior.
 *
 * The two invariants under test everywhere:
 *   1. every failure names the fix in the counterpart's language
 *      (setting + portal + owner), and
 *   2. RAW driver text never appears anywhere in the report — only bare
 *      codes. Raw messages can name login users (probe-message export
 *      boundary), so each case plants a sentinel and asserts absence.
 */
import { describe, expect, it } from "vitest";

import type { QvdUpstreamConfig, QvdUpstreamKind } from "@shared/schema";
import {
  classifyDriverOutcome,
  classifyDnsFailure,
  classifyTcpFailure,
  deriveOverall,
  describePreflightTarget,
  extractErrorCode,
  runConnectionPreflight,
  type PreflightDeps,
} from "./connectionPreflight";

const FABRIC_CFG: QvdUpstreamConfig = {
  server: "corp-wh.datawarehouse.fabric.microsoft.com,1433",
  database: "WH_Claims",
  schema: "dbo",
  table: "CLAIMS_FACT",
};

const SQL_CFG: QvdUpstreamConfig = {
  server: "sql-prod.corp.example.org",
  database: "EDW",
  schema: "dbo",
  table: "CLAIMS",
};

/** Sentinel that must NEVER survive into a report. */
const RAW = "user 'CORP\\svc_probe_secretname'";

function textOf(v: unknown): string {
  return JSON.stringify(v);
}

const okDeps = (
  overrides: Partial<PreflightDeps> = {},
): PreflightDeps => ({
  dnsLookup: async () => [{ address: "203.0.113.7", family: 4 }],
  tcpProbe: async () => ({ ok: true }),
  dbProbe: async () => ({ supported: true, ok: true, detail: "SELECT TOP 0 succeeded" }),
  getCredentials: async () => ({ user: "cid", password: "secret", tenantId: "tid" }),
  ...overrides,
});

describe("describePreflightTarget / extractErrorCode", () => {
  it("describes db.schema.table and falls back honestly", () => {
    expect(describePreflightTarget("sql_server", SQL_CFG)).toBe("EDW.dbo.CLAIMS");
    expect(describePreflightTarget("oracle", { tnsName: "EDW_PROD" })).toBe(
      "TNS alias EDW_PROD",
    );
    expect(describePreflightTarget("sql_server", { query: "SELECT 1" })).toContain(
      "custom probe query",
    );
    expect(describePreflightTarget("sql_server", {})).toContain("no probe object");
  });

  it("extracts bare codes without carrying messages", () => {
    expect(extractErrorCode("ELOGIN: Login failed for user 'x'")).toBe("ELOGIN");
    expect(extractErrorCode("connect failed AADSTS7000215: Invalid client secret")).toBe(
      "AADSTS7000215",
    );
    expect(extractErrorCode("ORA-01017: invalid username/password")).toBe("ORA-01017");
    expect(extractErrorCode("no code here")).toBeUndefined();
  });

  it("export boundary: an unrecognized leading token is NEVER exported as a code", () => {
    // A driver message can lead with ANYTHING — usernames, tenant labels,
    // hostnames. Only allowlisted code shapes may cross the boundary.
    expect(extractErrorCode("svc_probe: access denied")).toBeUndefined();
    expect(extractErrorCode("j.doe-contoso: token rejected")).toBeUndefined();
    expect(extractErrorCode("wh.example.org: no route to host")).toBeUndefined();
    expect(extractErrorCode("SomeMixedCase: rejected")).toBeUndefined();
    // …while structured codes still pass.
    expect(extractErrorCode("ECONNREFUSED: connection refused")).toBe("ECONNREFUSED");
    expect(extractErrorCode("HANDSHAKE_SSL_ERROR: certificate problem")).toBe(
      "HANDSHAKE_SSL_ERROR",
    );
    expect(extractErrorCode("28P01: password authentication failed")).toBe("28P01");
    expect(extractErrorCode("1045: Access denied for user")).toBe("1045");
  });
});

describe("classifyDriverOutcome — Entra (AADSTS) token rejections", () => {
  it("maps AADSTS7000215 to a bad-secret fix naming Certificates & secrets", () => {
    const out = classifyDriverOutcome("fabric_warehouse", FABRIC_CFG, null, {
      supported: true,
      ok: false,
      error: `ELOGIN: AADSTS7000215: Invalid client secret provided for ${RAW}`,
    });
    expect(out.auth.status).toBe("fail");
    expect(out.auth.code).toBe("AADSTS7000215");
    expect(out.auth.fix?.setting).toContain("Certificates & secrets");
    expect(out.auth.fix?.owner).toContain("Entra");
    // Token request failed BEFORE any warehouse connection — TLS unproven.
    expect(out.tls.status).toBe("skipped");
    expect(out.query.status).toBe("skipped");
    expect(textOf(out)).not.toContain(RAW);
  });

  it("maps AADSTS700027 (certificate mode) to an upload-the-cert fix", () => {
    const out = classifyDriverOutcome("fabric_warehouse", FABRIC_CFG, null, {
      supported: true,
      ok: false,
      error:
        "ELOGIN: AADSTS700027: Client assertion contains an invalid signature. [Reason - The key was not found., Thumbprint of key used by client: '7F3A9C0DE45B121D9E6B4C8A2F0D3E5A6B7C8D9E'.]",
    });
    expect(out.auth.status).toBe("fail");
    expect(out.auth.code).toBe("AADSTS700027");
    expect(out.auth.detail).toContain(
      "thumbprint is not registered on the app registration",
    );
    expect(out.auth.fix?.setting).toContain(".crt");
    expect(out.auth.fix?.setting).toContain("Certificates & secrets");
    expect(out.auth.fix?.owner).toContain("Entra");
    // Targeted guidance, NOT the generic "look it up with the identity team" fallback.
    expect(out.auth.fix?.setting).not.toContain("identity team");
    // Token request failed BEFORE any warehouse connection — TLS unproven.
    expect(out.tls.status).toBe("skipped");
    expect(out.query.status).toBe("skipped");
    // The client cert thumbprint from the raw driver text never leaks.
    expect(textOf(out)).not.toContain("7F3A9C0DE45B121D9E6B4C8A2F0D3E5A6B7C8D9E");
  });

  it("maps AADSTS700016 to the wrong app/tenant pairing fix", () => {
    const out = classifyDriverOutcome("fabric_warehouse", FABRIC_CFG, null, {
      supported: true,
      ok: false,
      error: "AADSTS700016: Application with identifier 'x' was not found",
    });
    expect(out.auth.code).toBe("AADSTS700016");
    expect(out.auth.fix?.setting).toContain("Overview");
    expect(textOf(out)).not.toContain("identifier 'x'");
  });

  it("maps AADSTS90002 to a tenant-typo fix and unknown codes to a generic Entra fix", () => {
    const tenant = classifyDriverOutcome("fabric_warehouse", FABRIC_CFG, null, {
      supported: true,
      ok: false,
      error: "AADSTS90002: Tenant 'deadbeef' not found",
    });
    expect(tenant.auth.fix?.summary).toContain("typo");
    const generic = classifyDriverOutcome("fabric_warehouse", FABRIC_CFG, null, {
      supported: true,
      ok: false,
      error: "AADSTS501351: something new",
    });
    expect(generic.auth.code).toBe("AADSTS501351");
    expect(generic.auth.fix?.setting).toContain("AADSTS501351");
  });

  it("flags a stored Fabric credential missing its tenant ID", () => {
    const out = classifyDriverOutcome("fabric_warehouse", FABRIC_CFG, null, {
      supported: true,
      ok: false,
      error:
        "stored credential is missing tenantId — Entra service-principal sign-in needs tenant ID + client ID + client secret",
    });
    expect(out.auth.status).toBe("fail");
    expect(out.auth.code).toBe("MISSING_TENANT_ID");
    expect(out.auth.fix?.setting).toContain("Probe credentials tab");
  });
});

describe("classifyDriverOutcome — post-token sign-in rejections", () => {
  it("fabric ELOGIN names the tenant setting AND the workspace role", () => {
    const out = classifyDriverOutcome("fabric_warehouse", FABRIC_CFG, null, {
      supported: true,
      ok: false,
      error: `ELOGIN: Login failed for ${RAW}`,
    });
    expect(out.auth.status).toBe("fail");
    expect(out.auth.fix?.setting).toContain("Service principals can use Fabric APIs");
    expect(out.auth.fix?.setting).toContain("Viewer");
    expect(out.auth.fix?.owner).toContain("tenant admin");
    // TDS login happens inside the established channel — TLS was proven.
    expect(out.tls.status).toBe("pass");
    expect(textOf(out)).not.toContain(RAW);
  });

  it("on-prem SQL Server ELOGIN gets DBA wording, not Fabric wording", () => {
    const out = classifyDriverOutcome("sql_server", SQL_CFG, null, {
      supported: true,
      ok: false,
      error: `ELOGIN: Login failed for ${RAW}`,
    });
    expect(out.auth.status).toBe("fail");
    expect(out.auth.fix?.owner).toBe("DBA.");
    expect(textOf(out)).not.toContain("Fabric");
    expect(textOf(out)).not.toContain(RAW);
  });

  it("postgres 28P01 and mysql 1045 land on the sign-in stage without raw text", () => {
    const pg = classifyDriverOutcome("postgres", SQL_CFG, null, {
      supported: true,
      ok: false,
      error: `28P01: password authentication failed for ${RAW}`,
    });
    expect(pg.auth.status).toBe("fail");
    expect(pg.auth.code).toBe("28P01");
    const my = classifyDriverOutcome("mysql", SQL_CFG, null, {
      supported: true,
      ok: false,
      error: `1045: Access denied for ${RAW} (using password: YES)`,
    });
    expect(my.auth.status).toBe("fail");
    expect(textOf(pg)).not.toContain(RAW);
    expect(textOf(my)).not.toContain(RAW);
  });

  it("oracle ORA-01017 fails sign-in with the TLS stage honestly skipped", () => {
    const out = classifyDriverOutcome("oracle", { server: "ora:1521", serviceName: "EDW" }, null, {
      supported: true,
      ok: false,
      error: "ORA-01017: invalid username/password; logon denied",
    });
    expect(out.auth.status).toBe("fail");
    expect(out.tls.status).toBe("skipped");
    expect(out.tls.detail).toContain("Oracle");
  });
});

describe("classifyDriverOutcome — TLS failures", () => {
  it("fabric cert failure names TLS inspection and forbids skipping validation", () => {
    const out = classifyDriverOutcome("fabric_warehouse", FABRIC_CFG, null, {
      supported: true,
      ok: false,
      error:
        "DEPTH_ZERO_SELF_SIGNED_CERT: self-signed certificate — the server presented a certificate this host does not trust",
    });
    expect(out.tls.status).toBe("fail");
    expect(out.tls.fix?.setting).toContain("TLS inspection");
    expect(out.tls.fix?.setting).toContain("never");
    expect(out.auth.status).toBe("skipped");
  });

  it("on-prem cert failure offers the CA install or the per-credential trust opt-in", () => {
    const out = classifyDriverOutcome("sql_server", SQL_CFG, null, {
      supported: true,
      ok: false,
      error: "ESOCKET: unable to verify the first certificate",
    });
    expect(out.tls.status).toBe("fail");
    expect(out.tls.fix?.setting).toContain("trust server certificate");
  });

  it("mysql HANDSHAKE_SSL_ERROR is classified as a certificate problem", () => {
    const out = classifyDriverOutcome("mysql", SQL_CFG, null, {
      supported: true,
      ok: false,
      error: "HANDSHAKE_SSL_ERROR: certificate verify failed",
    });
    expect(out.tls.status).toBe("fail");
  });

  it("tls_unavailable (fail-closed) names the Allow-unencrypted opt-in", () => {
    const out = classifyDriverOutcome("postgres", SQL_CFG, null, {
      supported: true,
      ok: false,
      error:
        'tls_unavailable: the server does not offer TLS and unencrypted connections are off by default — enable "Allow unencrypted connection" on the stored credential to permit plaintext for this host',
    });
    expect(out.tls.status).toBe("fail");
    expect(out.tls.code).toBe("tls_unavailable");
    expect(out.tls.fix?.setting).toContain("Allow unencrypted connection");
  });

  it("mid-handshake drops land on TLS with network wording", () => {
    const out = classifyDriverOutcome("sql_server", SQL_CFG, null, {
      supported: true,
      ok: false,
      error: "ESOCKET: read ECONNRESET",
    });
    expect(out.tls.status).toBe("fail");
    expect(out.tls.detail).toContain("after the TCP port opened");
  });
});

describe("classifyDriverOutcome — wrong database vs object missing", () => {
  it("SQL Server 4060 goes to the query stage even though its text says 'login failed'", () => {
    const out = classifyDriverOutcome("fabric_warehouse", FABRIC_CFG, null, {
      supported: true,
      ok: false,
      error: `4060: Cannot open database "WH_Bad" requested by the login. The login failed for ${RAW}.`,
    });
    expect(out.query.status).toBe("fail");
    expect(out.auth.status).toBe("pass");
    expect(out.query.fix?.setting).toContain("warehouse name");
    expect(textOf(out)).not.toContain(RAW);
  });

  it("postgres 3D000 maps to wrong-database guidance", () => {
    const out = classifyDriverOutcome("postgres", SQL_CFG, null, {
      supported: true,
      ok: false,
      error: '3D000: database "edw_typo" does not exist',
    });
    expect(out.query.status).toBe("fail");
    expect(out.auth.status).toBe("pass");
  });

  it("tableMissing lands on the query stage with sign-in proven", () => {
    const out = classifyDriverOutcome("sql_server", SQL_CFG, null, {
      supported: true,
      ok: false,
      tableMissing: true,
      error: "208: Invalid object name 'dbo.CLAIMS'.",
    });
    expect(out.tls.status).toBe("pass");
    expect(out.auth.status).toBe("pass");
    expect(out.query.status).toBe("fail");
    expect(out.query.fix?.setting).toContain("rebind");
  });

  it("oracle ORA-12154 tableMissing does NOT claim sign-in was proven", () => {
    const out = classifyDriverOutcome("oracle", { tnsName: "GONE_ALIAS" }, null, {
      supported: true,
      ok: false,
      tableMissing: true,
      error: "ORA-12154: TNS:could not resolve the connect identifier specified",
    });
    expect(out.query.status).toBe("fail");
    expect(out.auth.status).toBe("skipped");
  });
});

describe("classifyDriverOutcome — success TLS honesty", () => {
  it("fabric success claims validated Microsoft-issued certificate", () => {
    const out = classifyDriverOutcome("fabric_warehouse", FABRIC_CFG, null, {
      supported: true,
      ok: true,
      detail: "SELECT TOP 0 succeeded",
    });
    expect(out.tls.status).toBe("pass");
    expect(out.tls.detail).toContain("Microsoft-issued");
    expect(out.auth.status).toBe("pass");
    expect(out.query.status).toBe("pass");
  });

  it("trust-server-certificate success never claims the cert was validated", () => {
    const out = classifyDriverOutcome(
      "sql_server",
      SQL_CFG,
      { trustServerCertificate: true },
      { supported: true, ok: true, detail: "SELECT TOP 0 succeeded" },
    );
    expect(out.tls.status).toBe("pass");
    expect(out.tls.detail).toContain("NOT validated");
  });

  it("plaintext-allowed success marks the TLS stage skipped, not passed", () => {
    const out = classifyDriverOutcome("mysql", SQL_CFG, { allowPlaintext: true }, {
      supported: true,
      ok: true,
      detail: "SELECT … LIMIT 0 succeeded (no TLS — plaintext allowed by stored credential)",
    });
    expect(out.tls.status).toBe("skipped");
    expect(out.tls.detail).toContain("plaintext");
  });

  it("unclassifiable failures stay honest — no guessed fix, code preserved", () => {
    const out = classifyDriverOutcome("sql_server", SQL_CFG, null, {
      supported: true,
      ok: false,
      error: "XYZZY: gremlins in the wire",
    });
    expect(out.tls.status).toBe("fail");
    expect(out.tls.code).toBe("XYZZY");
    expect(out.tls.detail).toContain("could not classify");
    expect(textOf(out)).not.toContain("gremlins");
  });
});

describe("classifyDnsFailure / classifyTcpFailure", () => {
  it("fabric ENOTFOUND points at the SQL connection string in the Fabric portal", () => {
    const slice = classifyDnsFailure("fabric_warehouse", "typo-wh.example.com", "ENOTFOUND");
    expect(slice.status).toBe("fail");
    expect(slice.fix?.setting).toContain("SQL connection string");
  });

  it("on-prem ENOTFOUND suggests FQDN + DNS team; resolver outages are separated", () => {
    const notFound = classifyDnsFailure("sql_server", "sqlhost", "ENOTFOUND");
    expect(notFound.fix?.setting).toContain("fully-qualified");
    const resolverDown = classifyDnsFailure("sql_server", "sqlhost", "EAI_AGAIN");
    expect(resolverDown.detail).toContain("resolver");
  });

  it("fabric TCP timeout names egress 1433 to the Fabric wildcard host", () => {
    const slice = classifyTcpFailure(
      "fabric_warehouse",
      "wh.datawarehouse.fabric.microsoft.com",
      1433,
      "timeout after 4000ms",
    );
    expect(slice.status).toBe("fail");
    expect(slice.fix?.setting).toContain("outbound TCP 1433");
    expect(slice.fix?.setting).toContain("datawarehouse.fabric.microsoft.com");
  });

  it("ECONNREFUSED is distinguished from a silent drop", () => {
    const refused = classifyTcpFailure("sql_server", "h", 1433, "connect ECONNREFUSED 10.0.0.5:1433");
    expect(refused.code).toBe("ECONNREFUSED");
    expect(refused.detail).toContain("refused");
    const dropped = classifyTcpFailure("sql_server", "h", 1433, "timeout after 4000ms");
    expect(dropped.code).toBe("ETIMEDOUT");
    expect(dropped.detail).toContain("dropping");
  });
});

describe("runConnectionPreflight — the ladder", () => {
  it("green path: all five stages pass and the overall word is Signed in", async () => {
    const report = await runConnectionPreflight("fabric_warehouse", FABRIC_CFG, okDeps());
    expect(report.stages.map((s) => s.stage)).toEqual(["dns", "tcp", "tls", "auth", "query"]);
    expect(report.stages.every((s) => s.status === "pass")).toBe(true);
    expect(report.overall.label).toBe("Signed in");
    expect(report.credential.stored).toBe(true);
  });

  it("DNS failure stops the ladder; later stages read not-reached", async () => {
    const report = await runConnectionPreflight(
      "fabric_warehouse",
      FABRIC_CFG,
      okDeps({
        dnsLookup: async () => {
          throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
        },
      }),
    );
    expect(report.stages[0].status).toBe("fail");
    expect(report.stages.slice(1).every((s) => s.status === "skipped")).toBe(true);
    expect(report.overall.label).toBe("Failed");
  });

  it("TCP failure stops the ladder with egress guidance", async () => {
    const report = await runConnectionPreflight(
      "fabric_warehouse",
      FABRIC_CFG,
      okDeps({ tcpProbe: async () => ({ ok: false, error: "timeout after 4000ms" }) }),
    );
    expect(report.stages[1].status).toBe("fail");
    expect(report.stages[1].fix?.setting).toContain("outbound TCP 1433");
    expect(report.overall.label).toBe("Failed");
  });

  it("SQL Server host\\instance targets the HOST on the default port (canonical parser)", async () => {
    const seen: Array<{ host: string; port: number }> = [];
    const report = await runConnectionPreflight(
      "sql_server",
      { ...SQL_CFG, server: "sql01\\MSSQLSERVER" },
      okDeps({
        dnsLookup: async (host) => {
          seen.push({ host, port: -1 });
          return [{ address: "10.0.0.5", family: 4 }];
        },
        tcpProbe: async (host, port) => {
          seen.push({ host, port });
          return { ok: true };
        },
      }),
    );
    expect(report.target.host).toBe("sql01");
    expect(report.target.port).toBe(1433);
    expect(seen).toContainEqual({ host: "sql01", port: -1 });
    expect(seen).toContainEqual({ host: "sql01", port: 1433 });
    expect(report.stages[0].status).toBe("pass");
    expect(report.stages[1].status).toBe("pass");
  });

  it("strips SQL Server protocol prefixes (tcp:/np:) like the Validate probe", async () => {
    const withTcp = await runConnectionPreflight(
      "sql_server",
      { ...SQL_CFG, server: "tcp:wh.example.org,1533" },
      okDeps(),
    );
    expect(withTcp.target.host).toBe("wh.example.org");
    expect(withTcp.target.port).toBe(1533);

    const withNp = await runConnectionPreflight(
      "sql_server",
      { ...SQL_CFG, server: "np:fileserver01" },
      okDeps(),
    );
    expect(withNp.target.host).toBe("fileserver01");
    expect(withNp.target.port).toBe(1433);
  });

  it("an unparseable server value fails DNS with CONFIG — never a bogus lookup", async () => {
    const report = await runConnectionPreflight(
      "sql_server",
      { ...SQL_CFG, server: "tcp:" },
      okDeps({
        dnsLookup: async () => {
          throw new Error("must not be called for an unparseable server");
        },
      }),
    );
    expect(report.stages[0].status).toBe("fail");
    expect(report.stages[0].code).toBe("CONFIG");
    expect(report.stages[0].detail).toContain("no usable host");
    expect(report.stages.slice(1).every((s) => s.status === "skipped")).toBe(true);
  });

  it("an IP-literal server skips the DNS lookup entirely", async () => {
    const report = await runConnectionPreflight(
      "sql_server",
      { ...SQL_CFG, server: "10.20.30.40,1433" },
      okDeps({
        dnsLookup: async () => {
          throw new Error("must not be called for IP literals");
        },
      }),
    );
    expect(report.stages[0].status).toBe("pass");
    expect(report.stages[0].detail).toContain("IP literal");
  });

  it("no stored credential → sign-in stages skipped, overall Reachable only", async () => {
    const report = await runConnectionPreflight(
      "sql_server",
      SQL_CFG,
      okDeps({ getCredentials: async () => null }),
    );
    expect(report.stages[2].status).toBe("skipped");
    expect(report.stages[3].fix?.setting).toContain("Probe credentials tab");
    expect(report.overall.label).toBe("Reachable only");
    expect(report.credential.stored).toBe(false);
  });

  it("driver unavailable → sign-in stages not_supported, overall Reachable only", async () => {
    const report = await runConnectionPreflight(
      "oracle",
      { server: "ora.corp.example.org:1521", serviceName: "EDW" },
      okDeps({ dbProbe: async () => ({ supported: false }) }),
    );
    expect(report.stages[3].status).toBe("not_supported");
    expect(report.overall.label).toBe("Reachable only");
  });

  it("auth failure → overall Failed, and raw driver text is absent from the whole report", async () => {
    const report = await runConnectionPreflight(
      "fabric_warehouse",
      FABRIC_CFG,
      okDeps({
        dbProbe: async () => ({
          supported: true,
          ok: false,
          error: `ELOGIN: Login failed for ${RAW}`,
        }),
      }),
    );
    expect(report.stages[3].status).toBe("fail");
    expect(report.overall.label).toBe("Failed");
    expect(textOf(report)).not.toContain(RAW);
  });

  it("non-SQL kinds get an honest all-not-supported ladder", async () => {
    const report = await runConnectionPreflight("csv", { filePath: "/data/x.csv" }, okDeps());
    expect(report.stages.every((s) => s.status === "not_supported")).toBe(true);
    expect(report.overall.label).toBe("Not supported");
  });

  it("TNS-only Oracle without credentials proves nothing → overall Not tested", async () => {
    const report = await runConnectionPreflight(
      "oracle",
      { tnsName: "EDW_PROD" },
      okDeps({ getCredentials: async () => null }),
    );
    expect(report.stages[0].status).toBe("skipped");
    expect(report.stages[1].status).toBe("skipped");
    expect(report.overall.label).toBe("Not tested");
  });

  it("a missing server field fails the DNS stage with config guidance", async () => {
    const report = await runConnectionPreflight("sql_server", { table: "T" }, okDeps());
    expect(report.stages[0].status).toBe("fail");
    expect(report.stages[0].code).toBe("CONFIG");
    expect(report.overall.label).toBe("Failed");
  });

  it("a throwing driver is classified, never quoted", async () => {
    const report = await runConnectionPreflight(
      "sql_server",
      SQL_CFG,
      okDeps({
        dbProbe: async () => {
          throw Object.assign(new Error(`kaboom ${RAW}`), { code: "ESOCKET" });
        },
      }),
    );
    expect(report.stages[2].status).toBe("fail");
    expect(textOf(report)).not.toContain(RAW);
    expect(textOf(report)).not.toContain("kaboom");
  });
});

describe("deriveOverall pairings", () => {
  it("query fail maps to the same pairing the drift probe uses for a missing target", async () => {
    const report = await runConnectionPreflight(
      "sql_server",
      SQL_CFG,
      okDeps({
        dbProbe: async () => ({
          supported: true,
          ok: false,
          tableMissing: true,
          error: "208: Invalid object name",
        }),
      }),
    );
    expect(report.overall.label).toBe("Failed");
    expect(report.stages[4].status).toBe("fail");
    // deriveOverall is also exported directly — spot-check the pairing.
    expect(deriveOverall(report.stages).key).toBe(report.overall.key);
  });
});
