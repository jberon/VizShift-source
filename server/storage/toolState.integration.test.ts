/**
 * Task #286 — per-user tool-state storage integration test.
 *
 * GATED by `RUN_MSSQL_INTEGRATION=1` (same convention as
 * `db.datetime2.integration.test.ts`); auto-skips without a live SQL Server.
 *
 * Proves against the REAL unique-indexed table what the hermetic route tests
 * can only assert structurally:
 *   • per-user isolation — user A's read can never return user B's row for
 *     the same toolKey (the route derives userKey from the session; here we
 *     prove the storage keying itself cannot cross streams);
 *   • upsert semantics — one row per (user_key, tool_key), last write wins;
 *   • the AUTH_DISABLED synthetic "anonymous" id round-trips as a user key
 *     (plain NVARCHAR, no GUID cast).
 */
import "../loadEnv"; // .env is loaded by loadEnv.ts, not dotenv
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../db.mssql";
import { createToolStateMethods } from "./toolState";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";

// Unique per run so parallel/repeated runs never collide; cleaned up after.
const USER_A = `it-a-${randomUUID()}`.slice(0, 64);
const USER_B = `it-b-${randomUUID()}`.slice(0, 64);
const ANON = "anonymous";
const TOOL_KEY = `it-tool-${randomUUID().slice(0, 8)}`;

const methods = createToolStateMethods(db);

afterAll(async () => {
  if (!GATED) return;
  await db
    .deleteFrom("user_tool_state")
    .where("user_key", "in", [USER_A, USER_B, ANON])
    .where("tool_key", "=", TOOL_KEY)
    .execute();
  await db.destroy();
});

describe.skipIf(!GATED)("tool-state storage (live MSSQL)", () => {
  it("keeps user A and user B fully isolated on the same toolKey", async () => {
    await methods.upsertUserToolState(USER_A, TOOL_KEY, JSON.stringify({ owner: "A" }), 0);
    await methods.upsertUserToolState(USER_B, TOOL_KEY, JSON.stringify({ owner: "B" }), 0);

    const a = await methods.getUserToolState(USER_A, TOOL_KEY);
    const b = await methods.getUserToolState(USER_B, TOOL_KEY);

    expect(JSON.parse(a!.state)).toEqual({ owner: "A" });
    expect(JSON.parse(b!.state)).toEqual({ owner: "B" });
    expect(a!.userKey).toBe(USER_A);
    expect(b!.userKey).toBe(USER_B);
  });

  it("upserts in place — one row per (user, tool), last write wins", async () => {
    const first = await methods.getUserToolState(USER_A, TOOL_KEY);
    const expected = first?.revision ?? 0;
    await methods.upsertUserToolState(USER_A, TOOL_KEY, JSON.stringify({ rev: 1 }), expected);
    await methods.upsertUserToolState(USER_A, TOOL_KEY, JSON.stringify({ rev: 2 }), expected + 1);

    const rows = await db
      .selectFrom("user_tool_state")
      .selectAll()
      .where("user_key", "=", USER_A)
      .where("tool_key", "=", TOOL_KEY)
      .execute();
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0].state)).toEqual({ rev: 2 });
  });

  it("concurrent upserts to a fresh row settle on exactly one row", async () => {
    const freshKey = `it-race-${randomUUID().slice(0, 8)}`;
    try {
      await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          methods.upsertUserToolState(USER_A, freshKey, JSON.stringify({ writer: i }), 0),
        ),
      );
      const rows = await db
        .selectFrom("user_tool_state")
        .selectAll()
        .where("user_key", "=", USER_A)
        .where("tool_key", "=", freshKey)
        .execute();
      expect(rows).toHaveLength(1);
    } finally {
      await db
        .deleteFrom("user_tool_state")
        .where("user_key", "=", USER_A)
        .where("tool_key", "=", freshKey)
        .execute();
    }
  });

  it('round-trips the AUTH_DISABLED synthetic "anonymous" user key', async () => {
    const current = await methods.getUserToolState(ANON, TOOL_KEY);
    await methods.upsertUserToolState(
      ANON,
      TOOL_KEY,
      JSON.stringify({ anon: true }),
      current?.revision ?? 0,
    );
    const row = await methods.getUserToolState(ANON, TOOL_KEY);
    expect(JSON.parse(row!.state)).toEqual({ anon: true });
    // And it never bleeds into a real user's read:
    const a = await methods.getUserToolState(USER_A, TOOL_KEY);
    expect(a === undefined || JSON.parse(a.state).anon === undefined).toBe(true);
  });

  it("rejects a stale revision without overwriting newer state", async () => {
    const key = `it-cas-${randomUUID().slice(0, 8)}`;
    try {
      const created = await methods.upsertUserToolState(USER_A, key, '{"value":1}', 0);
      if (!("saved" in created)) throw new Error("unexpected create conflict");
      const newer = await methods.upsertUserToolState(
        USER_A,
        key,
        '{"value":2}',
        created.saved.revision,
      );
      expect("saved" in newer).toBe(true);
      const stale = await methods.upsertUserToolState(
        USER_A,
        key,
        '{"value":"stale"}',
        created.saved.revision,
      );
      expect("conflict" in stale && stale.conflict.revision).toBe(created.saved.revision + 1);
      expect(JSON.parse((await methods.getUserToolState(USER_A, key))!.state)).toEqual({ value: 2 });
    } finally {
      await db.deleteFrom("user_tool_state").where("user_key", "=", USER_A).where("tool_key", "=", key).execute();
    }
  });
});
