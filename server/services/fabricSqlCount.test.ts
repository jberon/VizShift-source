/**
 * Task #491 — unit tests for the destination row-count primitive.
 *
 * Everything is injected (fake credential factory + fake tedious module),
 * so these tests pin the honesty contract without any network or driver:
 *  - the SQL is a real COUNT_BIG over the bracket-escaped identifiers;
 *  - the token is acquired for the SQL audience, not the Fabric API one;
 *  - every failure classifies into the fixed vocabulary the verify route
 *    persists (signin / table_not_found / query / transport);
 *  - a count is only ever a number the endpoint actually returned.
 */
import { describe, it, expect, vi } from "vitest";
import {
  bracketIdent,
  countFabricTableRows,
  describeFabricTableColumns,
  splitSuggestedTable,
  FABRIC_SQL_TOKEN_SCOPE,
  type FabricCountResult,
} from "./fabricSqlCount";
import type { FabricMovementCredential } from "./fabricApi";

const CRED: FabricMovementCredential = {
  authMode: "client_secret",
  tenantId: "tenant-1",
  clientId: "client-1",
  clientSecret: "secret-value",
};

describe("splitSuggestedTable", () => {
  it("splits schema.table at the first dot", () => {
    expect(splitSuggestedTable("sales.fact_orders")).toEqual({
      schema: "sales",
      table: "fact_orders",
    });
  });

  it("a dotless suggestion falls back to the documented default schema dbo", () => {
    expect(splitSuggestedTable("fact_orders")).toEqual({ schema: "dbo", table: "fact_orders" });
  });

  it("extra dots stay in the table part (first-dot split, no guessing)", () => {
    expect(splitSuggestedTable("a.b.c")).toEqual({ schema: "a", table: "b.c" });
  });

  it("trims whitespace", () => {
    expect(splitSuggestedTable("  dbo.t  ")).toEqual({ schema: "dbo", table: "t" });
  });
});

describe("bracketIdent", () => {
  it("wraps and doubles closing brackets — the only char needing escape", () => {
    expect(bracketIdent("plain")).toBe("[plain]");
    expect(bracketIdent("odd]name")).toBe("[odd]]name]");
  });
});

/** Script one connect/query outcome through a fake tedious module. */
function fakeTedious(script: {
  connectError?: { code?: string; message: string };
  requestError?: { number?: number; message: string };
  rowValue?: unknown;
  emitRow?: boolean;
}) {
  const captured: { sql?: string; config?: Record<string, any>; closed: boolean } = {
    closed: false,
  };
  class FakeRequest {
    handlers = new Map<string, (arg: any) => void>();
    constructor(
      public sql: string,
      public done: (err: unknown) => void,
    ) {
      captured.sql = sql;
    }
    on(ev: string, h: (arg: any) => void) {
      this.handlers.set(ev, h);
    }
  }
  class FakeConnection {
    handlers = new Map<string, (arg: any) => void>();
    constructor(config: Record<string, any>) {
      captured.config = config;
    }
    on(ev: string, h: (arg: any) => void) {
      this.handlers.set(ev, h);
    }
    connect(cb: (err?: unknown) => void) {
      setImmediate(() => cb(script.connectError));
    }
    execSql(req: FakeRequest) {
      setImmediate(() => {
        if (!script.requestError && script.emitRow !== false) {
          req.handlers.get("row")?.([{ value: script.rowValue }]);
        }
        req.done(script.requestError);
      });
    }
    close() {
      captured.closed = true;
    }
  }
  return {
    captured,
    module: async () => ({ Connection: FakeConnection, Request: FakeRequest }) as any,
  };
}

function deps(t: ReturnType<typeof fakeTedious>, scopes: string[] = []) {
  return {
    credentialFactory: async () => ({
      getToken: async (scope: string) => {
        scopes.push(scope);
        return { token: "sql-token-value" };
      },
    }),
    tediousModule: t.module,
  };
}

const ARGS = {
  host: "lh-ep.datawarehouse.fabric.microsoft.com",
  database: "PilotLakehouse",
  schema: "dbo",
  table: "fact_sales",
  credential: CRED,
  timeoutMs: 5_000,
};

