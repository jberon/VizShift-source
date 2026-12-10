#!/usr/bin/env tsx
/**
 * Real-SQL-Server smoke test — keeps the enterprise MSSQL mode from
 * silently drifting now that daily development runs on the SQLite default.
 *
 * The unit suite pins DB_PROVIDER=mssql but runs against mocks, so the
 * SQL Server-only branches (MERGE upserts, sp_getapplock, DATEDIFF stats,
 * the UPDLOCK/READPAST job-claim CTE) are never executed by everyday
 * development. This script connects to a REAL SQL Server over TCP,
 * applies the canonical migration set, and exercises exactly those
 * branches through the production storage layer:
 *
 *   1. Migrations       — scripts/mssql-migrate.ts runner (idempotent).
 *   2. Dashboard stats  — getDashboardStats(): DATEDIFF + CONVERT paths.
 *   3. Watch-folder     — claimWatchFolderIngestSlot(): MERGE WITH
 *      claim              (HOLDLOCK) first-writer-wins; duplicate claim
 *                          must return inserted:false with the same row.
 *   4. Bootstrap        — bootstrapFirstAdmin(): sp_getapplock inside a
 *      applock            transaction (null on a populated users table
 *                          is the expected fail-closed answer and still
 *                          exercises the lock).
 *   5. Job claim/reap   — claimNextPendingJob(): UPDLOCK/READPAST/ROWLOCK
 *                          CTE + OUTPUT inserted.*; reapStalledJobs():
 *                          DATEADD lease-expiry requeue; then
 *                          deleteConversionJobs(): the FK manual-cleanup
 *                          transaction.
 *
 * IMPORTANT: run this against a DEDICATED smoke/test database (e.g.
 * `vizshift_smoke` or CI's `vizshift_ci`), never a production DB — the
 * claim/reap check drains the pending-job queue and would steal real work.
 * The `qs_test_serializer` applock is held for the duration so the script
 * serializes with the gated vitest integration suites.
 *
 * Usage (local, against the qs-mssql Docker container):
 *
 *   DB_PROVIDER=mssql \
 *   MSSQL_CONNECTION_STRING='Server=127.0.0.1,1433;Database=vizshift_smoke;User Id=sa;Password=...;Encrypt=true;TrustServerCertificate=true' \
 *   npx tsx scripts/mssql-smoke.ts
 *
 * See docs/mssql-smoke.md for the full operator runbook. Exit code 0 =
 * all checks passed; 1 = at least one check failed (stderr says which).
 */
import "../server/loadEnv";

// Force the enterprise provider BEFORE any server module resolves it —
// resolution is lazy (first query), so setting env here is sufficient.
process.env.DB_PROVIDER = "mssql";

import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { db } from "../server/db.mssql";
import { storage } from "../server/storage";
import { runMigrations } from "./mssql-migrate";

const TAG = `mssql_smoke_${process.pid}_${Date.now()}`;

interface CheckOutcome {
  name: string;
  ok: boolean;
  detail: string;
}

const outcomes: CheckOutcome[] = [];

function record(name: string, ok: boolean, detail: string): void {
  outcomes.push({ name, ok, detail });
  const line = `  ${ok ? "✓" : "✖"} ${name} — ${detail}`;
  if (ok) console.log(line);
  else console.error(line);
}

async function runCheck(name: string, fn: () => Promise<string>): Promise<void> {
  try {
    record(name, true, await fn());
  } catch (err) {
    record(name, false, err instanceof Error ? err.message : String(err));
  }
}

// ───────────────────────────────────────────── individual checks ──

async function checkDashboardStats(): Promise<string> {
  // Seed one completed job with a known 90-second duration so the
  // DATEDIFF(SECOND, ...) branch provably computes over real rows.
  const id = randomUUID();
  await sql.raw(
    `INSERT INTO conversion_jobs
       (id, name, status, source_file_name, source_file_size, source_file_type,
        source_file_path, priority, created_at, completed_at, record_count)
     VALUES ('${id}', '${TAG}_stats', 'completed', '${TAG}.qvf', 100, 'qvf',
             '/tmp/${id}.qvf', 'normal',
             DATEADD(SECOND, -90, SYSUTCDATETIME()), SYSUTCDATETIME(), 42)`,
  ).execute(db);
  try {
    const stats = await storage.getDashboardStats();
    if (stats.totalJobs < 1 || stats.completedJobs < 1) {
      throw new Error(
        `expected at least the seeded completed job in stats, got total=${stats.totalJobs} completed=${stats.completedJobs}`,
      );
    }
    if (!Number.isFinite(stats.avgConversionTime) || stats.avgConversionTime <= 0) {
      throw new Error(
        `avgConversionTime should be > 0 with a 90s completed job present (DATEDIFF branch), got ${stats.avgConversionTime}`,
      );
    }
    if (!Array.isArray(stats.recentActivity)) {
      throw new Error("recentActivity missing (CONVERT(VARCHAR(10), ...) branch)");
    }
    return `DATEDIFF/CONVERT aggregates ok (total=${stats.totalJobs}, avg=${stats.avgConversionTime}s)`;
  } finally {
    await sql.raw(`DELETE FROM conversion_jobs WHERE id = '${id}'`).execute(db);
  }
}

