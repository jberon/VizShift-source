/**
 * Task #469 — the movement store's durable concurrency contracts, proven
 * against a REAL database (better-sqlite3 through the provider barrel; no
 * mocks). The MSSQL twin (fabricMovementStore.mssql.integration.test.ts)
 * runs the same scenarios on the enterprise engine.
 *
 * These contracts are what makes the 2+-replica helm deployment safe:
 *   - PK claim: of N concurrent claimants exactly ONE gets the green light
 *     to call Fabric; the rest are refused by the database, not by an
 *     in-process lock.
 *   - Lease takeover: a crashed create's placeholder is inherited by
 *     exactly one new claimant after CLAIM_LEASE_MS, and the stalled
 *     original can no longer complete (version-gated).
 *   - Versioned CAS: concurrent patches merge against fresh state (no lost
 *     update), and a run-status transition is observable via `prev`
 *     exactly once — the audit-dedupe contract the status route builds on.
 *
 * Concurrency here means interleaving at the driver's async boundaries in
 * one process; the guarantees themselves are DB constraints (PK, WHERE
 * version=?) that hold identically across OS processes. The MSSQL twin
 * exercises the same statements through a real network pool.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { __resetDbProviderCacheForTests } from "../db/provider";
import { ensureSqliteReady, __resetSqliteBootForTests } from "../db/sqliteBoot";

let tmp: string;
let store: typeof import("./fabricMovementStore");
let barrel: typeof import("../db");

const MAPPINGS: string[] = [];

async function seedMapping(): Promise<string> {
  const id = randomUUID();
  await barrel.db
    .insertInto("qvd_source_registry")
    .values({
      id,
      filename_pattern: `it_move_${id.slice(0, 8)}_*.qvd`,
      upstream_kind: "sql_server",
      upstream_config: JSON.stringify({
        server: "it-sql.example.org",
        database: "EDW",
        schema: "dbo",
        table: "fact_it",
      }),
    } as never)
    .execute();
  MAPPINGS.push(id);
  return id;
}

function itemState(overrides: Partial<import("./fabricMovementStore").MovementItemState> = {}) {
  return {
    itemId: `item-${randomUUID().slice(0, 8)}`,
    displayName: "IT move",
    workspaceId: "11111111-2222-3333-4444-555555555555",
    createdAt: new Date().toISOString(),
    sourceBinding: "unknown" as const,
    ...overrides,
  };
}

/** Backdate a claim past the lease window — simulates a crashed create. */
async function backdateClaim(mappingId: string): Promise<void> {
  await barrel.db
    .updateTable("fabric_movement_items")
    .set({ claimed_at: new Date(Date.now() - store.CLAIM_LEASE_MS - 60_000) })
    .where("mapping_id", "=", mappingId)
    .execute();
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), "qs-fabmov-it-"));
  process.env.SQLITE_DB_PATH = join(tmp, "it.db");
  process.env.DB_PROVIDER = "sqlite";
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  await ensureSqliteReady(); // applies migrations/sqlite/*.sql incl. 0009
  barrel = await import("../db");
  store = await import("./fabricMovementStore");
}, 60_000);

afterAll(async () => {
  const { __closeSqliteForTests } = await import("../db.sqlite");
  await __closeSqliteForTests();
  Reflect.deleteProperty(process.env, "SQLITE_DB_PATH");
  process.env.DB_PROVIDER = "mssql"; // restore the suite-wide pin
  __resetDbProviderCacheForTests();
  __resetSqliteBootForTests();
  rmSync(tmp, { recursive: true, force: true });
});

describe("fabric_movement_items claim (real sqlite)", () => {
  it("migration 0009 created the table", async () => {
    const { rawSqliteHandle } = await import("../db.sqlite");
    const tables = rawSqliteHandle()
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='fabric_movement_items'")
      .all() as Array<{ name: string }>;
    expect(tables).toHaveLength(1);
  });

  it("parallel claims: exactly one wins, the loser never gets a green light", async () => {
    const m = await seedMapping();
    const [a, b] = await Promise.all([
      store.claimMovementItem(m, "it-a"),
      store.claimMovementItem(m, "it-b"),
    ]);
    const wins = [a, b].filter((r) => r.claimed);
    const losses = [a, b].filter((r) => !r.claimed);
    expect(wins).toHaveLength(1);
    expect(losses).toHaveLength(1);
    expect((losses[0] as { reason: string }).reason).toBe("in_progress");
  });

  it("claim → complete → later claims report exists with the recorded item id", async () => {
    const m = await seedMapping();
    const claim = await store.claimMovementItem(m, "it");
    expect(claim.claimed).toBe(true);
    const st = itemState({ itemId: "item-recorded" });
    await store.completeMovementClaim(m, (claim as { claimVersion: number }).claimVersion, st, "it");
    const again = await store.claimMovementItem(m, "it");
    expect(again).toEqual({ claimed: false, reason: "exists", itemId: "item-recorded" });
    const item = await store.getMovementItem(m);
    expect(item?.state?.itemId).toBe("item-recorded");
    expect(item?.pendingClaim).toBe(false);
  });

  it("release frees the mapping for a fresh claim (failed Fabric create path)", async () => {
    const m = await seedMapping();
    const claim = await store.claimMovementItem(m, "it");
    expect(claim.claimed).toBe(true);
    await store.releaseMovementClaim(m, (claim as { claimVersion: number }).claimVersion);
    expect(await store.getMovementItem(m)).toBeNull();
    const again = await store.claimMovementItem(m, "it");
    expect(again.claimed).toBe(true);
  });

  it("a fresh claim is NOT taken over; a stale one is inherited by exactly one", async () => {
    const m = await seedMapping();
    await store.claimMovementItem(m, "it-crashed");
    // Fresh: refused.
    expect((await store.claimMovementItem(m, "it")).claimed).toBe(false);
    // Stale: exactly one of two concurrent takeover attempts wins the
    // version-gated conditional UPDATE.
    await backdateClaim(m);
    const [a, b] = await Promise.all([
      store.claimMovementItem(m, "it-a"),
      store.claimMovementItem(m, "it-b"),
    ]);
    expect([a, b].filter((r) => r.claimed)).toHaveLength(1);
  });

  it("after a takeover, the stalled original cannot complete (version-gated) and the takeover can", async () => {
    const m = await seedMapping();
    const original = await store.claimMovementItem(m, "it-stalled");
    expect(original.claimed).toBe(true);
    await backdateClaim(m);
    const takeover = await store.claimMovementItem(m, "it-takeover");
    expect(takeover.claimed).toBe(true);
    // The stalled create finally finishes its Fabric call and tries to
    // record — it must FAIL LOUDLY, not silently overwrite the takeover's.
    await expect(
      store.completeMovementClaim(
        m,
        (original as { claimVersion: number }).claimVersion,
        itemState({ itemId: "item-stalled" }),
        "it-stalled",
      ),
    ).rejects.toBeInstanceOf(store.MovementStateConflictError);
    await store.completeMovementClaim(
      m,
      (takeover as { claimVersion: number }).claimVersion,
      itemState({ itemId: "item-takeover" }),
      "it-takeover",
    );
    expect((await store.getMovementItem(m))?.state?.itemId).toBe("item-takeover");
  });
});

