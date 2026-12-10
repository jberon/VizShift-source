import { describe, it, expect } from "vitest";
import {
  parseHostPort,
  probeUpstream,
  probeRegistry,
  type FsProbeFn,
  type TcpProbeFn,
} from "./qvdRegistryProbe";

const okTcp: TcpProbeFn = async () => ({ ok: true });
const refusedTcp: TcpProbeFn = async () => ({ ok: false, error: "ECONNREFUSED" });
const timeoutTcp: TcpProbeFn = async (_h, _p, t) => ({
  ok: false,
  error: `timeout after ${t}ms`,
});
const fsExists: FsProbeFn = async () => ({ exists: true });
const fsMissing: FsProbeFn = async () => ({ exists: false, error: "ENOENT" });
const fsDenied: FsProbeFn = async () => ({ exists: false, error: "EACCES" });

describe("qvdRegistryProbe / parseHostPort", () => {
  it("bare host uses default port", () => {
    expect(parseHostPort("warehouse", 1433)).toEqual({ host: "warehouse", port: 1433 });
  });
  it("SQL Server host,port form", () => {
    expect(parseHostPort("warehouse,1500", 1433)).toEqual({ host: "warehouse", port: 1500 });
  });
  it("host:port form", () => {
    expect(parseHostPort("warehouse:5433", 5432)).toEqual({ host: "warehouse", port: 5433 });
  });
  it("strips tcp: prefix", () => {
    expect(parseHostPort("tcp:warehouse,1433", 1433)).toEqual({ host: "warehouse", port: 1433 });
  });
  it("drops named instance suffix (\\SQLEXPRESS)", () => {
    expect(parseHostPort("warehouse\\SQLEXPRESS", 1433)).toEqual({ host: "warehouse", port: 1433 });
  });
  it("rejects empty", () => {
    expect(parseHostPort("", 1433)).toBeNull();
    expect(parseHostPort("   ", 1433)).toBeNull();
  });
  it("ignores nonsense port and falls back to default", () => {
    expect(parseHostPort("warehouse:abc", 1433)).toEqual({ host: "warehouse:abc", port: 1433 });
  });
});