describe("countFabricTableRows", () => {
  it("runs a real COUNT_BIG over bracket-escaped identifiers with the SQL-scope token", async () => {
    const t = fakeTedious({ rowValue: "123456" }); // tedious surfaces bigint as string
    const scopes: string[] = [];
    const res = await countFabricTableRows(
      { ...ARGS, table: "odd]name" },
      deps(t, scopes),
    );
    expect(res).toEqual({ ok: true, rows: 123456 });
    expect(scopes).toEqual([FABRIC_SQL_TOKEN_SCOPE]); // SQL audience, never the Fabric API scope
    expect(t.captured.sql).toBe(
      "SELECT COUNT_BIG(*) AS [row_count] FROM [dbo].[odd]]name]",
    );
    expect(t.captured.config?.server).toBe(ARGS.host);
    expect(t.captured.config?.options?.database).toBe(ARGS.database);
    expect(t.captured.config?.options?.encrypt).toBe(true); // TLS is never optional
    expect(t.captured.config?.options?.port).toBe(1433);
    expect(t.captured.config?.authentication).toEqual({
      type: "azure-active-directory-access-token",
      options: { token: "sql-token-value" },
    });
    expect(t.captured.closed).toBe(true);
  });

  it("numeric row values pass through unchanged", async () => {
    const t = fakeTedious({ rowValue: 42 });
    const res = await countFabricTableRows(ARGS, deps(t));
    expect(res).toEqual({ ok: true, rows: 42 });
  });

  it("rejects invalid identifiers as a query failure BEFORE acquiring any token", async () => {
    const factory = vi.fn();
    const res = await countFabricTableRows(
      { ...ARGS, table: "bad\u0000name" },
      { credentialFactory: factory as any },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("query");
      expect(res.error).toContain("invalid destination identifier");
    }
    expect(factory).not.toHaveBeenCalled();
  });

  it("token refusal classifies as signin with the Entra error intact", async () => {
    const res = await countFabricTableRows(ARGS, {
      credentialFactory: async () => ({
        getToken: async () => {
          throw new Error("AADSTS7000215: Invalid client secret provided.");
        },
      }),
      tediousModule: fakeTedious({}).module,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("signin");
      expect(res.error).toContain("AADSTS7000215");
    }
  });

  it("endpoint login refusal (18456 / Login failed) classifies as signin", async () => {
    const t = fakeTedious({
      connectError: { code: "ELOGIN", message: "Login failed for user '<token-identified principal>'." },
    });
    const res = await countFabricTableRows(ARGS, deps(t));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("signin");
      expect(res.error).toContain("Login failed");
    }
  });

  it("network-level connect failures classify as transport, not signin", async () => {
    const t = fakeTedious({
      connectError: { code: "ESOCKET", message: "connect ECONNREFUSED 10.0.0.1:1433" },
    });
    const res = await countFabricTableRows(ARGS, deps(t));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.kind).toBe("transport");
  });

  it("SQL error 208 — and ONLY 208 — means table_not_found", async () => {
    const t = fakeTedious({
      requestError: { number: 208, message: "Invalid object name 'dbo.fact_sales'." },
    });
    const res = await countFabricTableRows(ARGS, deps(t));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("table_not_found");
      expect(res.error).toContain("Invalid object name");
    }

    const other = fakeTedious({
      requestError: { number: 229, message: "The SELECT permission was denied" },
    });
    const res2 = await countFabricTableRows(ARGS, deps(other));
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.kind).toBe("query");
      expect(res2.error).toContain("229");
    }
  });

  it("a query that returns no row is a query failure — a count is never fabricated", async () => {
    const t = fakeTedious({ emitRow: false });
    const res: FabricCountResult = await countFabricTableRows(ARGS, deps(t));
    expect(res).toEqual({ ok: false, kind: "query", error: "COUNT_BIG returned no row" });
  });
});

/**
 * Task #506 — fake tedious for the column-list query: multi-row emission,
 * addParameter capture, and a TYPES bag (the real module has TYPES; the
 * count-only fake above deliberately omits it to prove the defensive path).
 */
function fakeTediousColumns(script: {
  connectError?: { code?: string; message: string };
  requestError?: { number?: number; message: string };
  rows?: [unknown, unknown][];
  omitTypes?: boolean;
}) {
  const captured: {
    sql?: string;
    params: { name: string; type: unknown; value: string }[];
    closed: boolean;
  } = { params: [], closed: false };
  const NVARCHAR = { name: "NVarChar" };
  class FakeRequest {
    handlers = new Map<string, (arg: any) => void>();
    constructor(
      public sql: string,
      public done: (err: unknown) => void,
    ) {
      captured.sql = sql;
    }
    on(ev: string, h: (arg: any) => void) {
      this.handlers.set(ev, h);
    }
    addParameter(name: string, type: unknown, value: string) {
      captured.params.push({ name, type, value });
    }
  }
  class FakeConnection {
    constructor(public config: Record<string, any>) {}
    on() {}
    connect(cb: (err?: unknown) => void) {
      setImmediate(() => cb(script.connectError));
    }
    execSql(req: FakeRequest) {
      setImmediate(() => {
        if (!script.requestError) {
          (script.rows ?? []).forEach(([name, dataType]) =>
            req.handlers.get("row")?.([{ value: name }, { value: dataType }]),
          );
        }
        req.done(script.requestError);
      });
    }
    close() {
      captured.closed = true;
    }
  }
  return {
    captured,
    module: async () =>
      ({
        Connection: FakeConnection,
        Request: FakeRequest,
        ...(script.omitTypes ? {} : { TYPES: { NVarChar: NVARCHAR } }),
      }) as any,
    NVARCHAR,
  };
}

