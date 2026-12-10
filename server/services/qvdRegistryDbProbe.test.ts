import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  buildSqlServerProbeSql,
  buildPostgresProbeSql,
  buildMysqlProbeSql,
  buildOracleProbeSql,
  buildOracleConnectString,
  defaultDbProbe,
} from "./qvdRegistryDbProbe";

describe("buildSqlServerProbeSql", () => {
  it("emits SELECT TOP 0 with bracketed schema.table", () => {
    expect(buildSqlServerProbeSql({ schema: "dbo", table: "fact_sales" })).toBe(
      "SELECT TOP 0 * FROM [dbo].[fact_sales]",
    );
  });
  it("omits schema when blank", () => {
    expect(buildSqlServerProbeSql({ table: "lookup" })).toBe(
      "SELECT TOP 0 * FROM [lookup]",
    );
  });
  it("wraps the configured query and trims trailing semicolon", () => {
    expect(
      buildSqlServerProbeSql({ query: "SELECT a FROM t WHERE a > 1;" }),
    ).toBe("SELECT TOP 0 * FROM (SELECT a FROM t WHERE a > 1) AS qvd_probe_q");
  });
  it("query takes precedence over table", () => {
    expect(
      buildSqlServerProbeSql({ query: "SELECT 1", table: "ignored" }),
    ).toMatch(/qvd_probe_q/);
  });
  it("throws when neither table nor query is set", () => {
    expect(() => buildSqlServerProbeSql({})).toThrow(/table.*query/);
  });
  it("defangs identifiers containing closing bracket", () => {
    expect(buildSqlServerProbeSql({ table: "a]b" })).toBe(
      "SELECT TOP 0 * FROM [invalid_identifier]",
    );
  });
});

describe("buildPostgresProbeSql", () => {
  it("emits LIMIT 0 with double-quoted schema.table", () => {
    expect(buildPostgresProbeSql({ schema: "public", table: "users" })).toBe(
      'SELECT * FROM "public"."users" LIMIT 0',
    );
  });
  it("escapes embedded double quotes", () => {
    expect(buildPostgresProbeSql({ table: 'we"ird' })).toBe(
      'SELECT * FROM "we""ird" LIMIT 0',
    );
  });
  it("wraps configured query as derived table", () => {
    expect(buildPostgresProbeSql({ query: "SELECT 1;" })).toBe(
      "SELECT * FROM (SELECT 1) AS qvd_probe_q LIMIT 0",
    );
  });
  it("throws when neither table nor query is set", () => {
    expect(() => buildPostgresProbeSql({})).toThrow(/table.*query/);
  });
});

describe("buildMysqlProbeSql", () => {
  it("emits LIMIT 0 with backtick-quoted schema.table", () => {
    expect(buildMysqlProbeSql({ schema: "warehouse", table: "orders" })).toBe(
      "SELECT * FROM `warehouse`.`orders` LIMIT 0",
    );
  });
  it("escapes embedded backticks", () => {
    expect(buildMysqlProbeSql({ table: "we`ird" })).toBe(
      "SELECT * FROM `we``ird` LIMIT 0",
    );
  });
  it("wraps configured query as derived table", () => {
    expect(buildMysqlProbeSql({ query: "SELECT 1" })).toBe(
      "SELECT * FROM (SELECT 1) AS qvd_probe_q LIMIT 0",
    );
  });
});

// ─── Oracle (Task #63) ──────────────────────────────────────────────
describe("buildOracleProbeSql", () => {
  it("emits WHERE 1=0 with double-quoted schema.table", () => {
    expect(buildOracleProbeSql({ schema: "EDW", table: "FACT_ENCOUNTER" })).toBe(
      'SELECT * FROM "EDW"."FACT_ENCOUNTER" WHERE 1=0',
    );
  });
  it("omits schema when blank", () => {
    expect(buildOracleProbeSql({ table: "PATIENT" })).toBe(
      'SELECT * FROM "PATIENT" WHERE 1=0',
    );
  });
  it("escapes embedded double quotes", () => {
    expect(buildOracleProbeSql({ table: 'we"ird' })).toBe(
      'SELECT * FROM "we""ird" WHERE 1=0',
    );
  });
  it("wraps configured query as derived table with no LIMIT", () => {
    expect(buildOracleProbeSql({ query: "SELECT 1 FROM dual;" })).toBe(
      "SELECT * FROM (SELECT 1 FROM dual) qvd_probe_q WHERE 1=0",
    );
  });
  it("throws when neither table nor query is set", () => {
    expect(() => buildOracleProbeSql({})).toThrow(/table.*query/);
  });
});

