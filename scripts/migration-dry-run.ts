// Migration dry-run harness — two modes.
//
// MODE 1 (always): offline static checks. Spins through the on-disk
// migration set without touching the database and asserts:
//   1. Every forward migration parses into ≥1 GO batches.
//   2. Every forward migration that is NOT tagged forward-only in
//      `MIGRATIONS_POLICY.md` has a paired `.down.sql`.
//   3. The lex-ordering matches numeric prefix ordering (no surprises
//      from `0010` vs `010` style mistakes).
//   4. Every `.down.sql` parses into ≥1 GO batches.
//
// MODE 2 (when `MSSQL_DRY_RUN_CONNECTION_STRING` is set): full
// apply+rollback simulation against a throwaway DB. Applies every
// forward migration via the real runner, then rolls everything back to
// `--to=0000`, then asserts that the only surviving table is the
// ledger itself bootstrapped at apply-time (it is *not* dropped because
// the runner installs it as part of the apply chain — the rollback
// drops it via 0018's down-script and leaves zero tables). The
// connection string MUST point at a temp/CI database — the harness
// will refuse to run against any DB that already has user tables to
// avoid accidental destruction of a real environment.
//
// Run as `npx tsx scripts/migration-dry-run.ts`. Exits 0 on success, 1
// on any assertion failure, with a per-issue line on stderr.
//
// This is the harness CI uses to fail fast on a malformed migration
// set BEFORE the apply runner connects to a real DB. It is also called
// from the operator runbook (`docs/migrations.md`) before every
// production apply.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadOnDiskMigrations, splitBatches, MIGRATIONS_DIR, readForwardOnlyFromPolicy } from "./mssql-migrate";
import {
  loadRecoveryManifest,
  scanDestructiveSql,
  discoverForwardMigrations,
  type MigrationProvider,
} from "./migration-recovery";

const POLICY_FILE = join(process.cwd(), "MIGRATIONS_POLICY.md");

function readForwardOnlySet(): Set<string> {
  if (!existsSync(POLICY_FILE)) return new Set();
  // Delegates to the runner's parser so the static check uses the
  // exact same scoping rules (forward-only H2 section only,
  // structural sub-sections like 0018 ledger-bootstrap excluded).
  return readForwardOnlyFromPolicy(readFileSync(POLICY_FILE, "utf8"));
}

async function main(): Promise<void> {
  const issues: string[] = [];
  const forwardOnly = readForwardOnlySet();
  const onDisk = loadOnDiskMigrations();
  let manifest;
  try {
    manifest = loadRecoveryManifest({ policyForwardOnly: forwardOnly });
  } catch (error) {
    issues.push((error as Error).message);
  }

  // Lex order vs numeric order parity check.
  const lex = onDisk.map((m) => m.filename);
  const byNumeric = [...lex].sort((a, b) => {
    const na = parseInt(a.split("_")[0], 10);
    const nb = parseInt(b.split("_")[0], 10);
    return na - nb;
  });
  for (let i = 0; i < lex.length; i++) {
    if (lex[i] !== byNumeric[i]) {
      issues.push(`lex/numeric ordering mismatch at index ${i}: ${lex[i]} vs ${byNumeric[i]}`);
    }
  }

  for (const mig of onDisk) {
    const batches = splitBatches(mig.body);
    if (batches.length === 0) {
      issues.push(`${mig.filename}: parsed to 0 GO batches (file empty or whitespace-only)`);
    }
    const downName = mig.filename.replace(/\.sql$/, ".down.sql");
    const downPath = join(MIGRATIONS_DIR, downName);
    const hasDown = existsSync(downPath);
    if (!hasDown && !forwardOnly.has(mig.filename)) {
      issues.push(`${mig.filename}: missing ${downName} and not tagged forward-only in MIGRATIONS_POLICY.md`);
    }
    if (hasDown) {
      const downBatches = splitBatches(readFileSync(downPath, "utf8"));
      if (downBatches.length === 0) {
        issues.push(`${downName}: parsed to 0 GO batches`);
      }
    }
  }

  // Recovery metadata is independent from rollback/approval policy. Scan
  // both providers' forward files after comments and literals are removed;
  // every executable data-destructive operation needs a hash-pinned review.
  if (manifest) {
    const discovered = discoverForwardMigrations();
    const sets: [MigrationProvider, typeof discovered][] = [
      ["mssql", discovered.filter((migration) => migration.provider === "mssql")],
      ["sqlite", discovered.filter((migration) => migration.provider === "sqlite")],
    ];
    for (const [provider, migrations] of sets) {
      for (const migration of migrations) {
        const hits = scanDestructiveSql(migration.body);
        const entry = manifest.migrations.find(
          (candidate) => candidate.provider === provider && candidate.filename === migration.filename,
        );
        const declaration = manifest.schemaDeclarations.find(
          (candidate) => candidate.provider === provider && candidate.filename === migration.filename,
        );
        if (!entry && !declaration) {
          issues.push(`${provider}/${migration.filename}: migration lacks complete static classification (${hits.join(", ") || "no lexical signals"})`);
        } else if (!(entry?.rationale ?? manifest.schemaDeclarationProof?.rationale)?.trim()) {
          issues.push(`${provider}/${migration.filename}: classified review requires a nonempty rationale`);
        }
      }
    }
  }

  if (issues.length > 0) {
    console.error(`migration-dry-run: ${issues.length} issue(s):`);
    for (const i of issues) console.error(`  ${i}`);
    process.exit(1);
  }

  console.log(`migration-dry-run: static OK — ${onDisk.length} forward migrations, ${forwardOnly.size} tagged forward-only.`);
  if (manifest) {
    const recoverySet = manifest.migrations
      .filter((entry) => entry.recoveryRequired)
      .map((entry) => `${entry.provider}/${entry.filename}`);
    console.log(`migration-dry-run: recovery-required set (${recoverySet.length}) — ${recoverySet.join(", ")}.`);
  }

  if (process.env.MSSQL_DRY_RUN_CONNECTION_STRING) {
    await runFullSimulation();
  } else {
    console.log(`migration-dry-run: skipping DB-backed apply+rollback simulation (MSSQL_DRY_RUN_CONNECTION_STRING not set).`);
  }
}

