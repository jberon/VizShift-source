import { describe, it, expect } from "vitest";
import {
  matchPattern,
  basenameOf,
  lookupQvdRegistry,
  validateUpstreamConfig,
  qvdRegistryInsertSchema,
  qvdUpstreamConfigSchema,
} from "./qvdRegistry";

describe("qvdRegistry / matchPattern", () => {
  it("exact match (case-insensitive)", () => {
    expect(matchPattern("Sales.qvd", "sales.qvd")).toBe(true);
    expect(matchPattern("Sales.qvd", "Sales2.qvd")).toBe(false);
  });
  it("trailing wildcard", () => {
    expect(matchPattern("Sales_*", "Sales_2024.qvd")).toBe(true);
    expect(matchPattern("Sales_*.qvd", "Sales_2024.qvd")).toBe(true);
    expect(matchPattern("Sales_*.qvd", "Sales.qvd")).toBe(false);
  });
  it("leading wildcard", () => {
    expect(matchPattern("*.qvd", "anything.qvd")).toBe(true);
    expect(matchPattern("*_archive.qvd", "Sales_archive.qvd")).toBe(true);
  });
});

describe("qvdRegistry / lookupQvdRegistry", () => {
  const entries = [
    { id: "1", filenamePattern: "Sales_*.qvd", upstreamKind: "sql_server" as const, upstreamConfig: {} },
    { id: "2", filenamePattern: "Sales_2024.qvd", upstreamKind: "parquet" as const, upstreamConfig: {} },
    { id: "3", filenamePattern: "*.qvd", upstreamKind: "csv" as const, upstreamConfig: {} },
  ];
  it("prefers exact match over wildcards", () => {
    expect(lookupQvdRegistry(entries, "Sales_2024.qvd")?.id).toBe("2");
  });
  it("prefers longer literal over shorter literal in wildcards", () => {
    expect(lookupQvdRegistry(entries, "Sales_2025.qvd")?.id).toBe("1");
  });
  it("falls back to broad wildcard", () => {
    expect(lookupQvdRegistry(entries, "Inventory.qvd")?.id).toBe("3");
  });
  it("returns null on no match", () => {
    const narrow = entries.filter((e) => e.id !== "3");
    expect(lookupQvdRegistry(narrow, "Inventory.qvd")).toBeNull();
  });
  it("matches against basename only, ignoring path", () => {
    expect(lookupQvdRegistry(entries, "C:\\Qlik\\QVDs\\Sales_2024.qvd")?.id).toBe("2");
    expect(lookupQvdRegistry(entries, "/mnt/qvd/Sales_2024.qvd")?.id).toBe("2");
  });
});

describe("qvdRegistry / basenameOf", () => {
  it("handles windows + posix paths", () => {
    expect(basenameOf("C:\\a\\b\\c.qvd")).toBe("c.qvd");
    expect(basenameOf("/a/b/c.qvd")).toBe("c.qvd");
    expect(basenameOf("c.qvd")).toBe("c.qvd");
  });
});

describe("qvdRegistry / validateUpstreamConfig", () => {
  it("sql_server requires server, database, table-or-query", () => {
    expect(validateUpstreamConfig("sql_server", {}).ok).toBe(false);
    expect(validateUpstreamConfig("sql_server", { server: "s", database: "d", table: "t" }).ok).toBe(true);
    expect(validateUpstreamConfig("sql_server", { server: "s", database: "d", query: "select 1" }).ok).toBe(true);
    // Fabric Warehouse validates like the other TDS/SQL kinds: server (the
    // workspace SQL endpoint) + database + table-or-query.
    expect(validateUpstreamConfig("fabric_warehouse", {}).ok).toBe(false);
    expect(validateUpstreamConfig("fabric_warehouse", { server: "ws.fabric", database: "WH" }).ok).toBe(false);
    expect(validateUpstreamConfig("fabric_warehouse", { server: "ws.fabric", database: "WH", table: "T" }).ok).toBe(true);
    expect(validateUpstreamConfig("fabric_warehouse", { server: "ws.fabric", database: "WH", query: "select 1" }).ok).toBe(true);
  });
  it("odbc requires dsn + query", () => {
    expect(validateUpstreamConfig("odbc", { dsn: "d" }).ok).toBe(false);
    expect(validateUpstreamConfig("odbc", { dsn: "d", query: "select 1" }).ok).toBe(true);
  });
  it("parquet requires filePath", () => {
    expect(validateUpstreamConfig("parquet", {}).ok).toBe(false);
    expect(validateUpstreamConfig("parquet", { filePath: "/x.parquet" }).ok).toBe(true);
  });
  it("oracle requires tnsName-or-server + table-or-query", () => {
    expect(validateUpstreamConfig("oracle", { table: "t" }).ok).toBe(false);
    expect(validateUpstreamConfig("oracle", { tnsName: "ORCL", table: "t" }).ok).toBe(true);
  });
  it("Task #63: oracle host-only without serviceName is rejected", () => {
    const r = validateUpstreamConfig("oracle", { server: "edw.corp", table: "t" });
    expect(r.ok).toBe(false);
    expect((r as { ok: false; error: string }).error).toMatch(/serviceName/);
  });
  it("Task #63: oracle host + serviceName + table is accepted", () => {
    expect(
      validateUpstreamConfig("oracle", {
        server: "edw.corp",
        serviceName: "ORCLPDB1",
        table: "t",
      }).ok,
    ).toBe(true);
  });
  it("Task #63: oracle dual tnsName + server is rejected (ambiguous intent)", () => {
    const r = validateUpstreamConfig("oracle", {
      tnsName: "ORCL",
      server: "edw.corp",
      serviceName: "ORCLPDB1",
      table: "t",
    });
    expect(r.ok).toBe(false);
    expect((r as { ok: false; error: string }).error).toMatch(/EITHER.*OR.*not both/);
  });
});