describe("buildOracleConnectString", () => {
  it("uses tnsName verbatim when set", () => {
    expect(
      buildOracleConnectString({ tnsName: "EDW_PROD" }, { host: "ignored", port: 0 }),
    ).toBe("EDW_PROD");
  });
  it("preserves a full connect descriptor", () => {
    const desc = "(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=h)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=svc)))";
    expect(buildOracleConnectString({ tnsName: desc }, { host: "ignored", port: 0 })).toBe(desc);
  });
  it("builds Easy Connect from host:port + serviceName", () => {
    expect(
      buildOracleConnectString({ serviceName: "ORCLPDB1" }, { host: "edw.corp", port: 1521 }),
    ).toBe("edw.corp:1521/ORCLPDB1");
  });
  it("throws when neither tnsName nor serviceName is set", () => {
    expect(() =>
      buildOracleConnectString({}, { host: "h", port: 1521 }),
    ).toThrow(/serviceName.*tnsName/);
  });
});

describe("defaultDbProbe — kind dispatch", () => {
  it("non-DB kind (csv) returns supported:false", async () => {
    const r = await defaultDbProbe({
      kind: "csv" as any,
      host: "h",
      port: 0,
      cfg: { filePath: "/x.csv" },
      credentials: { user: "u", password: "p" },
      timeoutMs: 100,
    });
    expect(r).toEqual({ supported: false });
  });
  it("sql_server with no table or query → supported:true error", async () => {
    const r = await defaultDbProbe({
      kind: "sql_server",
      host: "127.0.0.1",
      port: 1,
      cfg: { server: "h" },
      credentials: { user: "u", password: "p" },
      timeoutMs: 100,
    });
    expect(r).toEqual({
      supported: true,
      ok: false,
      tableMissing: false,
      error: expect.stringMatching(/table.*query/),
    });
  });
  it("postgres with no table or query → supported:true error", async () => {
    const r = await defaultDbProbe({
      kind: "postgres",
      host: "127.0.0.1",
      port: 1,
      cfg: { server: "h" },
      credentials: { user: "u", password: "p" },
      timeoutMs: 100,
    });
    expect(r.supported).toBe(true);
    expect((r as any).error).toMatch(/table.*query/);
  });
  it("mysql with no table or query → supported:true error", async () => {
    const r = await defaultDbProbe({
      kind: "mysql",
      host: "127.0.0.1",
      port: 1,
      cfg: { server: "h" },
      credentials: { user: "u", password: "p" },
      timeoutMs: 100,
    });
    expect(r.supported).toBe(true);
    expect((r as any).error).toMatch(/table.*query/);
  });
  it("fabric_warehouse with no table or query → supported:true error (builder runs first)", async () => {
    const r = await defaultDbProbe({
      kind: "fabric_warehouse",
      host: "abc.datawarehouse.fabric.microsoft.com",
      port: 1433,
      cfg: { server: "abc" },
      credentials: { user: "cid", password: "sec" },
      timeoutMs: 100,
    });
    expect(r).toEqual({
      supported: true,
      ok: false,
      tableMissing: false,
      error: expect.stringMatching(/table.*query/),
    });
  });
  it("fabric_warehouse with query but no tenantId → supported:true error naming tenantId (no network)", async () => {
    const r = await defaultDbProbe({
      kind: "fabric_warehouse",
      host: "abc.datawarehouse.fabric.microsoft.com",
      port: 1433,
      cfg: { server: "abc", query: "SELECT 1" },
      credentials: { user: "cid", password: "sec" },
      timeoutMs: 100,
    });
    expect(r.supported).toBe(true);
    expect((r as any).ok).toBe(false);
    expect((r as any).error).toMatch(/tenantId/);
  });
  it("oracle with no table/query OR no tnsName/serviceName → supported:true error", async () => {
    const r = await defaultDbProbe({
      kind: "oracle",
      host: "h",
      port: 1521,
      cfg: { server: "h" },
      credentials: { user: "u", password: "p" },
      timeoutMs: 100,
    });
    expect(r.supported).toBe(true);
    expect((r as any).ok).toBe(false);
    expect((r as any).error).toMatch(/table.*query|serviceName/);
  });
});

