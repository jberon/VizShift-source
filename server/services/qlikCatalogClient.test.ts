import { describe, it, expect, vi } from "vitest";
import {
  fetchCatalog,
  mapCatalogToCandidates,
  normalizePattern,
  parseConnectionString,
} from "./qlikCatalogClient";

describe("normalizePattern", () => {
  it("strips folders and forces .qvd suffix when missing", () => {
    expect(normalizePattern("Sales_2024")).toBe("Sales_2024.qvd");
    expect(normalizePattern("C:\\qvds\\Sales_2024.qvd")).toBe("Sales_2024.qvd");
    expect(normalizePattern("/mnt/qvds/Sales.qvw")).toBe("Sales.qvw");
  });
  it("preserves patterns with wildcards untouched", () => {
    expect(normalizePattern("Sales_*")).toBe("Sales_*");
  });
  it("trims wrapping quotes", () => {
    expect(normalizePattern('"Sales.qvd"')).toBe("Sales.qvd");
  });
});

describe("parseConnectionString", () => {
  it("extracts server + database from an OLEDB SQL Server string", () => {
    const cfg = parseConnectionString(
      "Provider=SQLOLEDB;Data Source=warehouse;Initial Catalog={EDW};Integrated Security=SSPI;",
      "sql_server",
    );
    expect(cfg).toMatchObject({ server: "warehouse", database: "EDW" });
  });
  it("extracts DSN from an ODBC string", () => {
    const cfg = parseConnectionString("DSN=MyDsn;UID=u;PWD=p;", "odbc");
    expect(cfg).toMatchObject({ dsn: "MyDsn" });
  });
  it("extracts a TNS name", () => {
    const cfg = parseConnectionString(
      "Provider=OraOLEDB.Oracle;TNS=PROD_TNS;User Id=ro;",
      "oracle",
    );
    expect(cfg).toMatchObject({ tnsName: "PROD_TNS" });
  });
  it("treats folder/file connection strings as filePath", () => {
    expect(parseConnectionString("/data/x.parquet", "parquet")).toMatchObject({
      filePath: "/data/x.parquet",
    });
  });
  it("handles braces around values containing semicolons", () => {
    const cfg = parseConnectionString(
      "Data Source={my;weird;server};Initial Catalog=ok;",
      "sql_server",
    );
    expect(cfg.server).toBe("my;weird;server");
    expect(cfg.database).toBe("ok");
  });
});

describe("mapCatalogToCandidates", () => {
  it("maps a SQL Server connection into a sql_server registry payload", () => {
    const out = mapCatalogToCandidates([
      {
        id: "abc",
        name: "Sales_2024.qvd",
        type: "OLEDB",
        connectionstring: "Provider=SQLOLEDB;Data Source=wh;Initial Catalog=EDW;",
      },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].payload.upstreamKind).toBe("sql_server");
    expect(out[0].payload.upstreamConfig).toMatchObject({ server: "wh", database: "EDW" });
    // Mapper can't know table from the connection string — so the row
    // surfaces a skipReason from validateUpstreamConfig (which requires
    // table-or-query). The admin sees it in the dry-run preview and can
    // edit before confirm.
    expect(out[0].skipReason).toMatch(/table.*query/i);
  });

  it("flags catalog rows with no name as skip", () => {
    const out = mapCatalogToCandidates([{ name: "", type: "OLEDB" }]);
    expect(out[0].skipReason).toMatch(/no `name`/);
  });

  it("forces .qvd suffix when name omits it", () => {
    const out = mapCatalogToCandidates([
      {
        name: "Sales",
        type: "OLEDB",
        connectionstring: "Data Source=wh;Initial Catalog=EDW;",
      },
    ]);
    expect(out[0].payload.filenamePattern).toBe("Sales.qvd");
  });

  it("infers ODBC kind from `dsn=` token in connection string", () => {
    const out = mapCatalogToCandidates([
      { name: "x.qvd", type: "ODBC", connectionstring: "DSN=Foo;UID=u;" },
    ]);
    expect(out[0].payload.upstreamKind).toBe("odbc");
    expect(out[0].payload.upstreamConfig.dsn).toBe("Foo");
  });

  it("rejects rows whose normalized pattern fails Zod (e.g. path separators)", () => {
    // normalizePattern strips folders, so we use a raw row that yields
    // a pattern containing characters Zod rejects in the basename.
    const out = mapCatalogToCandidates([
      { name: "bad pattern.qvd\nwith newline", type: "OLEDB", connectionstring: "" },
    ]);
    // The newline in the basename should fail the schema's regex even
    // though the mapper would otherwise hand it through.
    expect(out[0].skipReason).toMatch(/edit manually/i);
  });

  it("infers parquet from a .parquet path", () => {
    const out = mapCatalogToCandidates([
      { name: "p.qvd", type: "Folder", connectionstring: "/data/x.parquet" },
    ]);
    expect(out[0].payload.upstreamKind).toBe("parquet");
    expect(out[0].payload.upstreamConfig.filePath).toBe("/data/x.parquet");
  });
});