describe("qvdRegistry / insert schema", () => {
  it("rejects path separators in pattern", () => {
    const r = qvdRegistryInsertSchema.safeParse({
      filenamePattern: "subdir/Sales.qvd",
      upstreamKind: "sql_server",
      upstreamConfig: { server: "s", database: "d", table: "t" },
    });
    expect(r.success).toBe(false);
  });
  it("rejects multiple wildcards", () => {
    const r = qvdRegistryInsertSchema.safeParse({
      filenamePattern: "*Sales*",
      upstreamKind: "sql_server",
      upstreamConfig: { server: "s", database: "d", table: "t" },
    });
    expect(r.success).toBe(false);
  });
  it("accepts a one-wildcard pattern at the end", () => {
    const r = qvdRegistryInsertSchema.safeParse({
      filenamePattern: "Sales_*",
      upstreamKind: "sql_server",
      upstreamConfig: { server: "s", database: "d", table: "t" },
    });
    expect(r.success).toBe(true);
  });
});

describe("qvdUpstreamConfigSchema / injection hardening", () => {
  it("accepts realistic identity values (hostnames, instances, UNC paths, TNS descriptors)", () => {
    expect(
      qvdUpstreamConfigSchema.safeParse({
        server: "edw-prod.corp.example.org,1433",
        database: "ClaimsDW",
        schema: "dbo",
        table: "fact_sales",
      }).success,
    ).toBe(true);
    expect(
      qvdUpstreamConfigSchema.safeParse({ server: "HOST\\SQLEXPRESS", database: "d", table: "t" })
        .success,
    ).toBe(true);
    expect(
      qvdUpstreamConfigSchema.safeParse({ filePath: "\\\\share\\gold\\fact 2026.parquet" }).success,
    ).toBe(true);
    expect(
      qvdUpstreamConfigSchema.safeParse({
        tnsName: "(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=h)(PORT=1521))(CONNECT_DATA=(SERVICE_NAME=svc)))",
      }).success,
    ).toBe(true);
    // MySQL uses backticks for identifiers, so `query` must still allow them
    // plus multi-line SQL.
    expect(
      qvdUpstreamConfigSchema.safeParse({
        dsn: "TeradataDW",
        query: "SELECT `id`,\n  `name`\nFROM `t`",
      }).success,
    ).toBe(true);
  });

  it("rejects a backtick in an identity field (Markdown code-span breakout)", () => {
    const r = qvdUpstreamConfigSchema.safeParse({
      server: "edw`\n\n## Injected heading\n- run: `rm -rf /`",
      database: "d",
      table: "t",
    });
    expect(r.success).toBe(false);
  });

  it("rejects a newline in any identity field", () => {
    for (const field of ["server", "database", "schema", "table", "dsn", "tnsName", "serviceName", "filePath"]) {
      const r = qvdUpstreamConfigSchema.safeParse({ [field]: "a\nb" });
      expect(r.success, `${field} should reject a newline`).toBe(false);
    }
  });

  it("rejects a NUL byte even inside free-form query", () => {
    expect(qvdUpstreamConfigSchema.safeParse({ query: "SELECT 1\u0000" }).success).toBe(false);
  });

  it("enforces a length ceiling on identity fields", () => {
    expect(qvdUpstreamConfigSchema.safeParse({ server: "x".repeat(257) }).success).toBe(false);
    expect(qvdUpstreamConfigSchema.safeParse({ server: "x".repeat(256) }).success).toBe(true);
  });
});

