// SQL Server migration rollback runner.
//
// Walks the `__schema_migrations` ledger in REVERSE order from the
// current head down to (but not including) `--to=NNNN`, executing each
// `NNNN_*.down.sql` script and removing the matching ledger row in the
// same transaction. Refuses if any required `.down.sql` is missing
// (forward-only migrations are tagged in `MIGRATIONS_POLICY.md`).
//
// Usage:
//   MSSQL_CONNECTION_STRING="..." npx tsx scripts/mssql-rollback.ts --to=0015
//   MSSQL_CONNECTION_STRING="..." npx tsx scripts/mssql-rollback.ts --to=0015 --dry-run
//
// `--to=` is the prefix of the migration you want to KEEP as the new
// head — every migration with a lex-greater filename is rolled back.
// `--to=0000` rolls everything back. `--to=` omitted is an error.
//
// Exit codes:
//   0  success
//   1  rollback failure
//   4  required `.down.sql` missing
//   5  invalid argument

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sql, type Kysely } from "kysely";
import { db as defaultDb } from "../server/db.mssql";
import {
  LEDGER_BOOTSTRAP_FILENAME,
  LEDGER_TABLE,
  MIGRATIONS_DIR,
  loadLedger,
  readForwardOnlyFromPolicy,
  splitBatches,
  type LedgerRow,
} from "./mssql-migrate";

export interface RollbackPlan {
  toRollback: { filename: string; downFilename: string }[];
  missingDown: string[];
  /** Set when `--to=` would have crossed a forward-only migration.
   *  Rollback stops at this filename (it is KEPT) and the operator
   *  is told that further teardown requires a documented manual
   *  procedure (see MIGRATIONS_POLICY.md). Null when no forward-only
   *  floor was hit. */
  forwardOnlyFloor: string | null;
}

/** Pure planner: given the current ledger and a `--to=` prefix, returns
 *  the list of (filename, downFilename) pairs to execute plus any
 *  missing `.down.sql` files in reverse-lex order.
 *
 *  The ledger-bootstrap migration (0018) is treated as an IMPLICIT
 *  forward-only floor at rollback time: rolling it back would DROP
 *  the `__schema_migrations` table, leaving the environment with
 *  applied schema and no ledger — a state that breaks every future
 *  drift check, every preflight, and every subsequent rollback's
 *  `DELETE FROM __schema_migrations`. The bootstrap can be applied
 *  freely (it's how the ledger comes into existence in the first
 *  place) but its tear-down requires the manual procedure documented
 *  in MIGRATIONS_POLICY.md. Operator-supplied `forwardOnlySet` adds
 *  to this implicit set. Tested in isolation. */
export function computeRollbackPlan(
  ledger: LedgerRow[],
  toPrefix: string,
  fileExists: (path: string) => boolean = existsSync,
  dir: string = MIGRATIONS_DIR,
  forwardOnlySet: Set<string> = new Set(),
  options: { includeBootstrap?: boolean } = {},
): RollbackPlan {
  // Two distinct concepts:
  //
  // 1. POLICY-TAGGED forward-only (from MIGRATIONS_POLICY.md). These
  //    are HARD FLOORS — encountering one stops the reverse walk
  //    completely. Operator must follow the manual remediation
  //    procedure documented in the policy. The runner refuses to
  //    proceed past such an entry.
  //
  // 2. LEDGER BOOTSTRAP (0018_schema_migrations.sql). This is the
  //    table the runner is iterating from. Default behavior SKIPS
  //    it in the walk (its row is not deleted, its down-script is
  //    not run) so the ledger table stays alive — but the walk
  //    CONTINUES below it, allowing `--to=NNNN` for any N to
  //    reach migrations BELOW 0018. Only `--include-bootstrap`
  //    actually rolls 0018 back (drops the ledger table). This
  //    distinction is critical: a hard floor at 0018 would block
  //    legitimate `--to=0015` reversions even when every required
  //    down-script exists.
  const sorted = [...ledger]
    .map((r) => r.filename)
    .sort()
    .reverse();
  const toRollback: RollbackPlan["toRollback"] = [];
  const missingDown: string[] = [];
  let forwardOnlyFloor: string | null = null;
  for (const filename of sorted) {
    const prefix = filename.split("_")[0];
    if (prefix <= toPrefix) break; // KEEP this and everything older.
    if (forwardOnlySet.has(filename)) {
      // POLICY-TAGGED forward-only — hard floor.
      forwardOnlyFloor = filename;
      break;
    }
    if (filename === LEDGER_BOOTSTRAP_FILENAME && !options.includeBootstrap) {
      // Skip the ledger bootstrap in the default walk; continue
      // below it. Reaching it here is informational — record it
      // as the floor so callers can surface "ledger preserved" to
      // the operator, but DON'T break the loop.
      forwardOnlyFloor = filename;
      continue;
    }
    const downFilename = filename.replace(/\.sql$/, ".down.sql");
    if (!fileExists(join(dir, downFilename))) {
      missingDown.push(downFilename);
    }
    toRollback.push({ filename, downFilename });
  }
  return { toRollback, missingDown, forwardOnlyFloor };
}