// ─── Oracle driver paths (mocked) ───────────────────────────────────
// The real `oracledb` driver requires a live Oracle server; we mock
// the dynamic import with `vi.mock` and assert error-code mapping
// across the three branches: tableMissing, login-failed (unreachable),
// and listener-down (unreachable).
vi.mock("oracledb", () => {
  return {
    default: {
      getConnection: vi.fn(),
    },
  };
});

async function getMockedOracle() {
  const mod: any = await import("oracledb");
  return mod.default;
}

describe("defaultDbProbe — oracle (mocked driver)", () => {
  beforeEach(async () => {
    const oracledb = await getMockedOracle();
    oracledb.getConnection.mockReset();
  });

  it("ORA-00942 (table or view does not exist) → tableMissing", async () => {
    const oracledb = await getMockedOracle();
    const execute = vi.fn().mockRejectedValue(
      Object.assign(new Error("ORA-00942: table or view does not exist"), { errorNum: 942 }),
    );
    const close = vi.fn().mockResolvedValue(undefined);
    oracledb.getConnection.mockResolvedValue({ execute, close });
    const r = await defaultDbProbe({
      kind: "oracle",
      host: "edw.corp",
      port: 1521,
      cfg: { serviceName: "ORCLPDB1", schema: "EDW", table: "FACT_VISIT" },
      credentials: { user: "probe", password: "x" },
      timeoutMs: 5000,
    });
    expect(r).toMatchObject({ supported: true, ok: false, tableMissing: true });
    expect((r as any).error).toMatch(/ORA-00942/);
    expect(close).toHaveBeenCalled();
  });

  it("ORA-00904 (invalid identifier — column gone) → tableMissing", async () => {
    const oracledb = await getMockedOracle();
    const execute = vi.fn().mockRejectedValue(
      Object.assign(new Error('ORA-00904: "DROPPED_COL": invalid identifier'), { errorNum: 904 }),
    );
    oracledb.getConnection.mockResolvedValue({ execute, close: vi.fn() });
    const r = await defaultDbProbe({
      kind: "oracle",
      host: "h",
      port: 1521,
      cfg: { serviceName: "S", query: "SELECT DROPPED_COL FROM T" },
      credentials: { user: "u", password: "p" },
      timeoutMs: 5000,
    });
    expect(r).toMatchObject({ supported: true, tableMissing: true });
  });

  it("ORA-12154 (TNS could not resolve) at connect → tableMissing", async () => {
    const oracledb = await getMockedOracle();
    oracledb.getConnection.mockRejectedValue(
      Object.assign(new Error("ORA-12154: TNS:could not resolve the connect identifier specified"), { errorNum: 12154 }),
    );
    const r = await defaultDbProbe({
      kind: "oracle",
      host: "tns:GONE_ALIAS",
      port: 1521,
      cfg: { tnsName: "GONE_ALIAS", table: "T" },
      credentials: { user: "u", password: "p" },
      timeoutMs: 5000,
    });
    expect(r).toMatchObject({ supported: true, ok: false, tableMissing: true });
    expect((r as any).error).toMatch(/ORA-12154/);
  });

  it("ORA-01017 (invalid username/password) → unreachable (not tableMissing)", async () => {
    const oracledb = await getMockedOracle();
    oracledb.getConnection.mockRejectedValue(
      Object.assign(new Error("ORA-01017: invalid username/password; logon denied"), { errorNum: 1017 }),
    );
    const r = await defaultDbProbe({
      kind: "oracle",
      host: "edw.corp",
      port: 1521,
      cfg: { serviceName: "ORCLPDB1", table: "T" },
      credentials: { user: "wrong", password: "x" },
      timeoutMs: 5000,
    });
    expect(r).toMatchObject({ supported: true, ok: false });
    expect((r as any).tableMissing).toBeFalsy();
    expect((r as any).error).toMatch(/ORA-01017/);
  });

  it("ORA-12541 (no listener) → unreachable", async () => {
    const oracledb = await getMockedOracle();
    oracledb.getConnection.mockRejectedValue(
      Object.assign(new Error("ORA-12541: TNS:no listener"), { errorNum: 12541 }),
    );
    const r = await defaultDbProbe({
      kind: "oracle",
      host: "edw.corp",
      port: 1521,
      cfg: { serviceName: "S", table: "T" },
      credentials: { user: "u", password: "p" },
      timeoutMs: 5000,
    });
    expect(r).toMatchObject({ supported: true, ok: false });
    expect((r as any).tableMissing).toBeFalsy();
    expect((r as any).error).toMatch(/ORA-12541/);
  });

  it("happy path → ok with detail", async () => {
    const oracledb = await getMockedOracle();
    const execute = vi.fn().mockResolvedValue({ rows: [] });
    const close = vi.fn().mockResolvedValue(undefined);
    oracledb.getConnection.mockResolvedValue({ execute, close });
    const r = await defaultDbProbe({
      kind: "oracle",
      host: "edw.corp",
      port: 1521,
      cfg: { serviceName: "ORCLPDB1", schema: "EDW", table: "FACT_VISIT" },
      credentials: { user: "probe", password: "x" },
      timeoutMs: 5000,
    });
    expect(r).toMatchObject({ supported: true, ok: true });
    expect((r as any).detail).toMatch(/WHERE 1=0/);
    expect(execute).toHaveBeenCalledWith(
      'SELECT * FROM "EDW"."FACT_VISIT" WHERE 1=0',
    );
    expect(oracledb.getConnection).toHaveBeenCalledWith(
      expect.objectContaining({ user: "probe", connectString: "edw.corp:1521/ORCLPDB1" }),
    );
    expect(close).toHaveBeenCalled();
  });

  it("TNS-only entry uses tnsName as connect string", async () => {
    const oracledb = await getMockedOracle();
    const execute = vi.fn().mockResolvedValue({ rows: [] });
    oracledb.getConnection.mockResolvedValue({ execute, close: vi.fn() });
    await defaultDbProbe({
      kind: "oracle",
      host: "tns:EDW_PROD",
      port: 1521,
      cfg: { tnsName: "EDW_PROD", table: "T" },
      credentials: { user: "u", password: "p" },
      timeoutMs: 5000,
    });
    expect(oracledb.getConnection).toHaveBeenCalledWith(
      expect.objectContaining({ connectString: "EDW_PROD" }),
    );
  });
});

