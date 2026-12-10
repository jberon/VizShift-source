/**
 * Row-shape + posture pins for the MySQL similar-tables suggester.
 *
 * Found against a real MySQL 8 server (Task #372): information_schema
 * columns come back in canonical UPPERCASE (TABLE_NAME) regardless of
 * the case written in the SELECT list — 5.7 echoed the query's casing,
 * 8.0 does not. Without explicit aliases every candidate mapped to
 * {schema:null, table:"undefined"} and the scorer silently discarded
 * them. These tests pin:
 *   - the SELECT uses explicit lowercase aliases (echoed as written on
 *     every MySQL/MariaDB version)
 *   - the mapper tolerates BOTH lowercase-aliased and canonical
 *     UPPERCASE row keys (belt-and-suspenders)
 *   - rows with neither key are dropped, never emitted as "undefined"
 *   - the connection keeps the fail-closed TLS posture (verification +
 *     hostname check by default)
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mysqlState, mysqlCreate, credState } = vi.hoisted(() => {
  const mysqlState = {
    rows: [] as Array<Record<string, unknown>>,
    calls: [] as Array<Record<string, unknown>>,
    queries: [] as Array<{ sql: string; params: unknown[] }>,
  };
  const credState = { value: null as Record<string, unknown> | null };
  const mysqlCreate = async (opts: Record<string, unknown>) => {
    mysqlState.calls.push(opts);
    return {
      async query(sql: string, params: unknown[]) {
        mysqlState.queries.push({ sql, params });
        return [mysqlState.rows, []];
      },
      async end() {},
    };
  };
  return { mysqlState, mysqlCreate, credState };
});

vi.mock("mysql2/promise", () => ({
  createConnection: mysqlCreate,
  default: { createConnection: mysqlCreate },
}));
vi.mock("./qvdProbeCredentials", () => ({
  getProbeCredentialFor: vi.fn(async () => credState.value),
}));

import { defaultListSimilarTables } from "./qvdRegistrySimilarTables";

const INPUT = {
  kind: "mysql",
  cfg: { server: "db.internal:3306", database: "probedb", table: "orders" },
  brokenTable: "probe_target_gone",
} as unknown as Parameters<typeof defaultListSimilarTables>[0];

beforeEach(() => {
  mysqlState.rows = [];
  mysqlState.calls = [];
  mysqlState.queries = [];
  credState.value = { user: "probe", password: "pw", database: "probedb" };
});

describe("listMysql row-shape mapping (MySQL 8 uppercase info_schema)", () => {
  it("maps canonical UPPERCASE keys (real MySQL 8 shape without alias echo)", async () => {
    mysqlState.rows = [{ TABLE_SCHEMA: "probedb", TABLE_NAME: "probe_target" }];
    const out = await defaultListSimilarTables(INPUT);
    expect(out).toEqual([{ schema: "probedb", table: "probe_target" }]);
  });

  it("maps lowercase aliased keys (aliases echoed as written)", async () => {
    mysqlState.rows = [{ table_schema: "probedb", table_name: "probe_target" }];
    const out = await defaultListSimilarTables(INPUT);
    expect(out).toEqual([{ schema: "probedb", table: "probe_target" }]);
  });

  it("drops rows with neither key instead of emitting 'undefined'", async () => {
    mysqlState.rows = [{ bogus: 1 }, { TABLE_NAME: "probe_targets" }];
    const out = await defaultListSimilarTables(INPUT);
    expect(out).toEqual([{ schema: null, table: "probe_targets" }]);
  });

  it("SELECT uses explicit lowercase aliases so the echo is version-stable", async () => {
    mysqlState.rows = [];
    await defaultListSimilarTables(INPUT);
    expect(mysqlState.queries).toHaveLength(1);
    const sql = mysqlState.queries[0].sql;
    expect(sql).toMatch(/TABLE_SCHEMA\s+AS\s+table_schema/i);
    expect(sql).toMatch(/TABLE_NAME\s+AS\s+table_name/i);
  });

  it("keeps the fail-closed TLS posture (verification + hostname check by default)", async () => {
    mysqlState.rows = [];
    await defaultListSimilarTables(INPUT);
    expect(mysqlState.calls).toHaveLength(1);
    expect(mysqlState.calls[0].ssl).toEqual({
      rejectUnauthorized: true,
      verifyIdentity: true,
    });
  });
});
