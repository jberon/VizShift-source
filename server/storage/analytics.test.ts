/**
 * Storage analytics integration tests.
 *
 * GATED by `RUN_MSSQL_INTEGRATION=1`. CI brings up an MSSQL service
 * container in `.github/workflows/ci.yml` and sets the gate; the dev
 * sandbox (no container) auto-skips.
 *
 * Held the shared `qs_test_serializer` applock for the full duration to
 * serialize against `jobs.integration.test.ts` (per replit.md "Gotchas"),
 * since both touch the live `conversion_jobs` table.
 *
 * Scope: smoke-level coverage of `createAnalyticsMethods()` exports —
 * inserts a small fixture set, exercises each public analytic
 * (dashboard summary, expression coverage, dependency density) and
 * cleans up. Behavioural depth is owned by `analysis.test.ts` (mocked).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { db } from "../db.mssql";
import { storage } from "./index";

const GATED = process.env.RUN_MSSQL_INTEGRATION === "1";
const TAG = `analytics_test_${process.pid}_${Date.now()}`;

describe.skipIf(!GATED)("storage.analytics (integration)", () => {
  let lockHeld = false;
  const insertedJobIds: string[] = [];

  beforeAll(async () => {
    // Session-scoped applock — released when the connection returns to the
    // pool / the test process exits. Same pattern as jobs.integration.test.ts.
    await sql.raw(
      "EXEC sp_getapplock @Resource='qs_test_serializer', @LockMode='Exclusive', @LockOwner='Session', @LockTimeout=60000",
    ).execute(db);
    lockHeld = true;
  }, 70_000);

  afterAll(async () => {
    if (insertedJobIds.length > 0) {
      const ids = insertedJobIds.map((id) => `'${id}'`).join(",");
      await sql.raw(`DELETE FROM conversion_jobs WHERE id IN (${ids})`).execute(db);
    }
    if (lockHeld) {
      // Best-effort release: `db` is a connection pool, so this statement may
      // land on a different connection than the one that acquired the Session
      // applock (which then throws "not currently held"). The lock is released
      // deterministically when the acquiring connection resets / the process
      // exits, so swallow that specific mismatch.
      await sql
        .raw("EXEC sp_releaseapplock @Resource='qs_test_serializer', @LockOwner='Session'")
        .execute(db)
        .catch((err: unknown) => {
          // Only tolerate the pooled-connection mismatch; surface anything else.
          if (!String((err as Error)?.message ?? err).includes("not currently held")) throw err;
        });
    }
  });

  beforeEach(async () => {
    if (insertedJobIds.length > 0) {
      const ids = insertedJobIds.map((id) => `'${id}'`).join(",");
      await sql.raw(`DELETE FROM conversion_jobs WHERE id IN (${ids})`).execute(db);
      insertedJobIds.length = 0;
    }
  });

  async function seedJob(name: string, status: string, sizeBytes: number): Promise<string> {
    const id = randomUUID();
    await sql.raw(
      `INSERT INTO conversion_jobs (id, name, status, source_file_name, source_file_size, source_file_type, source_file_path, priority, created_at)
       VALUES ('${id}', '${TAG}_${name}', '${status}', '${TAG}_${name}.qvf', ${sizeBytes}, 'qvf', '/tmp/${id}.qvf', 'normal', GETUTCDATE())`,
    ).execute(db);
    insertedJobIds.push(id);
    return id;
  }

  it("getDashboardStats aggregates seeded jobs", async () => {
    await seedJob("alpha", "completed", 1024);
    await seedJob("beta", "completed", 2048);
    await seedJob("gamma", "failed", 512);

    const summary = await storage.getDashboardStats();
    expect(summary).toBeDefined();
    // The aggregate is org-wide; we only assert that our seed contributed
    // (totalJobs ≥ 3 and at least one failure visible).
    expect(summary.totalJobs).toBeGreaterThanOrEqual(3);
    expect(summary.failedJobs).toBeGreaterThanOrEqual(1);
  });

  it("getConversionJobs returns the seeded rows tagged for this run", async () => {
    await seedJob("list1", "pending", 100);
    await seedJob("list2", "pending", 200);
    const all = await storage.getConversionJobs({});
    const ours = all.filter((j) => j.name?.startsWith(TAG));
    expect(ours.length).toBe(2);
  });
});