describe("qvdRegistryProbe / probeUpstream — DB kinds", () => {
  it("sql_server reachable → ok with informational message", async () => {
    const r = await probeUpstream(
      "sql_server",
      { server: "warehouse", database: "EDW", table: "fact_sales" },
      { tcpProbe: okTcp },
    );
    expect(r.status).toBe("ok");
    expect(r.message).toMatch(/warehouse:1433/);
    expect(r.message).toMatch(/table existence not verified/);
  });
  it("postgres unreachable → unreachable with error message", async () => {
    const r = await probeUpstream(
      "postgres",
      { server: "db.example.com", database: "x", table: "y" },
      { tcpProbe: refusedTcp },
    );
    expect(r.status).toBe("unreachable");
    expect(r.message).toMatch(/ECONNREFUSED/);
  });
  it("mysql honours custom port from server field", async () => {
    let captured: { host: string; port: number } | null = null;
    const tcp: TcpProbeFn = async (host, port) => {
      captured = { host, port };
      return { ok: true };
    };
    await probeUpstream(
      "mysql",
      { server: "db,3307", database: "x", table: "y" },
      { tcpProbe: tcp },
    );
    expect(captured).toEqual({ host: "db", port: 3307 });
  });
  it("oracle with TNS-only and no creds → not_supported (Task #63 message)", async () => {
    const r = await probeUpstream(
      "oracle",
      { tnsName: "PROD", table: "X" },
      { tcpProbe: okTcp },
    );
    expect(r.status).toBe("not_supported");
    expect(r.message).toMatch(/probe credentials/i);
  });
  it("oracle with server probes TCP", async () => {
    const r = await probeUpstream(
      "oracle",
      { server: "ora", table: "X" },
      { tcpProbe: okTcp },
    );
    expect(r.status).toBe("ok");
  });
  it("odbc → not_supported", async () => {
    const r = await probeUpstream("odbc", { dsn: "MyDsn", query: "SELECT 1" });
    expect(r.status).toBe("not_supported");
    expect(r.message).toMatch(/MyDsn/);
  });
  it("fabric_warehouse without creds → TCP ok + sign-in-not-verified note (never 'unknown kind')", async () => {
    const r = await probeUpstream(
      "fabric_warehouse",
      {
        server: "abc123.datawarehouse.fabric.microsoft.com",
        database: "GoldWH",
        table: "EncounterFacts",
      },
      { tcpProbe: okTcp },
    );
    expect(r.status).toBe("ok");
    expect(r.message).toMatch(/sign-in not verified/i);
    // Task #418: the hint names all three Entra modes, not just the
    // client-secret service principal.
    expect(r.message).toMatch(/client secret, certificate, or managed identity/i);
    expect(r.message).not.toMatch(/unknown/i);
  });
  it("fabric_warehouse creds WITHOUT tenantId → TCP fallback with actionable note; driver never invoked", async () => {
    let driverCalled = false;
    const r = await probeUpstream(
      "fabric_warehouse",
      { server: "abc123.datawarehouse.fabric.microsoft.com,1433", database: "GoldWH", table: "T" },
      {
        tcpProbe: okTcp,
        getCredentials: async () => ({ user: "client-id", password: "secret" }),
        dbProbe: async () => {
          driverCalled = true;
          return { supported: true, ok: false, error: "should never run" };
        },
      },
    );
    expect(r.status).toBe("ok");
    expect(r.message).toMatch(/missing the Entra tenant ID/i);
    expect(driverCalled).toBe(false);
  });
  it("fabric_warehouse certificate creds without PEM → actionable note; driver never invoked (Task #418)", async () => {
    let driverCalled = false;
    const r = await probeUpstream(
      "fabric_warehouse",
      { server: "abc123.datawarehouse.fabric.microsoft.com", database: "GoldWH", table: "T" },
      {
        tcpProbe: okTcp,
        getCredentials: async () => ({
          user: "client-id",
          password: "",
          tenantId: "tid",
          authMode: "certificate",
        }),
        dbProbe: async () => {
          driverCalled = true;
          return { supported: true, ok: true };
        },
      },
    );
    expect(r.status).toBe("ok");
    expect(r.message).toMatch(/missing its PEM certificate/i);
    expect(driverCalled).toBe(false);
  });
  it("fabric_warehouse default_azure creds without tenantId reach the driver (Task #418)", async () => {
    let sawCreds: any = null;
    const r = await probeUpstream(
      "fabric_warehouse",
      { server: "abc123.datawarehouse.fabric.microsoft.com", database: "GoldWH", table: "T" },
      {
        tcpProbe: okTcp,
        getCredentials: async () => ({ user: "", password: "", authMode: "default_azure" }),
        dbProbe: async (input) => {
          sawCreds = input.credentials;
          return {
            supported: true,
            ok: true,
            detail: "SELECT TOP 0 succeeded (Entra managed identity / environment)",
          };
        },
      },
    );
    expect(r.status).toBe("ok");
    expect(r.message).toMatch(/verified/);
    expect(sawCreds?.authMode).toBe("default_azure");
  });
  it("fabric_warehouse creds WITH tenantId → credentialed probe verified", async () => {
    const r = await probeUpstream(
      "fabric_warehouse",
      { server: "abc123.datawarehouse.fabric.microsoft.com", database: "GoldWH", table: "T" },
      {
        tcpProbe: okTcp,
        getCredentials: async () => ({ user: "client-id", password: "secret", tenantId: "tid" }),
        dbProbe: async () => ({
          supported: true,
          ok: true,
          detail: "SELECT TOP 0 succeeded (Entra service principal)",
        }),
      },
    );
    expect(r.status).toBe("ok");
    expect(r.message).toMatch(/verified/);
  });
  it("fabric_warehouse credentialed probe maps tableMissing", async () => {
    const r = await probeUpstream(
      "fabric_warehouse",
      { server: "abc123.datawarehouse.fabric.microsoft.com", database: "GoldWH", table: "Gone" },
      {
        tcpProbe: okTcp,
        getCredentials: async () => ({ user: "client-id", password: "secret", tenantId: "tid" }),
        dbProbe: async () => ({ supported: true, ok: false, tableMissing: true, error: "Invalid object name 'Gone'" }),
      },
    );
    expect(r.status).toBe("table_missing");
  });
  it("fabric_warehouse with no server → error", async () => {
    const r = await probeUpstream("fabric_warehouse", { database: "GoldWH" }, { tcpProbe: okTcp });
    expect(r.status).toBe("error");
  });
  it("sql_server timeout → unreachable", async () => {
    const r = await probeUpstream(
      "sql_server",
      { server: "slow", database: "x", table: "y" },
      { tcpProbe: timeoutTcp, timeoutMs: 10 },
    );
    expect(r.status).toBe("unreachable");
    expect(r.message).toMatch(/timeout/);
  });
  it("sql_server with no server → error", async () => {
    const r = await probeUpstream(
      "sql_server",
      { database: "x", table: "y" },
      { tcpProbe: okTcp },
    );
    expect(r.status).toBe("error");
  });
});