async function checkWatchFolderClaim(): Promise<string> {
  const input = {
    folderPath: `/watch/${TAG}`,
    filePath: `/watch/${TAG}/a.qvf`,
    fileName: "a.qvf",
    sha256: TAG.padEnd(64, "0").slice(0, 64),
    sizeBytes: 123,
  };
  try {
    const first = await storage.claimWatchFolderIngestSlot(input as any);
    if (!first.inserted) {
      throw new Error("first claim returned inserted:false — MERGE INSERT branch broken");
    }
    const second = await storage.claimWatchFolderIngestSlot(input as any);
    if (second.inserted) {
      throw new Error("duplicate claim returned inserted:true — MERGE dedupe broken");
    }
    if (second.ingest.id.toLowerCase() !== first.ingest.id.toLowerCase()) {
      throw new Error("duplicate claim returned a DIFFERENT row than the winner");
    }
    return "MERGE WITH (HOLDLOCK): insert then duplicate → inserted:false, same row";
  } finally {
    await sql
      .raw(
        `DELETE FROM watch_folder_ingests WHERE folder_path = '/watch/${TAG}'`,
      )
      .execute(db);
  }
}

async function checkBootstrapApplock(): Promise<string> {
  // On any populated database this MUST return null (fail-closed) — and
  // getting there requires the sp_getapplock EXEC to succeed, which is
  // the branch we are protecting. On a truly empty users table it
  // creates the admin; delete it again so the smoke stays side-effect
  // free.
  const created = await storage.bootstrapFirstAdmin({
    username: `${TAG}_admin`,
    password: "not-a-real-hash",
    role: "admin",
  } as any);
  if (created === null) {
    return "sp_getapplock acquired; populated users table → null (fail-closed)";
  }
  await sql.raw(`DELETE FROM users WHERE id = '${created.id}'`).execute(db);
  return "sp_getapplock acquired; empty users table → admin created (cleaned up)";
}

async function checkJobClaimAndReap(): Promise<string> {
  const id = randomUUID();
  // Critical priority so the claim CTE picks OUR row first even if the
  // database has other pending rows (a dedicated smoke DB should not).
  await sql.raw(
    `INSERT INTO conversion_jobs
       (id, name, status, source_file_name, source_file_size, source_file_type,
        source_file_path, priority, created_at)
     VALUES ('${id}', '${TAG}_claim', 'pending', '${TAG}.qvf', 100, 'qvf',
             '/tmp/${id}.qvf', 'critical', SYSUTCDATETIME())`,
  ).execute(db);
  try {
    const claimed = await storage.claimNextPendingJob(`${TAG}_worker`);
    if (!claimed) {
      throw new Error("claimNextPendingJob returned null with a pending critical job present");
    }
    if (claimed.id.toLowerCase() !== id.toLowerCase()) {
      throw new Error(
        `claimed a different job (${claimed.id}) — is this a shared database? Run the smoke against a dedicated smoke DB.`,
      );
    }
    if (claimed.status !== "claimed" || claimed.workerId !== `${TAG}_worker`) {
      throw new Error(
        `claim CTE returned wrong state: status=${claimed.status} worker=${claimed.workerId}`,
      );
    }

    // Backdate the lease one hour, then reap with a 1-minute lease —
    // exercises the DATEADD(ms, ...) expiry SELECT + requeue UPDATE.
    await sql
      .raw(
        `UPDATE conversion_jobs SET claimed_at = DATEADD(HOUR, -1, SYSUTCDATETIME()) WHERE id = '${id}'`,
      )
      .execute(db);
    const reap = await storage.reapStalledJobs({ staleMs: 60_000 });
    const reapedOurs = reap.reapedJobIds.some(
      (r) => r.toLowerCase() === id.toLowerCase(),
    );
    if (!reapedOurs) {
      throw new Error(
        `reapStalledJobs did not reap the expired lease (reaped: ${reap.reapedJobIds.length})`,
      );
    }
    const after = await storage.getConversionJob(id);
    if (!after || after.status !== "pending" || after.workerId !== null) {
      throw new Error(
        `reaped job not requeued cleanly: status=${after?.status} worker=${after?.workerId}`,
      );
    }

    // Delete through the production bulk path — exercises the FK
    // manual-cleanup transaction (validation_results, rls_mappings,
    // data_lineage, lineage_dispatch_outbox) against real constraints.
    await storage.deleteConversionJobs([id]);
    const gone = await storage.getConversionJob(id);
    if (gone) throw new Error("deleteConversionJobs left the job row behind");
    return "claim CTE → lease-expiry reap → requeue → FK-safe delete, all ok";
  } finally {
    // Belt-and-braces cleanup if any assertion above threw mid-way.
    await sql.raw(`DELETE FROM conversion_jobs WHERE id = '${id}'`).execute(db);
  }
}

