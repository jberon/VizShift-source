import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { resolveDbProvider, __resetDbProviderCacheForTests } from "./provider";

/**
 * Provider resolution contract:
 *   - explicit DB_PROVIDER wins (sqlite | mssql), anything else throws
 *   - unset + no MSSQL config → sqlite (the zero-config default)
 *   - unset + MSSQL config present → refuse to guess (data-protection guard)
 *   - resolution is cached until the test seam resets it
 */
describe("resolveDbProvider", () => {
  const KEYS = ["DB_PROVIDER", "MSSQL_CONNECTION_STRING", "DATABASE_URL"] as const;
  let snapshot: Record<string, string | undefined>;

  beforeEach(() => {
    snapshot = {};
    for (const k of KEYS) {
      snapshot[k] = process.env[k];
      Reflect.deleteProperty(process.env, k);
    }
    __resetDbProviderCacheForTests();
  });

  afterEach(() => {
    for (const k of KEYS) {
      if (snapshot[k] === undefined) Reflect.deleteProperty(process.env, k);
      else process.env[k] = snapshot[k];
    }
    __resetDbProviderCacheForTests();
  });

  it("returns sqlite when explicitly chosen", () => {
    process.env.DB_PROVIDER = "sqlite";
    expect(resolveDbProvider()).toBe("sqlite");
  });

  it("returns mssql when explicitly chosen (case/whitespace tolerant)", () => {
    process.env.DB_PROVIDER = "  MSSQL  ";
    expect(resolveDbProvider()).toBe("mssql");
  });

  it("throws on an unsupported explicit value", () => {
    process.env.DB_PROVIDER = "postgres";
    expect(() => resolveDbProvider()).toThrow(/not a supported value/);
  });

  it("defaults to sqlite with no configuration at all", () => {
    expect(resolveDbProvider()).toBe("sqlite");
  });

  it("refuses to guess when MSSQL_CONNECTION_STRING is present but DB_PROVIDER is unset", () => {
    process.env.MSSQL_CONNECTION_STRING = "Server=db.example.org,1433;Database=qs;User Id=u;Password=p;";
    expect(() => resolveDbProvider()).toThrow(/DB_PROVIDER=mssql/);
  });

  it("refuses to guess on an mssql:// DATABASE_URL too", () => {
    process.env.DATABASE_URL = "mssql://u:p@db.example.org:1433/qs";
    expect(() => resolveDbProvider()).toThrow(/DB_PROVIDER=mssql/);
  });

  it("ignores non-mssql DATABASE_URL schemes", () => {
    process.env.DATABASE_URL = "postgres://u:p@db.example.org:5432/qs";
    expect(resolveDbProvider()).toBe("sqlite");
  });

  it("explicit mssql choice wins even without a connection string", () => {
    // Config completeness is the client's concern (clear error at first
    // query) — provider resolution only decides WHICH engine.
    process.env.DB_PROVIDER = "mssql";
    expect(resolveDbProvider()).toBe("mssql");
  });

  it("caches the resolution until the test seam resets it", () => {
    expect(resolveDbProvider()).toBe("sqlite");
    process.env.DB_PROVIDER = "mssql";
    expect(resolveDbProvider()).toBe("sqlite"); // cached
    __resetDbProviderCacheForTests();
    expect(resolveDbProvider()).toBe("mssql");
  });
});
