import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { __resetDbProviderCacheForTests } from "../db/provider";
import { ensureSqliteReady, __resetSqliteBootForTests } from "../db/sqliteBoot";
import { createToolStateMethods } from "./toolState";

let tmp: string;

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-tool-state-it-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady();
}, 60_000);

afterAll(async () => {
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  process.env.DB_PROVIDER = "mssql";
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  rmSync(tmp, { recursive: true, force: true });
});

async function methods() {
  const { db } = await import("../db.sqlite");
  return createToolStateMethods(db);
}

describe("tool-state CAS (SQLite)", () => {
  it("increments revisions and never lets a stale writer overwrite", async () => {
    const store = await methods();
    const created = await store.upsertUserToolState("user-a", "planner", '{"value":1}', 0);
    expect("saved" in created && created.saved.revision).toBe(1);
    if (!("saved" in created)) throw new Error("unexpected conflict");

    const newer = await store.upsertUserToolState(
      "user-a",
      "planner",
      '{"value":2}',
      created.saved.revision,
    );
    expect("saved" in newer && newer.saved.revision).toBe(2);

    const stale = await store.upsertUserToolState(
      "user-a",
      "planner",
      '{"value":"stale"}',
      created.saved.revision,
    );
    expect("conflict" in stale && stale.conflict.revision).toBe(2);
    expect(JSON.parse((await store.getUserToolState("user-a", "planner"))!.state)).toEqual({
      value: 2,
    });
  });

  it("allows only one concurrent expectedRevision=0 creator", async () => {
    const store = await methods();
    const results = await Promise.all([
      store.upsertUserToolState("user-a", "fresh", '{"writer":1}', 0),
      store.upsertUserToolState("user-a", "fresh", '{"writer":2}', 0),
    ]);
    expect(results.filter((result) => "saved" in result)).toHaveLength(1);
    expect(results.filter((result) => "conflict" in result)).toHaveLength(1);
  });
});