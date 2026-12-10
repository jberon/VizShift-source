import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type session from "express-session";
import { SqliteSessionStore } from "./sqliteSessionStore";
import { rawSqliteHandle, __closeSqliteForTests } from "../db.sqlite";

/** Real better-sqlite3 against an in-memory DB — the store's SQL and the
 *  ISO-8601 expiry semantics are the things worth testing, not mocks. */

let store: SqliteSessionStore;

const asyncGet = (sid: string) =>
  new Promise<session.SessionData | null | undefined>((res, rej) =>
    store.get(sid, (e, s) => (e ? rej(e) : res(s))),
  );
const asyncSet = (sid: string, sess: session.SessionData) =>
  new Promise<void>((res, rej) => store.set(sid, sess, (e) => (e ? rej(e) : res())));
const asyncDestroy = (sid: string) =>
  new Promise<void>((res, rej) => store.destroy(sid, (e) => (e ? rej(e) : res())));
const asyncTouch = (sid: string, sess: session.SessionData) =>
  new Promise<void>((res, rej) => store.touch(sid, sess, (e) => (e ? rej(e) : res())));
const asyncLength = () =>
  new Promise<number>((res, rej) => store.length((e, n) => (e ? rej(e) : res(n!))));

function sess(data: Record<string, unknown>, expires?: Date): session.SessionData {
  return { cookie: { expires } as never, ...data } as unknown as session.SessionData;
}

beforeAll(async () => {
  await __closeSqliteForTests();
  process.env.SQLITE_DB_PATH = ":memory:";
  rawSqliteHandle().exec(
    `CREATE TABLE sessions (
       sid TEXT PRIMARY KEY NOT NULL,
       session TEXT NOT NULL,
       expires TEXT NOT NULL
     );`,
  );
  store = new SqliteSessionStore({ pruneIntervalMs: 0 });
});

afterAll(async () => {
  store?.stopPruneTimer();
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  await __closeSqliteForTests();
});

describe("SqliteSessionStore", () => {
  it("set/get roundtrips session JSON", async () => {
    await asyncSet("sid-1", sess({ userId: "u1" }, new Date(Date.now() + 60_000)));
    const got = (await asyncGet("sid-1")) as never as { userId: string };
    expect(got?.userId).toBe("u1");
  });

  it("set upserts on the same sid", async () => {
    await asyncSet("sid-1", sess({ userId: "u2" }, new Date(Date.now() + 60_000)));
    const got = (await asyncGet("sid-1")) as never as { userId: string };
    expect(got?.userId).toBe("u2");
    expect(await asyncLength()).toBeGreaterThanOrEqual(1);
  });

  it("expired sessions read as null and are lazily deleted", async () => {
    await asyncSet("sid-exp", sess({ x: 1 }, new Date(Date.now() - 1_000)));
    expect(await asyncGet("sid-exp")).toBeNull();
    const row = rawSqliteHandle()
      .prepare("SELECT sid FROM sessions WHERE sid = ?")
      .get("sid-exp");
    expect(row).toBeUndefined();
  });

  it("sessions without a cookie expiry get the 24h fallback TTL", async () => {
    await asyncSet("sid-nocookie", { c: 1 } as never as session.SessionData);
    const row = rawSqliteHandle()
      .prepare("SELECT expires FROM sessions WHERE sid = ?")
      .get("sid-nocookie") as { expires: string };
    const ttlMs = new Date(row.expires).getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(23 * 60 * 60 * 1000);
    expect(ttlMs).toBeLessThanOrEqual(24 * 60 * 60 * 1000);
  });

  it("touch slides the expiry forward", async () => {
    await asyncSet("sid-touch", sess({ t: 1 }, new Date(Date.now() + 10_000)));
    await asyncTouch("sid-touch", sess({ t: 1 }, new Date(Date.now() + 120_000)));
    const row = rawSqliteHandle()
      .prepare("SELECT expires FROM sessions WHERE sid = ?")
      .get("sid-touch") as { expires: string };
    expect(new Date(row.expires).getTime() - Date.now()).toBeGreaterThan(60_000);
  });

  it("destroy removes the row", async () => {
    await asyncSet("sid-gone", sess({ g: 1 }, new Date(Date.now() + 60_000)));
    await asyncDestroy("sid-gone");
    expect(await asyncGet("sid-gone")).toBeNull();
  });

  it("prune sweeps expired rows and reports the count", async () => {
    rawSqliteHandle()
      .prepare("INSERT OR REPLACE INTO sessions (sid, session, expires) VALUES (?,?,?)")
      .run("sid-stale", "{}", new Date(Date.now() - 60_000).toISOString());
    expect(store.prune()).toBeGreaterThanOrEqual(1);
    const row = rawSqliteHandle()
      .prepare("SELECT sid FROM sessions WHERE sid = ?")
      .get("sid-stale");
    expect(row).toBeUndefined();
  });
});