describe("fabric_movement_items CAS (real sqlite)", () => {
  async function seedCompleted(overrides: Parameters<typeof itemState>[0] = {}) {
    const m = await seedMapping();
    const claim = await store.claimMovementItem(m, "it");
    await store.completeMovementClaim(
      m,
      (claim as { claimVersion: number }).claimVersion,
      itemState(overrides),
      "it",
    );
    return m;
  }

  it("concurrent patches to different fields merge — no lost update", async () => {
    const m = await seedCompleted();
    const [a, b] = await Promise.all([
      store.casPatchMovementState(m, () => ({ bindingCheckedAt: "2026-08-22T10:00:00.000Z" }), "it-a"),
      store.casPatchMovementState(m, () => ({ displayName: "renamed by b" }), "it-b"),
    ]);
    expect(a.ok && b.ok).toBe(true);
    const final = (await store.getMovementItem(m))?.state;
    // The single-blob store lost one of these two writes; the versioned
    // row must keep BOTH regardless of scheduling.
    expect(final?.bindingCheckedAt).toBe("2026-08-22T10:00:00.000Z");
    expect(final?.displayName).toBe("renamed by b");
  });

  it("a run-status transition is observable via prev exactly once across concurrent pollers", async () => {
    const m = await seedCompleted({
      lastRun: { jobInstanceId: "ji-1", status: "InProgress", startedAt: "2026-08-22T01:00:00Z" },
    });
    // Both "pollers" heard Completed from Fabric and stamp it like the
    // status route does (patch always written; transition derived from
    // the state the winning write REPLACED).
    const poll = () =>
      store.casPatchMovementState(
        m,
        (cur) =>
          cur.lastRun
            ? { lastRun: { ...cur.lastRun, status: "Completed" as const, refreshedAt: "r" } }
            : null,
        "it",
      );
    const results = await Promise.all([poll(), poll()]);
    for (const r of results) expect(r.ok).toBe(true);
    const transitions = results.filter(
      (r) => r.ok && r.written && r.prev.lastRun?.status === "InProgress",
    );
    expect(transitions).toHaveLength(1);
    expect((await store.getMovementItem(m))?.state?.lastRun?.status).toBe("Completed");
  });

  it("compute returning null writes nothing and bumps nothing", async () => {
    const m = await seedCompleted();
    const before = await barrel.db
      .selectFrom("fabric_movement_items")
      .select(["version"])
      .where("mapping_id", "=", m)
      .executeTakeFirstOrThrow();
    const r = await store.casPatchMovementState(m, () => null, "it");
    expect(r).toMatchObject({ ok: true, written: false });
    const after = await barrel.db
      .selectFrom("fabric_movement_items")
      .select(["version"])
      .where("mapping_id", "=", m)
      .executeTakeFirstOrThrow();
    expect(after.version).toBe(before.version);
  });

  it("CAS on a missing row or a claim placeholder reports not_found", async () => {
    expect(await store.casPatchMovementState(randomUUID(), () => ({}), "it")).toEqual({
      ok: false,
      reason: "not_found",
    });
    const m = await seedMapping();
    await store.claimMovementItem(m, "it");
    expect(await store.casPatchMovementState(m, () => ({}), "it")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  it("getMovementState lists completed items only, never claim placeholders", async () => {
    const done = await seedCompleted();
    const pending = await seedMapping();
    await store.claimMovementItem(pending, "it");
    const state = await store.getMovementState();
    expect(state[done]).toBeDefined();
    expect(state[pending]).toBeUndefined();
  });

  it("deleting the registry mapping cascades the movement row away", async () => {
    const m = await seedCompleted();
    await barrel.db.deleteFrom("qvd_source_registry").where("id", "=", m).execute();
    expect(await store.getMovementItem(m)).toBeNull();
  });
});