interface RollbackOptions {
  to: string;
  dryRun?: boolean;
  /** When true, the implicit 0018 ledger-bootstrap floor is bypassed —
   *  the rollback CAN tear down the ledger itself, ending with an
   *  empty user schema. Operator opt-in only (CLI: `--include-bootstrap`).
   *  Used by the dry-run harness to satisfy the "apply+rollback then
   *  assert empty" contract. Production operators tearing down a real
   *  install must use `--include-bootstrap` explicitly with documented
   *  approval — the default refuses to drop the ledger. */
  includeBootstrap?: boolean;
  log?: (line: string) => void;
}

export async function runRollback<DB>(
  db: Kysely<DB>,
  opts: RollbackOptions,
): Promise<{ rolledBack: string[]; forwardOnlyFloor: string | null }> {
  const log = opts.log ?? ((line: string) => console.log(line));
  const ledger = await loadLedger(db);
  const policyPath = join(process.cwd(), "MIGRATIONS_POLICY.md");
  const policyBody = existsSync(policyPath) ? readFileSync(policyPath, "utf8") : "";
  const forwardOnly = readForwardOnlyFromPolicy(policyBody);
  const plan = computeRollbackPlan(
    ledger,
    opts.to,
    undefined,
    undefined,
    forwardOnly,
    { includeBootstrap: opts.includeBootstrap ?? false },
  );

  if (plan.forwardOnlyFloor) {
    log(`Forward-only floor: ${plan.forwardOnlyFloor} — rollback will stop above this baseline.`);
    log(`Further teardown requires the manual procedure in MIGRATIONS_POLICY.md.`);
  }

  if (plan.toRollback.length === 0) {
    log(`Nothing to roll back. Current head is already at-or-below ${opts.to}.`);
    return { rolledBack: [], forwardOnlyFloor: plan.forwardOnlyFloor };
  }

  log(`Rollback plan (${plan.toRollback.length} migration${plan.toRollback.length === 1 ? "" : "s"}):`);
  for (const r of plan.toRollback) log(`  ${r.filename} → ${r.downFilename}`);

  if (plan.missingDown.length > 0) {
    log("MISSING ROLLBACK SCRIPT(S) — refusing to proceed:");
    for (const m of plan.missingDown) log(`  ${m}`);
    log("Forward-only migrations are tagged in MIGRATIONS_POLICY.md and");
    log("require named approver sign-off plus a manual remediation plan.");
    process.exit(4);
  }

  if (opts.dryRun) {
    log("(dry run — no changes made)");
    return { rolledBack: [], forwardOnlyFloor: plan.forwardOnlyFloor };
  }

  const rolledBack: string[] = [];
  // Once the ledger bootstrap itself has been rolled back in THIS run
  // (`--include-bootstrap` teardown), the `__schema_migrations` table
  // no longer exists — every remaining row (including those for the
  // still-to-be-rolled-back older migrations) was dropped WITH the
  // table. From that point on the per-migration ledger DELETE must be
  // skipped: there is no row left to delete, and issuing the DELETE
  // fails the whole rollback with "Invalid object name
  // '__schema_migrations'" (exactly how the first full teardown
  // against real SQL Server 2022 died at 0017, 2026-08-21, Task #398).
  // The skip is scoped to this flag ONLY — any other situation where
  // the ledger is unexpectedly missing still fails loudly.
  let ledgerDropped = false;
  for (const { filename, downFilename } of plan.toRollback) {
    log(`Rolling back ${filename}...`);
    const body = readFileSync(join(MIGRATIONS_DIR, downFilename), "utf8");
    const batches = splitBatches(body);
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      const isLast = i === batches.length - 1;
      try {
        if (isLast && ledgerDropped) {
          // Ledger already torn down earlier in this run — no row to
          // delete, so the final batch runs like any other batch.
          await sql.raw(batch).execute(db);
        } else if (isLast) {
          // Wrap the ledger DELETE + final down-batch in ONE driver-level
          // transaction (tedious BEGIN/COMMIT via kysely `db.transaction()`).
          // We must NOT issue `BEGIN TRAN` / `COMMIT TRAN` as standalone
          // kysely `sql` executes: the MSSQL dialect runs each through
          // `sp_executesql`, so the transaction opens inside that RPC scope
          // and SQL Server raises error 266 ("Transaction count after
          // EXECUTE indicates a mismatching number of BEGIN and COMMIT
          // statements") when the RPC returns. Same fix as the forward
          // runner's final-batch + ledger write (scripts/mssql-migrate.ts);
          // the old hand-rolled pattern failed EVERY rollback against real
          // SQL Server 2022 (verified 2026-08-21, Task #395).
          await db.transaction().execute(async (trx) => {
            // Delete the ledger row FIRST so that down-scripts which
            // themselves drop `__schema_migrations` (notably the 0018
            // ledger-bootstrap rollback) don't leave a dangling DELETE
            // against a non-existent table. For every other migration
            // the ordering is irrelevant — the DELETE targets a row
            // that has nothing to do with whatever the down-script
            // touches — but a single uniform order keeps the runner
            // simple and self-consistent.
            await sql`
              DELETE FROM [${sql.raw(LEDGER_TABLE)}]
              WHERE [filename] = ${filename}
            `.execute(trx);
            await sql.raw(batch).execute(trx);
          });
        } else {
          await sql.raw(batch).execute(db);
        }
      } catch (err) {
        log(`  Batch ${i + 1}/${batches.length} of ${downFilename} failed: ${(err as Error).message}`);
        throw err;
      }
    }
    log(`  ${filename} rolled back`);
    rolledBack.push(filename);
    if (filename === LEDGER_BOOTSTRAP_FILENAME) ledgerDropped = true;
  }
  return { rolledBack, forwardOnlyFloor: plan.forwardOnlyFloor };
}

function parseArg(name: string): string | undefined {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a?.split("=")[1];
}

async function main(): Promise<void> {
  const to = parseArg("to");
  const dryRun = process.argv.includes("--dry-run");
  const includeBootstrap = process.argv.includes("--include-bootstrap");
  if (!to) {
    console.error("Usage: mssql-rollback.ts --to=NNNN [--dry-run] [--include-bootstrap]");
    process.exit(5);
  }
  if (includeBootstrap && !process.env.MIGRATION_BOOTSTRAP_TEARDOWN_APPROVER) {
    console.error(
      "--include-bootstrap requires MIGRATION_BOOTSTRAP_TEARDOWN_APPROVER " +
        "(named approver for the destructive ledger teardown).",
    );
    process.exit(7);
  }
  await runRollback(defaultDb, { to, dryRun, includeBootstrap });
  await defaultDb.destroy();
}

const isMain = process.argv[1] && process.argv[1].endsWith("mssql-rollback.ts");
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