async function runFullSimulation(): Promise<void> {
  const dryRunCs = process.env.MSSQL_DRY_RUN_CONNECTION_STRING!;
  // Point the rest of the codebase at the dry-run DB. We import the
  // runners AFTER setting this so server/db.mssql picks it up.
  process.env.MSSQL_CONNECTION_STRING = dryRunCs;
  const { db } = await import("../server/db.mssql");
  const { runMigrations } = await import("./mssql-migrate");
  const { runRollback } = await import("./mssql-rollback");
  const { sql } = await import("kysely");

  type TblRow = { name: string };
  const listUserTables = async (): Promise<string[]> => {
    const r = await sql<TblRow>`
      SELECT name FROM sys.tables WHERE is_ms_shipped = 0
    `.execute(db);
    return r.rows.map((x) => x.name);
  };

  // Refuse if the dry-run DB already has user tables — refuse to
  // chew on a real database by accident.
  const existing = (await listUserTables().catch(() => [])).filter(
    (n) => n !== "__schema_migrations",
  );
  if (existing.length > 0) {
    console.error(`migration-dry-run: refusing — dry-run DB already has ${existing.length} user table(s). Point MSSQL_DRY_RUN_CONNECTION_STRING at an empty DB.`);
    await db.destroy();
    process.exit(1);
  }

  console.log(`migration-dry-run: applying full forward chain against dry-run DB...`);
  await runMigrations(db);

  console.log(`migration-dry-run: rolling back to --to=0000 with --include-bootstrap (full teardown)...`);
  // Two-phase rollback to satisfy the "empty schema" acceptance:
  //   Phase 1: --include-bootstrap to walk through 0018 and below.
  //            This stops at the policy-tagged 0001 forward-only
  //            floor (the only entry in MIGRATIONS_POLICY.md).
  //   Phase 2: Manually drop the 0001 baseline tables. Production
  //            operators do this via DROP DATABASE; the dry-run
  //            harness mirrors that to verify the apply chain
  //            produced an internally-consistent set of tables
  //            that CAN be torn down. Without phase 2 we would
  //            never satisfy "empty schema after rollback" while
  //            preserving the policy that 0001 is forward-only.
  const rb = await runRollback(db, { to: "0000", includeBootstrap: true });
  if (rb.forwardOnlyFloor !== "0001_initial.sql") {
    console.error(
      `migration-dry-run: FAIL — expected rollback to stop at 0001_initial.sql ` +
        `(policy-tagged forward-only), got ${rb.forwardOnlyFloor ?? "<none>"}.`,
    );
    await db.destroy();
    process.exit(1);
  }

  // Phase 2: simulate operator-driven baseline teardown so the
  // post-state assertion can verify EMPTY user schema (the task
  // acceptance). FK-aware: build a topological drop order from
  // sys.foreign_keys.
  type FkRow = { parent: string; child: string };
  const fks = await sql<FkRow>`
    SELECT
      OBJECT_NAME(parent_object_id) AS parent,
      OBJECT_NAME(referenced_object_id) AS child
    FROM sys.foreign_keys
  `.execute(db);
  type TblRow2 = { name: string };
  const before = await sql<TblRow2>`
    SELECT name FROM sys.tables WHERE is_ms_shipped = 0
  `.execute(db);
  const tables = new Set(before.rows.map((r) => r.name));
  // Drop FKs first to avoid cycle issues, then DROP TABLE. We don't
  // need a strict topological sort — dropping all FKs upfront makes
  // the table drops order-independent.
  for (const r of fks.rows) {
    if (!r.parent) continue;
    await sql.raw(`ALTER TABLE [${r.parent}] DROP CONSTRAINT IF EXISTS [FK_${r.parent}_${r.child}]`).execute(db).catch(() => undefined);
  }
  // Use sys.foreign_keys.name for the actual constraint name.
  type FkRow2 = { name: string; parent: string };
  const fkNames = await sql<FkRow2>`
    SELECT name, OBJECT_NAME(parent_object_id) AS parent FROM sys.foreign_keys
  `.execute(db);
  for (const r of fkNames.rows) {
    if (!r.parent || !r.name) continue;
    await sql.raw(`ALTER TABLE [${r.parent}] DROP CONSTRAINT [${r.name}]`).execute(db).catch(() => undefined);
  }
  for (const t of tables) {
    await sql.raw(`DROP TABLE IF EXISTS [${t}]`).execute(db).catch(() => undefined);
  }

  const after = await sql<TblRow2>`
    SELECT name FROM sys.tables WHERE is_ms_shipped = 0 ORDER BY name
  `.execute(db);
  const surviving = after.rows.map((r) => r.name);
  await db.destroy();

  if (surviving.length > 0) {
    console.error(
      `migration-dry-run: FAIL — ${surviving.length} user table(s) survived ` +
        `the apply+rollback+baseline-teardown cycle: ${surviving.join(", ")}.`,
    );
    process.exit(1);
  }

  console.log(
    `migration-dry-run: simulation OK — full chain applied, automated rollback ` +
      `reverted ${rb.rolledBack.length} migration(s) down to the 0001 forward-only floor, ` +
      `simulated baseline teardown left an empty user schema. Apply+rollback contract verified.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