// ─── Fabric Warehouse driver path (mocked tedious) ───────────────────
// A real Fabric endpoint needs a live Entra tenant; we mock `tedious`
// and pin the exact service-principal connection contract: auth type,
// clientId/clientSecret/tenantId placement, encrypt always true, and
// NO trustServerCertificate override (Fabric presents real CA certs —
// honoring an override could only mask a man-in-the-middle). Real
// endpoint interoperability remains unverified until a live pilot run.
const tediousMock = vi.hoisted(() => ({
  lastConfig: null as any,
  connectError: null as any,
  requestError: null as any,
}));
// Task #418 — certificate / default_azure modes acquire the Entra token
// via @azure/identity before tedious sees anything; mock it the same way.
const identityMock = vi.hoisted(() => ({
  lastCertArgs: null as any,
  lastDefaultArgs: null as any,
  lastScope: null as any,
  getTokenImpl: null as any, // set in beforeEach
}));
vi.mock("@azure/identity", () => {
  class ClientCertificateCredential {
    constructor(tenantId: string, clientId: string, config: any) {
      identityMock.lastCertArgs = { tenantId, clientId, config };
    }
    getToken(scope: string) {
      identityMock.lastScope = scope;
      return identityMock.getTokenImpl(scope);
    }
  }
  class DefaultAzureCredential {
    constructor(options: any) {
      identityMock.lastDefaultArgs = options;
    }
    getToken(scope: string) {
      identityMock.lastScope = scope;
      return identityMock.getTokenImpl(scope);
    }
  }
  return { ClientCertificateCredential, DefaultAzureCredential };
});
vi.mock("tedious", () => {
  class MockRequest {
    constructor(
      public sqlText: string,
      public cb: (err: any) => void,
    ) {}
  }
  class MockConnection {
    constructor(config: any) {
      tediousMock.lastConfig = config;
    }
    on() {}
    connect(cb: (err?: any) => void) {
      cb(tediousMock.connectError ?? undefined);
    }
    execSql(req: any) {
      req.cb(tediousMock.requestError);
    }
    close() {}
  }
  return { Connection: MockConnection, Request: MockRequest };
});