describe("fetchCatalog (paging + retry)", () => {
  function makeOkPage(rows: unknown[]) {
    return {
      statusCode: 200,
      bodyText: async () => JSON.stringify(rows),
      bodyJson: async () => rows,
    };
  }
  function makeErr(statusCode: number, body = "") {
    return {
      statusCode,
      bodyText: async () => body,
      bodyJson: async () => ({ error: body }),
    };
  }

  it("pages until a short page is returned", async () => {
    const calls: string[] = [];
    const fetcher = vi.fn(async (url: string) => {
      calls.push(url);
      if (url.includes("skip=0")) return makeOkPage(Array(500).fill({ name: "a.qvd" }));
      if (url.includes("skip=500")) return makeOkPage(Array(500).fill({ name: "b.qvd" }));
      if (url.includes("skip=1000")) return makeOkPage([{ name: "c.qvd" }]); // short
      return makeOkPage([]);
    });
    const rows = await fetchCatalog(
      { baseUrl: "https://qlik", apiKey: "k" },
      { pageSize: 500, fetcher, retryBackoffMs: 1 },
    );
    expect(rows).toHaveLength(1001);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("stops at maxRows so a runaway server can't OOM the importer", async () => {
    const fetcher = vi.fn(async () => makeOkPage(Array(500).fill({ name: "x.qvd" })));
    const rows = await fetchCatalog(
      { baseUrl: "https://qlik", apiKey: "k" },
      { pageSize: 500, maxRows: 1000, fetcher, retryBackoffMs: 1 },
    );
    expect(rows.length).toBe(1000);
  });

  it("retries on 503 then succeeds", async () => {
    let n = 0;
    const fetcher = vi.fn(async () => {
      n++;
      if (n < 3) return makeErr(503, "busy");
      return makeOkPage([{ name: "ok.qvd" }]);
    });
    const rows = await fetchCatalog(
      { baseUrl: "https://qlik", apiKey: "k" },
      { fetcher, retryBackoffMs: 1, maxRetries: 3 },
    );
    expect(rows).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("does NOT retry on a 4xx other than 408/425/429", async () => {
    const fetcher = vi.fn(async () => makeErr(401, "bad token"));
    await expect(
      fetchCatalog(
        { baseUrl: "https://qlik", apiKey: "k" },
        { fetcher, retryBackoffMs: 1, maxRetries: 3 },
      ),
    ).rejects.toThrow(/401/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("retries on a thrown network error and gives up after maxRetries", async () => {
    const fetcher = vi.fn(async () => {
      throw new Error("ECONNRESET");
    });
    await expect(
      fetchCatalog(
        { baseUrl: "https://qlik", apiKey: "k" },
        { fetcher, retryBackoffMs: 1, maxRetries: 2 },
      ),
    ).rejects.toThrow(/ECONNRESET/);
    expect(fetcher).toHaveBeenCalledTimes(3); // initial + 2 retries
  });

  it("unwraps Qlik Cloud `{ data: [...] }` envelope", async () => {
    const fetcher = vi.fn(async () => ({
      statusCode: 200,
      bodyText: async () => "",
      bodyJson: async () => ({ data: [{ name: "cloud.qvd" }] }),
    }));
    const rows = await fetchCatalog(
      { baseUrl: "https://qlik", apiKey: "k" },
      { fetcher, retryBackoffMs: 1 },
    );
    expect(rows).toEqual([{ name: "cloud.qvd" }]);
  });
});
