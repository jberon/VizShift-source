/**
 * DATETIME2 parameter-binding regression test.
 *
 * GATED by `RUN_MSSQL_INTEGRATION=1` (same convention as
 * `storage/jobs.integration.test.ts`); auto-skips without a live SQL Server.
 *
 * Pins the dialect-level fix in `server/db.mssql.ts`: Kysely's MSSQL driver
 * binds JS `Date` parameters with the tedious type registered under
 * `TYPES.DateTime`. Stock tedious `DateTime` is the LEGACY type with
 * 1/300-second (~3.33ms) tick rounding, which silently drifted every stored
 * DATETIME2(3) timestamp away from the value the app wrote (root cause of
 * the audit-chain verification failures — see docs/audit-integrity.md).
 * The dialect config now remaps `TYPES.DateTime` → `TYPES.DateTime2`, so a
 * millisecond-precision `Date` must round-trip EXACTLY through insert,
 * read-back, and WHERE-clause comparison.
 *
 * If this test starts failing with 1–3ms drift, the TYPES remap in
 * `server/db.mssql.ts` was lost (e.g. a Kysely upgrade changed how the
 * driver resolves tedious types) — restore it before shipping.
 */
import "./loadEnv"; // .env is loaded by loadEnv.ts, not dotenv — vitest won't otherwise see MSSQL_CONNECTION_STRING locally
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { db } from "./db.mssql";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";

// Milliseconds chosen to be OFF the legacy DATETIME 1/300s tick grid
// (legacy ticks land on .000/.003/.007/.010/...): .001 rounds to .000,
// .005 rounds to .007, .999 rounds up to the next second. If any of these
// survive the round-trip unchanged, we are provably NOT on legacy DateTime.
const PROBE_TIMES = [
  new Date("2026-01-15T12:34:56.001Z"),
  new Date("2026-01-15T12:34:56.005Z"),
  new Date("2026-01-15T12:34:56.999Z"),
];

const insertedIds: string[] = [];

async function insertProbeJob(createdAt: Date): Promise<string> {
  const id = randomUUID();
  // status 'completed' so the inline worker's claim CTE (pending-only)
  // can never race this row.
  await db
    .insertInto("conversion_jobs")
    .values({
      id,
      name: `dt2_probe_${id.slice(0, 8)}`,
      status: "completed",
      priority: "low",
      source_file_name: "dt2_probe.qvd",
      source_file_size: 1,
      source_file_type: "qvd",
      source_file_path: `/tmp/${id}.qvd`,
      created_at: createdAt,
    })
    .execute();
  insertedIds.push(id);
  return id;
}

describe.skipIf(!GATED)("DATETIME2 Date-parameter binding (integration)", () => {
  afterAll(async () => {
    if (insertedIds.length > 0) {
      await db
        .deleteFrom("conversion_jobs")
        .where("id", "in", insertedIds)
        .execute();
    }
  });

  it("round-trips millisecond-precision Dates exactly (no legacy 1/300s tick rounding)", async () => {
    for (const wrote of PROBE_TIMES) {
      const id = await insertProbeJob(wrote);
      const row = await db
        .selectFrom("conversion_jobs")
        .select(["created_at"])
        .where("id", "=", id)
        .executeTakeFirstOrThrow();
      const readBack = new Date(row.created_at as unknown as string | Date);
      expect(
        readBack.getTime(),
        `wrote ${wrote.toISOString()} read ${readBack.toISOString()}`,
      ).toBe(wrote.getTime());
    }
  });

  it("Date parameters in WHERE clauses compare exactly against stored DATETIME2(3)", async () => {
    const wrote = new Date("2026-02-20T08:00:00.123Z");
    const id = await insertProbeJob(wrote);
    // Equality match only holds if the parameter is bound at >= ms
    // precision; legacy DateTime binding would send .123 as .123-ish
    // tick-rounded and (depending on direction) miss the row.
    const hit = await db
      .selectFrom("conversion_jobs")
      .select(["id"])
      .where("id", "=", id)
      .where("created_at", "=", wrote)
      .executeTakeFirst();
    // UNIQUEIDENTIFIER reads back UPPERCASE (known MSSQL round-trip
    // behavior — see docs/audit-integrity.md) — normalize for comparison.
    expect(hit?.id?.toLowerCase()).toBe(id.toLowerCase());
  });
});
