/**
 * Task #469 — MSSQL twin of `fabricMovementStore.integration.test.ts`.
 *
 * Same claim/CAS contracts, exercised on the enterprise engine where the
 * distinct bug class lives: PK-violation error shape under tedious,
 * conditional-UPDATE rowcounts (`numUpdatedRows`), DATETIME2 round-trips
 * of the lease timestamp, NVARCHAR(MAX)+ISJSON state storage, and FK
 * CASCADE — all through a real network connection pool, which is exactly
 * the multi-replica helm topology the per-row claim design exists for.
 *
 * GATED by `RUN_MSSQL_INTEGRATION=1` (CI service container; dev sandbox
 * auto-skips). Requires migration 0056 applied (`npm run db:push`).
 * Touches only TAG-scoped `qvd_source_registry` rows and their movement
 * rows — no `conversion_jobs` — so it does not take the shared
 * `qs_test_serializer` applock.
 */
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "../db.mssql";
import {
  CLAIM_LEASE_MS,
  MovementStateConflictError,
  claimMovementItem,
  completeMovementClaim,
  casPatchMovementState,
  getMovementItem,
  releaseMovementClaim,
  type MovementItemState,
} from "./fabricMovementStore";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";
const TAG = `fabmov${process.pid}${Date.now().toString(36)}`;
const MAPPINGS: string[] = [];

async function seedMapping(): Promise<string> {
  const id = randomUUID();
  await db
    .insertInto("qvd_source_registry")
    .values({
      id,
      filename_pattern: `${TAG}_${id.slice(0, 8)}_*.qvd`,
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

function itemState(overrides: Partial<MovementItemState> = {}): MovementItemState {
  return {
    itemId: `item-${randomUUID().slice(0, 8)}`,
    displayName: `Move ${TAG} — "quoted" ünïcode`,
    workspaceId: "11111111-2222-3333-4444-555555555555",
    createdAt: new Date().toISOString(),
    sourceBinding: "unknown",
    ...overrides,
  } as MovementItemState;
}

async function backdateClaim(mappingId: string): Promise<void> {
  await db
    .updateTable("fabric_movement_items")
    .set({ claimed_at: new Date(Date.now() - CLAIM_LEASE_MS - 60_000) })
    .where("mapping_id", "=", mappingId)
    .execute();
}

async function claimVersionOf(r: Awaited<ReturnType<typeof claimMovementItem>>): Promise<number> {
  if (!r.claimed) throw new Error(`expected a winning claim, got ${JSON.stringify(r)}`);
  return r.claimVersion;
}

afterAll(async () => {
  if (!GATED) return;
  // FK CASCADE removes the movement rows with the registry rows.
  if (MAPPINGS.length > 0) {
    await db.deleteFrom("qvd_source_registry").where("id", "in", MAPPINGS).execute();
  }
  await db.destroy();
});

describe.skipIf(!GATED)("fabric_movement_items on real SQL Server", () => {
  it("parallel claims: the PK admits exactly one; the loser is refused by the database", async () => {
    const m = await seedMapping();
    const [a, b] = await Promise.all([claimMovementItem(m, "it-a"), claimMovementItem(m, "it-b")]);
    const wins = [a, b].filter((r) => r.claimed);
    expect(wins).toHaveLength(1);
    expect(([a, b].find((r) => !r.claimed) as { reason: string }).reason).toBe("in_progress");
  });

  it("claim → complete → later claims report exists; state JSON (unicode/quotes) survives NVARCHAR+ISJSON", async () => {
    const m = await seedMapping();
    const v = await claimVersionOf(await claimMovementItem(m, "it"));
    const st = itemState({ itemId: "item-mssql" });
    await completeMovementClaim(m, v, st, "it");
    const again = await claimMovementItem(m, "it");
    expect(again).toEqual({ claimed: false, reason: "exists", itemId: "item-mssql" });
    const item = await getMovementItem(m);
    expect(item?.state?.displayName).toBe(st.displayName);
    expect(item?.pendingClaim).toBe(false);
  });

  it("release frees the mapping; DATETIME2 lease round-trip keeps a fresh claim unstealable", async () => {
    const m = await seedMapping();
    const v = await claimVersionOf(await claimMovementItem(m, "it"));
    // Fresh lease read back from DATETIME2 must still be "fresh".
    expect((await claimMovementItem(m, "other")).claimed).toBe(false);
    await releaseMovementClaim(m, v);
    expect(await getMovementItem(m)).toBeNull();
    expect((await claimMovementItem(m, "it")).claimed).toBe(true);
  });

  it("stale takeover: exactly one inheritor; the stalled original's complete fails loudly", async () => {
    const m = await seedMapping();
    const original = await claimMovementItem(m, "it-stalled");
    const vOriginal = await claimVersionOf(original);
    await backdateClaim(m);
    const [a, b] = await Promise.all([claimMovementItem(m, "it-a"), claimMovementItem(m, "it-b")]);
    const winners = [a, b].filter((r) => r.claimed);
    expect(winners).toHaveLength(1);
    await expect(
      completeMovementClaim(m, vOriginal, itemState({ itemId: "item-stalled" }), "it-stalled"),
    ).rejects.toBeInstanceOf(MovementStateConflictError);
    const vTakeover = await claimVersionOf(winners[0]);
    await completeMovementClaim(m, vTakeover, itemState({ itemId: "item-takeover" }), "winner");
    expect((await getMovementItem(m))?.state?.itemId).toBe("item-takeover");
  });

  it("concurrent CAS patches merge (no lost update) and a transition is observable exactly once", async () => {
    const m = await seedMapping();
    const v = await claimVersionOf(await claimMovementItem(m, "it"));
    await completeMovementClaim(
      m,
      v,
      itemState({
        lastRun: { jobInstanceId: "ji-1", status: "InProgress", startedAt: "2026-08-22T01:00:00Z" },
      }),
      "it",
    );
    const [pa, pb] = await Promise.all([
      casPatchMovementState(m, () => ({ bindingCheckedAt: "2026-08-22T10:00:00.000Z" }), "it-a"),
      casPatchMovementState(m, () => ({ displayName: "renamed by b" }), "it-b"),
    ]);
    expect(pa.ok && pb.ok).toBe(true);
    const merged = (await getMovementItem(m))?.state;
    expect(merged?.bindingCheckedAt).toBe("2026-08-22T10:00:00.000Z");
    expect(merged?.displayName).toBe("renamed by b");

    const poll = () =>
      casPatchMovementState(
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
  });

  it("deleting the registry mapping cascades the movement row away", async () => {
    const m = await seedMapping();
    const v = await claimVersionOf(await claimMovementItem(m, "it"));
    await completeMovementClaim(m, v, itemState(), "it");
    await db.deleteFrom("qvd_source_registry").where("id", "=", m).execute();
    expect(await getMovementItem(m)).toBeNull();
  });
});