describe("defaultDbProbe — fabric_warehouse (mocked tedious, Entra SP contract)", () => {
  beforeEach(() => {
    tediousMock.lastConfig = null;
    tediousMock.connectError = null;
    tediousMock.requestError = null;
  });

  const INPUT = {
    kind: "fabric_warehouse" as const,
    host: "ws.datawarehouse.fabric.microsoft.com",
    port: 1433,
    cfg: {
      server: "ws.datawarehouse.fabric.microsoft.com",
      database: "GoldWH",
      table: "FactEncounters",
    },
    credentials: {
      user: "client-id-guid",
      password: "client-secret-value",
      tenantId: "tenant-guid",
      // Deliberately hostile: a trustServerCertificate override must NOT
      // be forwarded for fabric.
      trustServerCertificate: true,
    } as any,
    timeoutMs: 5000,
  };

  it("passes the SP triplet via azure-active-directory-service-principal-secret; encrypt:true; no trust override", async () => {
    const r = await defaultDbProbe(INPUT);
    expect(r).toMatchObject({ supported: true, ok: true });
    expect((r as any).detail).toMatch(/Entra service principal/);
    const cfg = tediousMock.lastConfig;
    expect(cfg.server).toBe("ws.datawarehouse.fabric.microsoft.com");
    expect(cfg.authentication).toEqual({
      type: "azure-active-directory-service-principal-secret",
      options: {
        clientId: "client-id-guid",
        clientSecret: "client-secret-value",
        tenantId: "tenant-guid",
      },
    });
    expect(cfg.options.encrypt).toBe(true);
    expect(cfg.options.port).toBe(1433);
    expect(cfg.options.database).toBe("GoldWH");
    expect("trustServerCertificate" in cfg.options).toBe(false);
  });

  it("invalid-object error number → tableMissing (drift mapping preserved)", async () => {
    tediousMock.requestError = Object.assign(
      new Error("Invalid object name 'dbo.Gone'."),
      { number: 208 },
    );
    const r = await defaultDbProbe({ ...INPUT, cfg: { ...INPUT.cfg, table: "Gone" } });
    expect(r).toMatchObject({ supported: true, ok: false, tableMissing: true });
    expect((r as any).error).toMatch(/Invalid object name/);
  });

  it("connect failure (e.g. AADSTS bad secret) → ok:false with the driver message", async () => {
    tediousMock.connectError = Object.assign(
      new Error("AADSTS7000215: Invalid client secret provided."),
      { code: "ELOGIN" },
    );
    const r = await defaultDbProbe(INPUT);
    expect(r).toMatchObject({ supported: true, ok: false });
    expect((r as any).error).toMatch(/AADSTS7000215/);
    expect((r as any).error).toMatch(/ELOGIN/);
  });

  it("credential database override wins over cfg.database", async () => {
    const r = await defaultDbProbe({
      ...INPUT,
      credentials: { ...INPUT.credentials, database: "OverrideWH" },
    });
    expect(r).toMatchObject({ supported: true, ok: true });
    expect(tediousMock.lastConfig.options.database).toBe("OverrideWH");
  });
});

