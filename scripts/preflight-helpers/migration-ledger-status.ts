// Preflight helper: confirm the on-disk migration set matches the
// `__schema_migrations` ledger. Prints a single-line JSON object and
// exits 0 on PASS / 2 on drift / 3 on missing apply / 4 on ledger
// missing entirely.
//
// Designed to be `spawn`ed from `scripts/preflight.ts` so it inherits
// `MSSQL_CONNECTION_STRING` from the parent env without leaking the
// DB pool back into the preflight process.

import { db } from "../../server/db.mssql";
import { computeApplyPlan, loadLedger, loadOnDiskMigrations } from "../mssql-migrate";
import { sql } from "kysely";

interface Report {
  status: "PASS" | "DRIFT" | "MISSING_APPLY" | "LEDGER_MISSING" | "ORPHAN";
  detail: string;
  applied: number;
  onDisk: number;
  drift?: { filename: string }[];
  pendingApplies?: string[];
  orphans?: string[];
}

(async () => {
  let report: Report;
  try {
    // Detect whether the ledger table exists at all.
    const exists = await sql<{ n: number }>`
      SELECT COUNT(*) AS n FROM sys.tables WHERE name = '__schema_migrations'
    `.execute(db);
    if ((exists.rows[0]?.n ?? 0) === 0) {
      report = {
        status: "LEDGER_MISSING",
        detail: "__schema_migrations table does not exist — run `npm run db:push`",
        applied: 0,
        onDisk: loadOnDiskMigrations().length,
      };
      console.log(JSON.stringify(report));
      await db.destroy();
      process.exit(4);
    }
    const onDisk = loadOnDiskMigrations();
    const ledger = await loadLedger(db);
    const plan = computeApplyPlan(onDisk, ledger);
    if (plan.orphans.length > 0) {
      report = {
        status: "ORPHAN",
        detail: `${plan.orphans.length} ledger row(s) have no on-disk file`,
        applied: ledger.length,
        onDisk: onDisk.length,
        orphans: plan.orphans,
      };
      console.log(JSON.stringify(report));
      await db.destroy();
      process.exit(6);
    }
    if (plan.drift.length > 0) {
      report = {
        status: "DRIFT",
        detail: `${plan.drift.length} migration(s) modified after apply`,
        applied: ledger.length,
        onDisk: onDisk.length,
        drift: plan.drift.map((d) => ({ filename: d.filename })),
      };
      console.log(JSON.stringify(report));
      await db.destroy();
      process.exit(2);
    }
    if (plan.toApply.length > 0) {
      report = {
        status: "MISSING_APPLY",
        detail: `${plan.toApply.length} on-disk migration(s) not applied`,
        applied: ledger.length,
        onDisk: onDisk.length,
        pendingApplies: plan.toApply.map((m) => m.filename),
      };
      console.log(JSON.stringify(report));
      await db.destroy();
      process.exit(3);
    }
    report = {
      status: "PASS",
      detail: `${ledger.length}/${onDisk.length} applied, no drift`,
      applied: ledger.length,
      onDisk: onDisk.length,
    };
    console.log(JSON.stringify(report));
    await db.destroy();
    process.exit(0);
  } catch (err) {
    console.error((err as Error).message);
    try { await db.destroy(); } catch {}
    process.exit(1);
  }
})();