// ─────────────────────────────────────────────────────── main ──

async function main(): Promise<void> {
  if (!process.env.MSSQL_CONNECTION_STRING) {
    console.error(
      "[mssql-smoke] MSSQL_CONNECTION_STRING is not set.\n" +
        "Point it at a DEDICATED smoke database, e.g. against the local qs-mssql container:\n" +
        "  Server=127.0.0.1,1433;Database=vizshift_smoke;User Id=sa;Password=...;Encrypt=true;TrustServerCertificate=true\n" +
        "See docs/mssql-smoke.md for the full runbook.",
    );
    process.exit(1);
  }

  console.log(`[mssql-smoke] connecting (tag ${TAG}) ...`);
  try {
    await sql.raw("SELECT 1").execute(db);
  } catch (err) {
    console.error(
      `[mssql-smoke] cannot reach SQL Server: ${err instanceof Error ? err.message : err}\n` +
        "Locally: `docker start qs-mssql` and wait ~30-60s for recovery to complete.",
    );
    process.exit(1);
  }

  // 1. Migrations — the same runner `npm run db:push` uses. Idempotent;
  // refuses on drift/orphans (exit 2/6), which IS a smoke failure.
  console.log("[mssql-smoke] applying migrations ...");
  const migrated = await runMigrations(db, {
    log: (line) => console.log(`  [migrate] ${line}`),
  });
  record(
    "Migrations",
    true,
    migrated.applied.length === 0
      ? "up to date (none pending)"
      : `applied ${migrated.applied.length}: ${migrated.applied.join(", ")}`,
  );

  // Serialize with the gated vitest integration suites (they hold the
  // same applock) so both can safely target the same test database.
  await sql
    .raw(
      "EXEC sp_getapplock @Resource='qs_test_serializer', @LockMode='Exclusive', @LockOwner='Session', @LockTimeout=60000",
    )
    .execute(db);

  try {
    await runCheck("Dashboard stats (DATEDIFF/CONVERT)", checkDashboardStats);
    await runCheck("Watch-folder claim (MERGE HOLDLOCK)", checkWatchFolderClaim);
    await runCheck("Bootstrap applock (sp_getapplock)", checkBootstrapApplock);
    await runCheck("Job claim/reap (UPDLOCK CTE + DATEADD reap)", checkJobClaimAndReap);
  } finally {
    // Best-effort — pooled connection may differ from the acquirer; the
    // lock releases deterministically when the session resets/exits.
    await sql
      .raw("EXEC sp_releaseapplock @Resource='qs_test_serializer', @LockOwner='Session'")
      .execute(db)
      .catch(() => {});
    await db.destroy();
  }

  const failed = outcomes.filter((o) => !o.ok);
  console.log(
    `\n[mssql-smoke] ${outcomes.length - failed.length}/${outcomes.length} checks passed`,
  );
  if (failed.length > 0) {
    console.error(
      `[mssql-smoke] FAIL — ${failed.map((f) => f.name).join(", ")}`,
    );
    process.exit(1);
  }
  console.log("[mssql-smoke] PASS — enterprise SQL Server branches are healthy");
}

main().catch((err) => {
  console.error("[mssql-smoke] unexpected error:", err);
  process.exit(1);
});