// ─── Fabric certificate / default_azure modes (Task #418) ────────────
describe("defaultDbProbe — fabric_warehouse token modes (Task #418)", () => {
  beforeEach(() => {
    tediousMock.lastConfig = null;
    tediousMock.connectError = null;
    tediousMock.requestError = null;
    identityMock.lastCertArgs = null;
    identityMock.lastDefaultArgs = null;
    identityMock.lastScope = null;
    identityMock.getTokenImpl = async () => ({
      token: "mock-access-token",
      expiresOnTimestamp: Date.now() + 3_600_000,
    });
  });

  const PEM =
    "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----";

  const BASE = {
    kind: "fabric_warehouse" as const,
    host: "ws.datawarehouse.fabric.microsoft.com",
    port: 1433,
    cfg: {
      server: "ws.datawarehouse.fabric.microsoft.com",
      database: "GoldWH",
      table: "FactEncounters",
    },
    timeoutMs: 5000,
  };

  it("certificate mode: ClientCertificateCredential → access-token auth; SP-secret auth NOT used", async () => {
    const r = await defaultDbProbe({
      ...BASE,
      credentials: {
        user: "client-id-guid",
        password: "",
        tenantId: "tenant-guid",
        authMode: "certificate",
        certificatePem: PEM,
      } as any,
    });
    expect(r).toMatchObject({ supported: true, ok: true });
    expect((r as any).detail).toMatch(/certificate/i);
    expect(identityMock.lastCertArgs).toEqual({
      tenantId: "tenant-guid",
      clientId: "client-id-guid",
      config: { certificate: PEM },
    });
    expect(identityMock.lastScope).toBe("https://database.windows.net/.default");
    const cfg = tediousMock.lastConfig;
    expect(cfg.authentication).toEqual({
      type: "azure-active-directory-access-token",
      options: { token: "mock-access-token" },
    });
    expect(cfg.options.encrypt).toBe(true);
    expect("trustServerCertificate" in cfg.options).toBe(false);
  });

  it("certificate mode without PEM → entra_token_failed, no TDS attempt", async () => {
    const r = await defaultDbProbe({
      ...BASE,
      credentials: {
        user: "client-id-guid",
        password: "",
        tenantId: "tenant-guid",
        authMode: "certificate",
      } as any,
    });
    expect(r).toMatchObject({ supported: true, ok: false });
    expect((r as any).error).toMatch(/entra_token_failed/);
    expect((r as any).error).toMatch(/PEM certificate/);
    expect(tediousMock.lastConfig).toBeNull();
  });

  it("default_azure without MI client ID → DefaultAzureCredential({}) + access-token auth", async () => {
    const r = await defaultDbProbe({
      ...BASE,
      credentials: { user: "", password: "", authMode: "default_azure" } as any,
    });
    expect(r).toMatchObject({ supported: true, ok: true });
    expect((r as any).detail).toMatch(/managed identity/i);
    expect(identityMock.lastDefaultArgs).toEqual({});
    expect(tediousMock.lastConfig.authentication).toEqual({
      type: "azure-active-directory-access-token",
      options: { token: "mock-access-token" },
    });
  });

  it("default_azure with user-assigned MI client ID forwards managedIdentityClientId", async () => {
    const r = await defaultDbProbe({
      ...BASE,
      credentials: { user: "mi-client-guid", password: "", authMode: "default_azure" } as any,
    });
    expect(r).toMatchObject({ supported: true, ok: true });
    expect(identityMock.lastDefaultArgs).toEqual({
      managedIdentityClientId: "mi-client-guid",
    });
  });

  it("token acquisition failure surfaces AADSTS text under entra_token_failed; no TDS attempt", async () => {
    identityMock.getTokenImpl = async () => {
      throw new Error("AADSTS700027: Client assertion contains an invalid signature.");
    };
    const r = await defaultDbProbe({
      ...BASE,
      credentials: {
        user: "client-id-guid",
        password: "",
        tenantId: "tenant-guid",
        authMode: "certificate",
        certificatePem: PEM,
      } as any,
    });
    expect(r).toMatchObject({ supported: true, ok: false });
    expect((r as any).error).toMatch(/entra_token_failed: AADSTS700027/);
    expect(tediousMock.lastConfig).toBeNull();
  });

  it("token failure echoing the PEM is scrubbed at the source", async () => {
    identityMock.getTokenImpl = async () => {
      throw new Error(`unable to parse certificate: ${PEM} (invalid ASN.1)`);
    };
    const r = await defaultDbProbe({
      ...BASE,
      credentials: {
        user: "client-id-guid",
        password: "",
        tenantId: "tenant-guid",
        authMode: "certificate",
        certificatePem: PEM,
      } as any,
    });
    expect(r).toMatchObject({ supported: true, ok: false });
    const err = (r as any).error as string;
    expect(err).toMatch(/^entra_token_failed:/);
    expect(err).not.toContain("MIIB");
    expect(err).not.toContain("BEGIN");
    expect(err).toContain("(pem redacted)");
    // The useful diagnostic survives.
    expect(err).toContain("invalid ASN.1");
    expect(tediousMock.lastConfig).toBeNull();
  });

  it("legacy rows without authMode keep the SP-secret path (identity never constructed)", async () => {
    const r = await defaultDbProbe({
      ...BASE,
      credentials: {
        user: "client-id-guid",
        password: "client-secret-value",
        tenantId: "tenant-guid",
      } as any,
    });
    expect(r).toMatchObject({ supported: true, ok: true });
    expect((r as any).detail).toBe("SELECT TOP 0 succeeded (Entra service principal)");
    expect(tediousMock.lastConfig.authentication.type).toBe(
      "azure-active-directory-service-principal-secret",
    );
    expect(identityMock.lastCertArgs).toBeNull();
    expect(identityMock.lastDefaultArgs).toBeNull();
  });

  it("208 invalid-object under a token mode still maps tableMissing", async () => {
    tediousMock.requestError = Object.assign(
      new Error("Invalid object name 'dbo.Gone'."),
      { number: 208 },
    );
    const r = await defaultDbProbe({
      ...BASE,
      credentials: { user: "", password: "", authMode: "default_azure" } as any,
    });
    expect(r).toMatchObject({ supported: true, ok: false, tableMissing: true });
  });
});