describe("qvdRegistryProbe / probeUpstream — file kinds", () => {
  it("parquet exists → ok", async () => {
    const r = await probeUpstream(
      "parquet",
      { filePath: "/mnt/data/sales.parquet" },
      { fsProbe: fsExists },
    );
    expect(r.status).toBe("ok");
  });
  it("csv missing → table_missing", async () => {
    const r = await probeUpstream(
      "csv",
      { filePath: "/mnt/data/gone.csv" },
      { fsProbe: fsMissing },
    );
    expect(r.status).toBe("table_missing");
  });
  it("parquet permission denied → unreachable", async () => {
    const r = await probeUpstream(
      "parquet",
      { filePath: "/root/secret.parquet" },
      { fsProbe: fsDenied },
    );
    expect(r.status).toBe("unreachable");
    expect(r.message).toMatch(/EACCES/);
  });
  it("parquet without filePath → error", async () => {
    const r = await probeUpstream("parquet", {}, { fsProbe: fsExists });
    expect(r.status).toBe("error");
  });
});

describe("qvdRegistryProbe / probeUpstream — credential-aware DB paths (Task #38)", () => {
  it("dbProbe ok → status ok with 'verified' message", async () => {
    const r = await probeUpstream(
      "sql_server",
      { server: "warehouse", schema: "dbo", table: "fact_sales" },
      {
        tcpProbe: refusedTcp, // would say unreachable, prove dbProbe wins
        getCredentials: async () => ({ user: "u", password: "p" }),
        dbProbe: async () => ({ supported: true, ok: true, detail: "SELECT TOP 0 succeeded" }),
      },
    );
    expect(r.status).toBe("ok");
    expect(r.message).toMatch(/dbo\.fact_sales/);
    expect(r.message).toMatch(/verified/);
  });
  it("dbProbe tableMissing → status table_missing", async () => {
    const r = await probeUpstream(
      "sql_server",
      { server: "warehouse", schema: "dbo", table: "fact_sales_renamed" },
      {
        tcpProbe: okTcp, // would say ok, prove dbProbe wins
        getCredentials: async () => ({ user: "u", password: "p" }),
        dbProbe: async () => ({
          supported: true,
          ok: false,
          tableMissing: true,
          error: "Invalid object name 'dbo.fact_sales_renamed'",
        }),
      },
    );
    expect(r.status).toBe("table_missing");
    expect(r.message).toMatch(/Invalid object name/);
  });
  it("dbProbe login failure → unreachable (not table_missing)", async () => {
    const r = await probeUpstream(
      "sql_server",
      { server: "warehouse", table: "t" },
      {
        tcpProbe: okTcp,
        getCredentials: async () => ({ user: "u", password: "p" }),
        dbProbe: async () => ({
          supported: true,
          ok: false,
          error: "ELOGIN: Login failed for user 'u'",
        }),
      },
    );
    expect(r.status).toBe("unreachable");
    expect(r.message).toMatch(/ELOGIN/);
  });
  it("dbProbe supported:false → falls back to TCP (with creds-note)", async () => {
    const r = await probeUpstream(
      "postgres",
      { server: "db", database: "x", table: "t" },
      {
        tcpProbe: okTcp,
        getCredentials: async () => ({ user: "u", password: "p" }),
        dbProbe: async () => ({ supported: false }),
      },
    );
    expect(r.status).toBe("ok");
    expect(r.message).toMatch(/DB probe driver unavailable/);
  });
  it("no credentials configured → falls back to TCP (legacy message)", async () => {
    const r = await probeUpstream(
      "sql_server",
      { server: "warehouse", table: "t" },
      {
        tcpProbe: okTcp,
        getCredentials: async () => null,
        dbProbe: async () => ({ supported: true, ok: true }),
      },
    );
    expect(r.status).toBe("ok");
    expect(r.message).toMatch(/Power Query uses analyst credentials/);
  });
  it("getCredentials throwing is treated as no credentials", async () => {
    const r = await probeUpstream(
      "sql_server",
      { server: "warehouse", table: "t" },
      {
        tcpProbe: okTcp,
        getCredentials: async () => {
          throw new Error("decryption blew up");
        },
      },
    );
    expect(r.status).toBe("ok");
    expect(r.message).toMatch(/Power Query uses analyst/);
  });
  it("oracle with creds also routes through dbProbe", async () => {
    const calls: string[] = [];
    const r = await probeUpstream(
      "oracle",
      { server: "ora", schema: "HR", table: "EMPLOYEES" },
      {
        tcpProbe: refusedTcp,
        getCredentials: async () => ({ user: "u", password: "p" }),
        dbProbe: async (input) => {
          calls.push(input.kind);
          return { supported: true, ok: true };
        },
      },
    );
    expect(calls).toEqual(["oracle"]);
    expect(r.status).toBe("ok");
  });
});