describe("describeFabricTableColumns", () => {
  it("reads INFORMATION_SCHEMA with bound parameters — identifiers never concatenate into the WHERE clause", async () => {
    const t = fakeTediousColumns({
      rows: [
        ["ClaimID", "bigint"],
        ["Amount", "decimal"],
      ],
    });
    const scopes: string[] = [];
    const res = await describeFabricTableColumns(
      { ...ARGS, table: "odd]name" },
      {
        credentialFactory: async () => ({
          getToken: async (scope: string) => {
            scopes.push(scope);
            return { token: "sql-token-value" };
          },
        }),
        tediousModule: t.module,
      },
    );
    expect(res).toEqual({
      ok: true,
      columns: [
        { name: "ClaimID", sqlType: "bigint" },
        { name: "Amount", sqlType: "decimal" },
      ],
    });
    expect(scopes).toEqual([FABRIC_SQL_TOKEN_SCOPE]);
    expect(t.captured.sql).toContain("FROM INFORMATION_SCHEMA.COLUMNS");
    expect(t.captured.sql).toContain("TABLE_SCHEMA = @schema AND TABLE_NAME = @table");
    expect(t.captured.sql).toContain("ORDER BY ORDINAL_POSITION");
    expect(t.captured.sql).not.toContain("odd]name"); // parameterized, not spliced
    expect(t.captured.params).toEqual([
      { name: "schema", type: t.NVARCHAR, value: "dbo" },
      { name: "table", type: t.NVARCHAR, value: "odd]name" },
    ]);
    expect(t.captured.closed).toBe(true);
  });

  it("an empty column list is a query failure — a comparable table is never fabricated", async () => {
    const t = fakeTediousColumns({ rows: [] });
    const res = await describeFabricTableColumns(ARGS, deps(t as any));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("query");
      expect(res.error).toContain("no rows");
    }
  });

  it("classifies through the SAME ladder as the count: endpoint login refusal → signin", async () => {
    const t = fakeTediousColumns({
      connectError: { code: "ELOGIN", message: "Login failed for user '<token-identified principal>'." },
    });
    const res = await describeFabricTableColumns(ARGS, deps(t as any));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.kind).toBe("signin");
  });

  it("refuses an untrusted host before minting a token — same trust boundary as the count", async () => {
    let tokenMinted = 0;
    const res = await describeFabricTableColumns(
      { ...ARGS, host: "internal-db.corp.example.org" },
      {
        credentialFactory: async () => {
          tokenMinted += 1;
          throw new Error("unreachable");
        },
      },
    );
    expect(res).toMatchObject({ ok: false, kind: "transport" });
    expect(!res.ok && res.error).toContain("refused to open a SQL session");
    expect(tokenMinted).toBe(0);
  });

  it("a tedious module without TYPES.NVarChar refuses loudly instead of splicing values", async () => {
    const t = fakeTediousColumns({ rows: [["A", "int"]], omitTypes: true });
    const res = await describeFabricTableColumns(ARGS, deps(t as any));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.kind).toBe("query");
      expect(res.error).toContain("NVarChar");
    }
  });
});

describe("countFabricTableRows host trust boundary", () => {
  it("refuses an untrusted host BEFORE minting a SQL token or loading the TDS driver", async () => {
    let tokenMinted = 0;
    let tdsLoaded = 0;
    const res = await countFabricTableRows(
      { ...ARGS, host: "internal-db.corp.example.org" },
      {
        credentialFactory: async () => {
          tokenMinted += 1;
          throw new Error("unreachable — no token may be minted for an untrusted host");
        },
        tediousModule: async () => {
          tdsLoaded += 1;
          throw new Error("unreachable — TDS must never be attempted for an untrusted host");
        },
      },
    );
    expect(res).toMatchObject({ ok: false, kind: "transport" });
    expect(!res.ok && res.error).toContain("refused to open a SQL session");
    expect(tokenMinted).toBe(0);
    expect(tdsLoaded).toBe(0);
  });

  it("refuses a URI-shaped host the same way", async () => {
    const res = await countFabricTableRows(
      { ...ARGS, host: "https://169.254.169.254/instance" },
      {
        credentialFactory: async () => {
          throw new Error("unreachable");
        },
      },
    );
    expect(res).toMatchObject({ ok: false, kind: "transport" });
    expect(!res.ok && res.error).toContain("bare hostname");
  });
});