describe("qvdRegistry / validateUpstreamConfig — rest (Task #468)", () => {
  const URL_OK = "https://api.example.org/v1/sales";
  it("requires a parseable http(s) url", () => {
    expect(validateUpstreamConfig("rest", {}).ok).toBe(false);
    expect(validateUpstreamConfig("rest", { url: "not a url" }).ok).toBe(false);
    expect(validateUpstreamConfig("rest", { url: "ftp://files.example.org/f" }).ok).toBe(false);
    expect(validateUpstreamConfig("rest", { url: URL_OK }).ok).toBe(true);
  });
  it("GET only — anything else fails closed with the refresh rationale", () => {
    expect(validateUpstreamConfig("rest", { url: URL_OK, method: "GET" }).ok).toBe(true);
    expect(validateUpstreamConfig("rest", { url: URL_OK, method: "get" }).ok).toBe(true);
    const r = validateUpstreamConfig("rest", { url: URL_OK, method: "POST" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/safely re-issued/);
  });
  it("header NAMES only — pasted name/value pairs are rejected with the honesty message", () => {
    expect(
      validateUpstreamConfig("rest", { url: URL_OK, headerNames: ["X-Api-Key", "X-Env"] }).ok,
    ).toBe(true);
    // A pasted "Name: value" or "Name=value" pair must never smuggle a
    // value into the registry (names-only contract).
    const colon = validateUpstreamConfig("rest", {
      url: URL_OK,
      headerNames: ["X-Custom: pasted"],
    });
    expect(colon.ok).toBe(false);
    if (!colon.ok) expect(colon.error).toMatch(/never stored/);
    expect(
      validateUpstreamConfig("rest", { url: URL_OK, headerNames: ["X-Custom=pasted"] }).ok,
    ).toBe(false);
    expect(
      validateUpstreamConfig("rest", { url: URL_OK, headerNames: ["Bad Header"] }).ok,
    ).toBe(false);
    expect(validateUpstreamConfig("rest", { url: URL_OK, headerNames: [" "] }).ok).toBe(false);
  });
  it("schema caps headerNames at 32 entries", () => {
    const many = Array.from({ length: 33 }, (_, i) => `X-H${i}`);
    expect(qvdUpstreamConfigSchema.safeParse({ headerNames: many }).success).toBe(false);
    expect(
      qvdUpstreamConfigSchema.safeParse({ headerNames: many.slice(0, 32) }).success,
    ).toBe(true);
  });
  it("rejects credentials embedded in the URL (user:password@) — never stored", () => {
    const r = validateUpstreamConfig("rest", {
      url: "https://svc:hunter2@api.example.org/v1/sales",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/never stored/);
    // Username-only and password-only shapes are the same leak.
    expect(
      validateUpstreamConfig("rest", { url: "https://svc@api.example.org/v1" }).ok,
    ).toBe(false);
    expect(
      validateUpstreamConfig("rest", { url: "https://:hunter2@api.example.org/v1" }).ok,
    ).toBe(false);
  });
  it("rejects credential-shaped query parameters, names the offender", () => {
    for (const q of [
      "api_key=abc123",
      "apikey=abc123",
      "access_token=abc123",
      "token=abc123",
      "sig=abc123",
      "X-Amz-Security-Token=abc123", // suffix match on …token
      "client_secret=abc123",
      "key=abc123",
      // Signed-URL families: the signed URL IS the credential.
      "X-Amz-Signature=abc123", // AWS SigV4
      "X-Amz-Credential=abc123",
      "AWSAccessKeyId=abc123", // AWS SigV2
      "X-Goog-Signature=abc123", // GCS signed URL
      "X-Goog-Credential=abc123",
      "x-signature=abc123",
      "x-sig=abc123",
      "auth_key=abc123",
    ]) {
      const r = validateUpstreamConfig("rest", {
        url: `https://api.example.org/v1/sales?${q}`,
      });
      expect(r.ok, q).toBe(false);
      if (!r.ok) {
        expect(r.error).toMatch(/looks like a credential/);
        expect(r.error).toContain(q.split("=")[0]);
      }
    }
  });
  it("benign query parameters stay legal (exact/suffix match only, not contains)", () => {
    for (const q of [
      "region=east&page=2",
      "keyword=sales", // "key" is exact-only; keyword passes
      "author=vizshift", // "auth" is exact-only
      "format=json&monkey=1",
    ]) {
      expect(
        validateUpstreamConfig("rest", { url: `https://api.example.org/v1?${q}` }).ok,
        q,
      ).toBe(true);
    }
  });
});