describe("qvdRegistryProbe / probeRegistry", () => {
  it("preserves order and reports id per row", async () => {
    const entries = [
      { id: "a", upstreamKind: "sql_server" as const, upstreamConfig: { server: "h1", database: "d", table: "t" } },
      { id: "b", upstreamKind: "csv" as const, upstreamConfig: { filePath: "/x.csv" } },
      { id: "c", upstreamKind: "odbc" as const, upstreamConfig: { dsn: "D", query: "SELECT 1" } },
    ];
    const out = await probeRegistry(entries, {
      tcpProbe: okTcp,
      fsProbe: fsMissing,
      concurrency: 2,
    });
    expect(out.map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(out[0].status).toBe("ok");
    expect(out[1].status).toBe("table_missing");
    expect(out[2].status).toBe("not_supported");
  });
  it("respects concurrency cap", async () => {
    let inflight = 0;
    let peak = 0;
    const slowTcp: TcpProbeFn = async () => {
      inflight++;
      peak = Math.max(peak, inflight);
      await new Promise((r) => setTimeout(r, 5));
      inflight--;
      return { ok: true };
    };
    const entries = Array.from({ length: 10 }, (_, i) => ({
      id: String(i),
      upstreamKind: "sql_server" as const,
      upstreamConfig: { server: "h", database: "d", table: "t" },
    }));
    await probeRegistry(entries, { tcpProbe: slowTcp, concurrency: 3 });
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(0);
  });
  it("empty input returns empty array", async () => {
    const out = await probeRegistry([], { tcpProbe: okTcp });
    expect(out).toEqual([]);
  });
});

describe("qvdRegistryProbe / structured verification field (Task #399)", () => {
  const creds = async () => ({ user: "u", password: "p" });

  it("credentialed dbProbe ok → signed_in", async () => {
    const r = await probeUpstream(
      "sql_server",
      { server: "warehouse", schema: "dbo", table: "t" },
      { tcpProbe: refusedTcp, getCredentials: creds, dbProbe: async () => ({ supported: true, ok: true }) },
    );
    expect(r.verification).toBe("signed_in");
  });

  it("credentialed tableMissing still proves the sign-in worked", async () => {
    const r = await probeUpstream(
      "sql_server",
      { server: "warehouse", table: "gone" },
      {
        tcpProbe: okTcp,
        getCredentials: creds,
        dbProbe: async () => ({ supported: true, ok: false, tableMissing: true, error: "Invalid object name" }),
      },
    );
    expect(r.status).toBe("table_missing");
    expect(r.verification).toBe("signed_in");
  });

  it("credentialed login failure → none (nothing was proven)", async () => {
    const r = await probeUpstream(
      "sql_server",
      { server: "warehouse", table: "t" },
      {
        tcpProbe: okTcp,
        getCredentials: creds,
        dbProbe: async () => ({ supported: true, ok: false, error: "ELOGIN: Login failed" }),
      },
    );
    expect(r.verification).toBe("none");
  });

  it("TCP-only ok is reachability_only — NEVER signed_in (honesty rule)", async () => {
    const noCreds = await probeUpstream(
      "sql_server",
      { server: "warehouse", table: "t" },
      { tcpProbe: okTcp, getCredentials: async () => null },
    );
    expect(noCreds.status).toBe("ok");
    expect(noCreds.verification).toBe("reachability_only");

    const driverless = await probeUpstream(
      "postgres",
      { server: "db", database: "x", table: "t" },
      { tcpProbe: okTcp, getCredentials: creds, dbProbe: async () => ({ supported: false }) },
    );
    expect(driverless.verification).toBe("reachability_only");
  });

  it("fabric without tenantId falls to TCP → reachability_only", async () => {
    const r = await probeUpstream(
      "fabric_warehouse",
      { server: "abc.datawarehouse.fabric.microsoft.com", database: "GoldWH", table: "T" },
      { tcpProbe: okTcp, getCredentials: creds },
    );
    expect(r.status).toBe("ok");
    expect(r.verification).toBe("reachability_only");
  });

  it("file exists → file_accessible; missing/denied/unsupported/error → none", async () => {
    const okFile = await probeUpstream("parquet", { filePath: "/x.parquet" }, { fsProbe: fsExists });
    expect(okFile.verification).toBe("file_accessible");

    const missing = await probeUpstream("csv", { filePath: "/gone.csv" }, { fsProbe: fsMissing });
    expect(missing.verification).toBe("none");

    const denied = await probeUpstream("parquet", { filePath: "/root/x.parquet" }, { fsProbe: fsDenied });
    expect(denied.verification).toBe("none");

    const odbc = await probeUpstream("odbc", { dsn: "D", query: "SELECT 1" });
    expect(odbc.verification).toBe("none");

    const errored = await probeUpstream("sql_server", { database: "x", table: "t" }, { tcpProbe: okTcp });
    expect(errored.status).toBe("error");
    expect(errored.verification).toBe("none");
  });

  it("oracle TNS-only credentialed path maps ok/tableMissing to signed_in", async () => {
    const ok = await probeUpstream(
      "oracle",
      { tnsName: "PROD", schema: "HR", table: "EMPLOYEES" },
      { getCredentials: creds, dbProbe: async () => ({ supported: true, ok: true }) },
    );
    expect(ok.verification).toBe("signed_in");

    const gone = await probeUpstream(
      "oracle",
      { tnsName: "PROD", schema: "HR", table: "GONE" },
      {
        getCredentials: creds,
        dbProbe: async () => ({ supported: true, ok: false, tableMissing: true, error: "ORA-00942" }),
      },
    );
    expect(gone.status).toBe("table_missing");
    expect(gone.verification).toBe("signed_in");
  });
});

describe("qvdRegistryProbe / probeUpstream — rest (Task #468)", () => {
  it("reachable https URL → ok, reachability_only, honest wording (never signed_in)", async () => {
    const seen: Array<{ host: string; port: number }> = [];
    const tcp: TcpProbeFn = async (h, p) => {
      seen.push({ host: h, port: p });
      return { ok: true };
    };
    const r = await probeUpstream(
      "rest",
      { url: "https://api.example.org/v1/sales" },
      { tcpProbe: tcp },
    );
    expect(r.status).toBe("ok");
    expect(r.verification).toBe("reachability_only");
    expect(r.message).toMatch(/TCP reachability only/);
    expect(r.message).toMatch(/Power BI authenticates at refresh time/);
    // No HTTP request is implied anywhere in the claim.
    expect(r.message).not.toMatch(/HTTP 200|status code/i);
    expect(seen).toEqual([{ host: "api.example.org", port: 443 }]);
  });
  it("explicit port wins; http defaults to 80", async () => {
    const ports: number[] = [];
    const tcp: TcpProbeFn = async (_h, p) => {
      ports.push(p);
      return { ok: true };
    };
    await probeUpstream("rest", { url: "https://api.example.org:8443/x" }, { tcpProbe: tcp });
    await probeUpstream("rest", { url: "http://intranet.example.org/x" }, { tcpProbe: tcp });
    expect(ports).toEqual([8443, 80]);
  });
  it("unreachable endpoint → unreachable", async () => {
    const r = await probeUpstream(
      "rest",
      { url: "https://api.example.org/v1" },
      { tcpProbe: refusedTcp },
    );
    expect(r.status).toBe("unreachable");
    expect(r.message).toMatch(/ECONNREFUSED/);
  });
  it("missing / unparseable / non-http url → error, tcp never attempted", async () => {
    let called = 0;
    const tcp: TcpProbeFn = async () => {
      called++;
      return { ok: true };
    };
    expect((await probeUpstream("rest", {}, { tcpProbe: tcp })).status).toBe("error");
    expect(
      (await probeUpstream("rest", { url: "not a url" }, { tcpProbe: tcp })).status,
    ).toBe("error");
    expect(
      (await probeUpstream("rest", { url: "ftp://files.example.org/x" }, { tcpProbe: tcp }))
        .status,
    ).toBe("error");
    expect(called).toBe(0);
  });
});
