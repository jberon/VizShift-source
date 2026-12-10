// SQL Server migration runner with apply-tracking ledger + drift detection.
//
// Walks `migrations/mssql/` lexicographically, consults the
// `__schema_migrations` ledger to skip already-applied files, refuses
// to start if a previously-applied file's SHA-256 has changed since it
// was applied (drift detection). Recovery migrations execute their reviewed
// safe-setup prefix first, then atomically execute the capture-boundary suffix
// and ledger row in one driver transaction under a pinned session lock.
//
// Usage:
//   MSSQL_CONNECTION_STRING="..." npx tsx scripts/mssql-migrate.ts
//   MSSQL_CONNECTION_STRING="..." npx tsx scripts/mssql-migrate.ts --dry-run
//
// Flags:
//   --dry-run   Print the apply plan and exit; no DB writes.
//
// Exit codes:
//   0  success (or nothing to apply)
//   1  apply failure
//   2  drift detected (ledger SHA != on-disk SHA)
//   3  ledger row missing for a migration on disk older than newest applied
//      (i.e. someone slipped a back-dated migration into the lex-sorted set)
//   6  orphan ledger row (ledger has filename with no on-disk file)
//   7  forward-only migration pending without MIGRATION_FORWARD_ONLY_APPROVER
//   8  forward-only pre-apply audit-chain write failed
//
// Closes assessment gap G2.

import "../server/loadEnv"; // FIRST — honors .env written by install.sh/setup.ps1; never overrides already-set env
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sql, type Kysely } from "kysely";
import { db as defaultDb } from "../server/db.mssql";
import {
  captureMssqlPreState,
  prepareMssqlRecovery,
  revalidateMssqlRecovery,
  type MssqlRecoveryOptions,
} from "./mssql-migration-recovery";
import {
  RecoveryGateError,
  scanDestructiveSql,
  splitMssqlGoBatches,
} from "./migration-recovery";

export class MigrationRunnerError extends Error {
  constructor(readonly exitCode: number, message: string) {
    super(message);
    this.name = "MigrationRunnerError";
  }
}

export function requireDestructiveApprover(
  recoveryRequired: boolean,
  freshInstall: boolean,
  env: Record<string, string | undefined>,
): string {
  if (!recoveryRequired || freshInstall) return "";
  const approver = (env.MIGRATION_DESTRUCTIVE_APPROVER ?? "").trim();
  if (!approver || approver.length > 256 || /[\u0000-\u001f\u007f-\u009f]/.test(approver)) {
    throw new MigrationRunnerError(
      7,
      "Destructive recovery migration requires a valid named approver",
    );
  }
  return approver;
}

export const MIGRATIONS_DIR = join(process.cwd(), "migrations", "mssql");
export const LEDGER_TABLE = "__schema_migrations";
export const LEDGER_BOOTSTRAP_FILENAME = "0018_schema_migrations.sql";
// Pinned SHA-256 of the ledger-bootstrap migration. Verified BEFORE
// the runner executes any DB-mutating SQL so a tampered 0018 cannot
// silently re-create or overwrite the ledger table. Update only when
// intentionally shipping a new bootstrap (and document the rationale
// in MIGRATIONS_POLICY.md).
export const LEDGER_BOOTSTRAP_SHA256 =
  "52b6e6fc8ddc18760ea2f2cb9797ce220f24aca663649d71088518f5894eec47";

/** Audit-log action emitted when a forward-only migration is applied
 *  in production. Lands in the tamper-evident chain so the approval is
 *  cryptographically anchored alongside every other privileged action. */
export const FORWARD_ONLY_AUDIT_ACTION = "migration_forward_only_approved";

export interface OnDiskMigration {
  filename: string;
  sha256: string;
  body: string;
}

export interface LedgerRow {
  filename: string;
  sha256: string;
  applied_at?: Date;
  applied_by?: string;
}

export interface ApplyPlan {
  toApply: OnDiskMigration[];
  drift: { filename: string; ledgerSha: string; diskSha: string }[];
  backdated: { filename: string; newestApplied: string }[];
  /** Filenames recorded in the ledger that have NO matching on-disk
   *  file (file deleted/renamed after apply). This is a schema-set
   *  mismatch — the runner refuses with exit code 6. */
  orphans: string[];
}

/** Splits a SQL Server batch file on `GO` separators (sqlcmd semantics). */
export function splitBatches(s: string): string[] {
  return splitMssqlGoBatches(s);
}

/** SHA-256 hex of the migration file contents. Stable across line endings is
 *  caller responsibility — we hash the literal bytes the runner read. */
export function sha256Hex(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

/** Reads `migrations/mssql/*.sql` (excluding `*.down.sql`), sorted lex. */
export function loadOnDiskMigrations(dir: string = MIGRATIONS_DIR): OnDiskMigration[] {
  const entries = readdirSync(dir)
    .filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql"))
    .sort();
  return entries.map((filename) => {
    const body = readFileSync(join(dir, filename), "utf8");
    return { filename, sha256: sha256Hex(body), body };
  });
}

/** Diffs on-disk migrations against the ledger and returns a typed plan.
 *  Pure — no DB calls, suitable for unit testing. */
export function computeApplyPlan(
  onDisk: OnDiskMigration[],
  ledger: LedgerRow[],
): ApplyPlan {
  const ledgerByName = new Map(ledger.map((r) => [r.filename, r]));
  const drift: ApplyPlan["drift"] = [];
  const toApply: OnDiskMigration[] = [];
  for (const mig of onDisk) {
    const row = ledgerByName.get(mig.filename);
    if (!row) {
      toApply.push(mig);
      continue;
    }
    if (row.sha256 !== mig.sha256) {
      drift.push({ filename: mig.filename, ledgerSha: row.sha256, diskSha: mig.sha256 });
    }
  }
  // Back-dated check: any migration in `toApply` whose lex-name sorts
  // BEFORE the lex-newest applied row indicates a back-dated migration
  // was added after that newer one was already applied. Refusing to
  // proceed forces the operator to rename or remove it rather than
  // silently apply out of order.
  const newestApplied = ledger
    .map((r) => r.filename)
    .filter((n) => onDisk.some((m) => m.filename === n))
    .sort()
    .at(-1);
  const backdated: ApplyPlan["backdated"] = [];
  if (newestApplied) {
    for (const mig of toApply) {
      if (mig.filename < newestApplied) {
        backdated.push({ filename: mig.filename, newestApplied });
      }
    }
  }
  // Bidirectional parity: ledger rows that no longer have an on-disk
  // file are orphans. Could mean a file was renamed without updating
  // the ledger, or deleted after apply. Either way the schema-set is
  // out of sync with version control and we refuse.
  const onDiskNames = new Set(onDisk.map((m) => m.filename));
  const orphans: string[] = [];
  for (const row of ledger) {
    if (!onDiskNames.has(row.filename)) orphans.push(row.filename);
  }
  return { toApply, drift, backdated, orphans };
}

/** Bootstraps the ledger table on a fresh DB so the very first call to
 *  `loadLedger` has somewhere to read from. Idempotent — re-runs are
 *  no-ops thanks to the IF NOT EXISTS guard inside the migration. */
export async function ensureLedgerTable<DB>(db: Kysely<DB>): Promise<void> {
  const path = join(MIGRATIONS_DIR, LEDGER_BOOTSTRAP_FILENAME);
  const body = readFileSync(path, "utf8");
  // Bootstrap drift guard: refuse to execute a tampered ledger
  // migration. Without this check, a modified 0018 would run BEFORE
  // we'd even loaded the ledger (chicken-and-egg) and could re-create
  // the table with a different schema. Pinned SHA closes that gap.
  const actualSha = sha256Hex(body);
  if (actualSha !== LEDGER_BOOTSTRAP_SHA256) {
    throw new Error(
      `LEDGER BOOTSTRAP DRIFT — ${LEDGER_BOOTSTRAP_FILENAME} sha256=${actualSha} ` +
        `does not match pinned ${LEDGER_BOOTSTRAP_SHA256}. Refusing to apply. ` +
        `If this change is intentional, update LEDGER_BOOTSTRAP_SHA256 in ` +
        `scripts/mssql-migrate.ts and document the rationale in MIGRATIONS_POLICY.md.`,
    );
  }
  for (const batch of splitBatches(body)) {
    await sql.raw(batch).execute(db);
  }
}

/** Pure fresh-install predicate — true iff the ledger has NO rows AND the
 *  application schema is absent (no `audit_logs` table, the same canary
 *  `backfillLedgerForLegacyApplies` uses). A fresh install is exempt from the
 *  forward-only approver requirement: that gate exists because forward-only
 *  migrations cannot be rolled back, and on an empty database there is
 *  nothing to lose — requiring a CAB sign-off to stand up an evaluation
 *  instance would be disproportionate. Upgrades (any ledger row or any
 *  application table present) keep the gate unchanged. Documented in
 *  MIGRATIONS_POLICY.md § "Fresh-install exemption". */
export function isFreshInstall(
  ledger: LedgerRow[],
  auditLogsTableExists: boolean,
): boolean {
  return ledger.length === 0 && !auditLogsTableExists;
}

/** Probes for the `audit_logs` table — the canary for "the application
 *  schema exists at all" (created by 0001, never dropped). */
export async function auditLogsTableExists<DB>(db: Kysely<DB>): Promise<boolean> {
  const r = await sql<{ n: number }>`
    SELECT COUNT(*) AS n FROM sys.tables WHERE name = 'audit_logs'
  `.execute(db);
  return (r.rows[0]?.n ?? 0) > 0;
}

/** Reads every row from the ledger. Empty array on a fresh DB (after
 *  bootstrap, before any migration has been applied). */
export async function loadLedger<DB>(db: Kysely<DB>): Promise<LedgerRow[]> {
  const result = await sql<LedgerRow>`
    SELECT [filename], [sha256] FROM [${sql.raw(LEDGER_TABLE)}]
  `.execute(db);
  return result.rows.map((r) => ({ filename: r.filename, sha256: r.sha256 }));
}

/** Backfills ledger rows for migrations that exist on disk AND in the
 *  schema but were applied before the ledger existed. Decision: trust
 *  the on-disk SHA. The alternative (refusing to backfill) would lock
 *  every pre-ledger install out of all future migrations. The drift
 *  guarantee starts from the moment of backfill. */
export async function backfillLedgerForLegacyApplies<DB>(
  db: Kysely<DB>,
  onDisk: OnDiskMigration[],
): Promise<string[]> {
  const ledger = await loadLedger(db);
  const known = new Set(ledger.map((r) => r.filename));
  // Use the presence of `audit_logs` as the canary for 0001 — if it's
  // there, the initial migration was applied at some point.
  const tablesProbe = await sql<{ n: number }>`
    SELECT COUNT(*) AS n FROM sys.tables WHERE name = 'audit_logs'
  `.execute(db);
  const audited = (tablesProbe.rows[0]?.n ?? 0) > 0;
  if (!audited) return [];
  const backfilled: string[] = [];
  // Per-migration canary probes. Each pre-ledger migration leaves a
  // distinctive schema artifact (new table, new column, new audit
  // enum value) — we probe for each artifact and only backfill the
  // ledger row when the artifact is present. This is structurally
  // honest: `computeApplyPlan` will then see the un-backfilled rows
  // as PENDING and apply them on the next forward run, instead of
  // silently skipping them.
  for (const mig of onDisk) {
    if (mig.filename === LEDGER_BOOTSTRAP_FILENAME) continue; // ledger row written by its own apply path
    if (known.has(mig.filename)) continue;
    const applied = await probeLegacyMigrationApplied(db, mig.filename);
    if (applied) {
      await sql`
        INSERT INTO [${sql.raw(LEDGER_TABLE)}] ([filename], [sha256], [applied_by])
        VALUES (${mig.filename}, ${mig.sha256}, 'backfill:pre-ledger')
      `.execute(db);
      backfilled.push(mig.filename);
    }
  }
  return backfilled;
}

/** Returns true iff the given action string is currently accepted by
 *  the `audit_logs_action_chk` CHECK constraint. Reads the constraint
 *  definition and string-matches the literal `'<action>'` token. Used
 *  by the forward-only pre-apply gate to detect when migration 0019
 *  hasn't yet been applied. */
export async function isAuditActionAccepted<DB>(
  db: Kysely<DB>,
  action: string,
): Promise<boolean> {
  try {
    const r = await sql<{ d: string | null }>`
      SELECT [definition] AS d FROM sys.check_constraints
      WHERE name = 'audit_logs_action_chk'
    `.execute(db);
    const def = r.rows[0]?.d ?? "";
    return def.includes(`'${action}'`);
  } catch {
    return false;
  }
}

/** Per-migration canary probe — returns true if the schema artifact
 *  this migration creates is already present, indicating it was
 *  applied in a pre-ledger era. Each entry checks ONE distinctive
 *  artifact extracted from the migration's forward script. Map MUST
 *  be kept in sync when new migrations land. */
export async function probeLegacyMigrationApplied<DB>(
  db: Kysely<DB>,
  filename: string,
): Promise<boolean> {
  const tableExists = async (name: string): Promise<boolean> => {
    const r = await sql<{ n: number }>`
      SELECT COUNT(*) AS n FROM sys.tables WHERE name = ${name}
    `.execute(db);
    return (r.rows[0]?.n ?? 0) > 0;
  };
  const columnExists = async (table: string, col: string): Promise<boolean> => {
    const r = await sql<{ n: number }>`
      SELECT COUNT(*) AS n FROM sys.columns
      WHERE object_id = OBJECT_ID(${table}) AND name = ${col}
    `.execute(db);
    return (r.rows[0]?.n ?? 0) > 0;
  };
  const auditActionAccepted = async (action: string): Promise<boolean> => {
    // SQL Server CHECK constraints accept a value iff a probe INSERT
    // succeeds. We can't actually insert (would corrupt the chain), so
    // we read the constraint definition and string-match. The CHECK is
    // defined as `[action] IN ('a','b',...)` so a literal substring
    // search for `'<action>'` is exact and safe.
    const r = await sql<{ d: string | null }>`
      SELECT [definition] AS d FROM sys.check_constraints
      WHERE name = 'audit_logs_action_chk'
    `.execute(db);
    const def = r.rows[0]?.d ?? "";
    return def.includes(`'${action}'`);
  };
  switch (filename) {
    case "0001_initial.sql": return tableExists("audit_logs");
    case "0002_validation_rules_source.sql": return columnExists("validation_rules", "source");
    case "0003_audit_actions_validation_suite.sql": return auditActionAccepted("validation_suite_generated");
    case "0004_audit_actions_visuals_translated.sql": return auditActionAccepted("visuals_translated");
    case "0005_watcher_qvd_registry.sql": return tableExists("watch_folder_ingests");
    case "0006_qvd_registry_suggestions.sql": return tableExists("qvd_registry_suggestions");
    case "0007_audit_action_qvd_registry_validated.sql": return auditActionAccepted("qvd_registry_validated");
    case "0008_qvd_registry_drift_columns.sql": return auditActionAccepted("qvd_registry_drift_detected");
    case "0009_qvd_registry_probe_history.sql": return tableExists("qvd_registry_probe_history");
    case "0010_ai_dax_suggestions.sql": return tableExists("ai_dax_suggestions");
    case "0011_branding_theme.sql": return columnExists("conversion_jobs", "use_theme");
    case "0012_qvd_registry_rebind_suggestions.sql": return tableExists("qvd_registry_rebind_suggestions");
    case "0013_measure_naming.sql": return auditActionAccepted("measure_naming_updated");
    case "0014_section_access_rls.sql": return auditActionAccepted("section_access_translated");
    case "0015_pbix_postprocess.sql": return tableExists("pbix_postprocess_jobs");
    case "0016_visual_fidelity.sql": return tableExists("visual_baselines");
    case "0017_conversion_requeued.sql": return auditActionAccepted("conversion_requeued");
    case "0019_migration_forward_only_audit.sql": return auditActionAccepted("migration_forward_only_approved");
    default: return false; // Unknown migration — never backfill blindly.
  }
}

export interface RunnerOptions extends MssqlRecoveryOptions {
  dryRun?: boolean;
  log?: (line: string) => void;
  /** Test seams: omitted by production callers. */
  onDisk?: readonly OnDiskMigration[];
  ledger?: readonly LedgerRow[];
  auditLogsExists?: boolean;
  capturePreState?: typeof captureMssqlPreState;
  withRecoveryConnection?: (
    callback: (connection: any) => Promise<boolean>,
  ) => Promise<boolean>;
  recoverySessionLock?: {
    acquire: (connection: any) => Promise<void>;
    recheck: (
      connection: any,
      migration: OnDiskMigration,
      knownComplete: ReadonlySet<string>,
    ) => Promise<"pending" | "complete">;
    release: (connection: any) => Promise<void>;
  };
  auditActionAccepted?: boolean;
  auditWriter?: (entry: Record<string, unknown>) => Promise<void>;
  executeRecoveryBatch?: (
    executor: any,
    batch: string,
    index: number,
  ) => Promise<void>;
  insertRecoveryLedger?: (
    executor: any,
    migration: OnDiskMigration,
    appliedBy: string,
  ) => Promise<void>;
}

/** Reads MIGRATIONS_POLICY.md and returns the set of forward-only
 *  filenames. Scoped to the `## Forward-only migrations` H2 section
 *  only — bullets in adjacent sections (e.g.
 *  `### Implicit rollback floor`, which lists structural notes like
 *  the ledger bootstrap) are NOT treated as apply-time forward-only.
 *  Pure — operates on the file content. */
export function readForwardOnlyFromPolicy(
  policyBody: string,
): Set<string> {
  const out = new Set<string>();
  const lines = policyBody.split("\n");
  let inSection = false;
  for (const line of lines) {
    // H2 boundary detection. The forward-only section is opened by
    // exactly `## Forward-only migrations` and closed by the next
    // H2 (`## ...`) heading. Sub-sections (### ...) inside a
    // DIFFERENT H2 do NOT bleed into us; sub-sections inside our
    // H2 are explicitly excluded by closing on any H3+ that is not
    // ours.
    const h2 = line.match(/^##\s+(.+?)\s*$/);
    if (h2) {
      inSection = h2[1].trim().toLowerCase() === "forward-only migrations";
      continue;
    }
    // Any H3 (or deeper) inside the forward-only H2 starts a sub-
    // section that is structural, not apply-time policy. Close.
    const h3 = line.match(/^###+\s+/);
    if (h3 && inSection) {
      inSection = false;
      continue;
    }
    if (!inSection) continue;
    const m = line.match(/^\s*-\s*`([0-9]{4}_[A-Za-z0-9_]+\.sql)`/);
    if (m) out.add(m[1]);
  }
  return out;
}

export async function runMigrations<DB>(
  db: Kysely<DB>,
  opts: RunnerOptions = {},
): Promise<{ applied: string[]; backfilled: string[] }> {
  const log = opts.log ?? ((line: string) => console.log(line));

  const onDisk = opts.onDisk ? [...opts.onDisk] : loadOnDiskMigrations();
  if (onDisk.length === 0) {
    log("No migrations found under " + MIGRATIONS_DIR);
    return { applied: [], backfilled: [] };
  }

  // Bootstrap the ledger first so the very first run on a brand-new DB
  // has somewhere to record the rest of the apply plan.
  if (!opts.dryRun && !opts.ledger) {
    await ensureLedgerTable(db);
  }

  const backfilled = opts.ledger || opts.dryRun
    ? []
    : await backfillLedgerForLegacyApplies(db, onDisk);
  if (backfilled.length > 0) {
    log(`Backfilled ledger for legacy apply: ${backfilled.join(", ")}`);
  }

  // Dry-run still reads the live ledger (read-only) so the printed plan
  // accurately reflects what would execute against the connected DB.
  // The ledger may be empty (fresh DB) — that path is exercised by the
  // unit tests via `computeApplyPlan` with an empty ledger arg.
  let ledger: LedgerRow[] = opts.ledger ? [...opts.ledger] : [];
  if (!opts.ledger) {
    try {
      ledger = await loadLedger(db);
    } catch (err) {
      if (!opts.dryRun) throw err;
      log(`(dry-run) ledger read failed (${(err as Error).message}); assuming empty ledger.`);
    }
  }
  const plan = computeApplyPlan(onDisk, ledger);

  if (plan.drift.length > 0) {
    log("DRIFT DETECTED — refusing to apply. The following migrations have been");
    log("modified since they were applied. Restore the original content or");
    log("create a new forward migration:");
    for (const d of plan.drift) {
      log(`  ${d.filename}`);
      log(`    ledger sha: ${d.ledgerSha}`);
      log(`    disk   sha: ${d.diskSha}`);
    }
    throw new MigrationRunnerError(2, "Migration drift detected");
  }

  if (plan.orphans.length > 0) {
    log("ORPHAN LEDGER ROWS DETECTED — refusing to apply. The following");
    log("filenames are recorded in __schema_migrations but have no on-disk");
    log("file. Restore the file from version control or remove the ledger");
    log("row with a documented operator action:");
    for (const o of plan.orphans) log(`  ${o}`);
    throw new MigrationRunnerError(6, "Orphan migration ledger rows detected");
  }

  if (plan.backdated.length > 0) {
    log("BACK-DATED MIGRATION DETECTED — refusing to apply. The following");
    log("migrations have lex-names earlier than the newest already-applied");
    log("migration. Rename them so they sort after the newest applied:");
    for (const b of plan.backdated) {
      log(`  ${b.filename}  (newest applied: ${b.newestApplied})`);
    }
    throw new MigrationRunnerError(3, "Back-dated migration detected");
  }

  // Forward-only enforcement: if any pending migration is tagged
  // forward-only in MIGRATIONS_POLICY.md, require an explicit named
  // approver via env var. Approver name lands in the ledger's
  // `applied_by` column for audit. Skipped during dry-run since
  // dry-run never writes.
  const policyPath = join(process.cwd(), "MIGRATIONS_POLICY.md");
  const forwardOnly = readForwardOnlyFromPolicy(
    readFileSync(policyPath, "utf8"),
  );
  const pendingForwardOnly = plan.toApply
    .map((m) => m.filename)
    .filter((f) => forwardOnly.has(f));
  let approver = "";
  // Resolve freshness once, before either recovery or approval gates. This is
  // a true empty-database test, not an inference from the pending filename set.
  const freshInstall = isFreshInstall(
    ledger,
    opts.auditLogsExists ?? await auditLogsTableExists(db),
  );

  const recovery = await prepareMssqlRecovery({
    db,
    pending: plan.toApply,
    freshInstall,
    dryRun: opts.dryRun ?? false,
    policyForwardOnly: forwardOnly,
    options: opts,
    log,
  });
  const destructiveApprover = opts.dryRun ? "" : requireDestructiveApprover(
    recovery.expected.length > 0,
    freshInstall,
    opts.env ?? process.env,
  );

  if (pendingForwardOnly.length > 0 && !opts.dryRun) {
    // Fresh-install exemption: on an empty database (no ledger rows, no
    // application tables) the forward-only approver gate is waived — the
    // gate protects against irreversible changes to EXISTING data, and a
    // fresh install has none. Ledger records applied_by='fresh-install'
    // so provenance stays honest. See MIGRATIONS_POLICY.md
    // § "Fresh-install exemption".
    if (freshInstall) {
      log(
        "Fresh install detected (empty ledger, no application tables) — " +
          "forward-only approver requirement waived for the initial apply. " +
          "Ledger will record applied_by='fresh-install'.",
      );
    } else {
      approver = (opts.env ?? process.env).MIGRATION_FORWARD_ONLY_APPROVER ?? "";
      if (!approver.trim()) {
        log("FORWARD-ONLY MIGRATION REQUIRES NAMED APPROVER — refusing to apply.");
        log("Set MIGRATION_FORWARD_ONLY_APPROVER='<approver-name> <CAB-ticket>'");
        log("and re-run. Pending forward-only migrations:");
        for (const f of pendingForwardOnly) log(`  ${f}`);
        throw new MigrationRunnerError(7, "Forward-only migration requires a named approver");
      }
    }
  }
  if (opts.dryRun) {
    if (recovery.expected.length > 0) {
      log("(dry-run) MIGRATION_DESTRUCTIVE_APPROVER will be required.");
    }
    if (pendingForwardOnly.length > 0) {
      log("(dry-run) MIGRATION_FORWARD_ONLY_APPROVER will be required.");
    }
  }

  if (plan.toApply.length === 0) {
    log("All migrations already applied.");
    return { applied: [], backfilled };
  }

  log(`Apply plan (${plan.toApply.length} migration${plan.toApply.length === 1 ? "" : "s"}):`);
  for (const m of plan.toApply) log(`  ${m.filename}  sha=${m.sha256.slice(0, 8)}`);

  if (opts.dryRun) {
    log("(dry run — no changes made)");
    return { applied: [], backfilled };
  }

  const applied: string[] = [];
  const recoveryAppliedByThisRun = new Set<string>();
  const recoveryKnownComplete = new Set<string>();
  for (const mig of plan.toApply) {
    log(`Applying ${mig.filename}...`);
    // Forward-only PRE-APPLY audit gate: write the
    // `migration_forward_only_approved` row to the tamper-evident
    // chain BEFORE running any DDL. Failure refuses the apply
    // (exit 8). Sign-off thus exists on disk before the schema
    // changes — if the apply itself crashes, the audit row stands
    // as proof of "approver attempted X" and the missing ledger
    // row proves it didn't land. Closes G5 — approval is
    // cryptographically anchored to the chain at sign-off time.
    if (forwardOnly.has(mig.filename)) {
      // Pre-flight: the `migration_forward_only_approved` enum value
      // is added to `audit_logs_action_chk` by migration 0019. If
      // we're applying anything BEFORE 0019 (e.g. an upgrade from a
      // pre-ledger install where the operator tagged something
      // forward-only in the same release that ships 0019), the
      // CHECK constraint will reject the audit insert. Probe the
      // constraint definition first; if the action isn't accepted,
      // skip the chain write and fall back to the ledger's
      // `applied_by` field for sign-off provenance. The approver
      // env var is still required so operator sign-off is captured
      // somewhere — just not in the chain until 0019 lands.
      const auditActionAvailable = opts.auditActionAccepted ?? await isAuditActionAccepted(
        db,
        FORWARD_ONLY_AUDIT_ACTION,
      );
      if (auditActionAvailable) {
        try {
          const entry = {
            jobId: null,
            action: FORWARD_ONLY_AUDIT_ACTION,
            details: {
              filename: mig.filename,
              sha256: mig.sha256,
              approver: freshInstall ? "fresh-install (approver waived: empty database)" : approver,
              phase: "pre-apply",
              ...(recovery.evidenceDigest ? {
                recoveryEvidenceDigest: recovery.evidenceDigest,
                recoveryMigrationsDigest: recovery.migrationsDigest,
              } : {}),
            },
            ipAddress: null,
            userAgent: "scripts/mssql-migrate.ts",
            userId: null,
            username: freshInstall ? "fresh-install" : `forward-only:${approver}`,
          };
          if (opts.auditWriter) {
            await opts.auditWriter(entry);
          } else {
            const { appendAuditLog } = await import("../server/audit/chain");
            await appendAuditLog(entry);
          }
        } catch (auditErr) {
          log(
            `  REFUSED — failed to write pre-apply ${FORWARD_ONLY_AUDIT_ACTION} ` +
              `audit row for ${mig.filename}: ${(auditErr as Error).message}`,
          );
          throw new MigrationRunnerError(8, "Forward-only pre-apply audit write failed");
        }
      } else {
        log(
          `  (info) ${FORWARD_ONLY_AUDIT_ACTION} not yet in audit_logs_action_chk; ` +
            `skipping chain write for ${mig.filename}. Sign-off captured in ledger applied_by only ` +
            `until migration 0019 is applied.`,
        );
      }
    }
    const isRecoveryMigration = recovery.expected.some(
      (item) => item.filename === mig.filename && item.sha256 === mig.sha256,
    );
    if (isRecoveryMigration) {
      const auditActionAvailable = opts.auditActionAccepted ?? await isAuditActionAccepted(
        db,
        FORWARD_ONLY_AUDIT_ACTION,
      );
      if (!auditActionAvailable) {
        throw new MigrationRunnerError(
          8,
          "Destructive recovery pre-apply audit action is unavailable",
        );
      }
      try {
        const entry = {
          jobId: null,
          action: FORWARD_ONLY_AUDIT_ACTION,
          details: {
            op: "destructive_recovery_approved",
            filename: mig.filename,
            sha256: mig.sha256,
            approver: destructiveApprover,
            recoveryEvidenceDigest: recovery.evidenceDigest,
            recoveryMigrationsDigest: recovery.migrationsDigest,
            phase: "pre-apply",
          },
          ipAddress: null,
          userAgent: "scripts/mssql-migrate.ts",
          userId: null,
          username: `destructive-recovery:${destructiveApprover}`,
        };
        if (opts.auditWriter) {
          await opts.auditWriter(entry);
        } else {
          const { appendAuditLog } = await import("../server/audit/chain");
          await appendAuditLog(entry);
        }
      } catch {
        throw new MigrationRunnerError(
          8,
          "Destructive recovery pre-apply audit write failed",
        );
      }
    }
    const batches = splitBatches(mig.body);
    const recoveryManifestEntry = isRecoveryMigration
      ? recovery.manifest.migrations.find((entry) =>
        entry.provider === "mssql" && entry.filename === mig.filename && entry.sha256 === mig.sha256)
      : undefined;
    const firstDestructiveBatch = isRecoveryMigration
      ? (recoveryManifestEntry?.captureBoundary?.batchIndex ?? 0) - 1
      : -1;
    if (isRecoveryMigration && firstDestructiveBatch < 0) {
      throw new RecoveryGateError("mismatch", `Recovery migration has no destructive batch: ${mig.filename}`);
    }
    const isForwardOnly = forwardOnly.has(mig.filename);
    const appliedBy = isForwardOnly
      ? freshInstall
        ? "fresh-install"
        : `forward-only:${approver}`
      : isRecoveryMigration
        ? "destructive-recovery"
        : "runner";

    if (isRecoveryMigration) {
      const lockSeam = opts.recoverySessionLock;
      const runPinned = opts.withRecoveryConnection ??
        ((callback: (connection: any) => Promise<boolean>) =>
          db.connection().execute(callback));
      const didApply = await runPinned(async (connection) => {
        let acquired = false;
        let operationError: unknown;
        try {
          if (lockSeam) {
            await lockSeam.acquire(connection);
          } else {
            const lock = await sql<{ result: number }>`
              DECLARE @result int;
              EXEC @result = sys.sp_getapplock
                @Resource = N'vizshift:mssql:migration-recovery',
                @LockMode = 'Exclusive',
                @LockOwner = 'Session',
                @LockTimeout = 30000;
              SELECT @result AS [result];
            `.execute(connection);
            if ((lock.rows[0]?.result ?? -999) < 0) {
              throw new RecoveryGateError("mismatch", "Could not acquire migration recovery session lock");
            }
          }
          acquired = true;

          let state: "pending" | "complete";
          if (lockSeam) {
            state = await lockSeam.recheck(connection, mig, recoveryKnownComplete);
          } else {
            const rows = await sql<LedgerRow>`
              SELECT [filename], [sha256] FROM [${sql.raw(LEDGER_TABLE)}]
            `.execute(connection);
            const actual = rows.rows
              .filter((row) => recovery.expected.some((item) => item.filename === row.filename));
            for (const row of actual) {
              const expected = recovery.expected.find((item) => item.filename === row.filename);
              if (!expected || expected.sha256 !== row.sha256) {
                throw new RecoveryGateError("mismatch", "Recovery migration ledger SHA changed under lock");
              }
            }
            const actualNames = new Set(actual.map((row) => row.filename));
            let completedPrefix = 0;
            while (completedPrefix < recovery.expected.length &&
                   actualNames.has(recovery.expected[completedPrefix].filename)) {
              completedPrefix++;
            }
            if (actualNames.size !== completedPrefix ||
                Array.from(recoveryAppliedByThisRun).some((filename) => !actualNames.has(filename))) {
              throw new RecoveryGateError("mismatch", "Recovery migration ledger has a partial or conflicting set");
            }
            for (let index = 0; index < completedPrefix; index++) {
              recoveryKnownComplete.add(recovery.expected[index].filename);
            }
            const currentIndex = recovery.expected.findIndex((item) => item.filename === mig.filename);
            if (currentIndex < 0 || completedPrefix < currentIndex) {
              throw new RecoveryGateError("mismatch", "Recovery migration ledger order changed under lock");
            }
            state = completedPrefix > currentIndex ? "complete" : "pending";
          }
          if (state === "complete") {
            recoveryKnownComplete.add(mig.filename);
            return false;
          }

          revalidateMssqlRecovery(recovery);
          const executeBatch = opts.executeRecoveryBatch ??
            ((executor: any, batch: string) => sql.raw(batch).execute(executor).then(() => undefined));
          const insertLedger = opts.insertRecoveryLedger ??
            ((executor: any, migration: OnDiskMigration, by: string) =>
              sql`
                INSERT INTO [${sql.raw(LEDGER_TABLE)}] ([filename], [sha256], [applied_by])
                VALUES (${migration.filename}, ${migration.sha256}, ${by})
              `.execute(executor).then(() => undefined));
          // Only the manifest's hash-reviewed, guarded, replay-safe setup
          // prefix may commit independently. Every batch from the capture
          // boundary onward and the ledger row share one driver transaction.
          for (let i = 0; i < firstDestructiveBatch; i++) {
            try {
              await executeBatch(connection, batches[i], i);
            } catch (error) {
              log(`  Batch ${i + 1}/${batches.length} of ${mig.filename} failed: ${(error as Error).message}`);
              throw error;
            }
          }
          let suffixBatch = firstDestructiveBatch;
          try {
            await connection.transaction().execute(async (trx: any) => {
              if (lockSeam) {
                const boundaryState = await lockSeam.recheck(trx, mig, recoveryKnownComplete);
                if (boundaryState !== "pending") {
                  throw new RecoveryGateError("mismatch", "Recovery ledger changed after safe setup");
                }
              } else {
                const boundaryRows = await sql<LedgerRow>`
                  SELECT [filename], [sha256] FROM [${sql.raw(LEDGER_TABLE)}]
                `.execute(trx);
                const actual = boundaryRows.rows.filter((row) =>
                  recovery.expected.some((item) => item.filename === row.filename));
                const expected = recovery.expected.filter((item) =>
                  recoveryKnownComplete.has(item.filename));
                if (actual.length !== expected.length ||
                    expected.some((item) => !actual.some((row) =>
                      row.filename === item.filename && row.sha256 === item.sha256))) {
                  throw new RecoveryGateError("mismatch", "Recovery ledger changed after safe setup");
                }
              }
              revalidateMssqlRecovery(recovery);
              await (opts.capturePreState ?? captureMssqlPreState)(
                trx,
                mig,
                recovery,
                opts.now ?? new Date(),
                log,
              );
              for (suffixBatch = firstDestructiveBatch;
                suffixBatch < batches.length;
                suffixBatch++) {
                await executeBatch(trx, batches[suffixBatch], suffixBatch);
              }
              await insertLedger(trx, mig, appliedBy);
            });
          } catch (error) {
            const phase = suffixBatch < batches.length
              ? `Batch ${suffixBatch + 1}/${batches.length}`
              : "ledger insertion";
            log(`  ${phase} of ${mig.filename} failed: ${(error as Error).message}`);
            throw error;
          }
          recoveryAppliedByThisRun.add(mig.filename);
          recoveryKnownComplete.add(mig.filename);
          return true;
        } catch (error) {
          operationError = error;
          throw error;
        } finally {
          if (acquired) {
            try {
              if (lockSeam) {
                await lockSeam.release(connection);
              } else {
                const released = await sql<{ result: number }>`
                  DECLARE @result int;
                  EXEC @result = sys.sp_releaseapplock
                    @Resource = N'vizshift:mssql:migration-recovery',
                    @LockOwner = 'Session';
                  SELECT @result AS [result];
                `.execute(connection);
                if ((released.rows[0]?.result ?? -999) < 0) {
                  throw new Error("negative release result");
                }
              }
            } catch {
              throw new RecoveryGateError(
                "mismatch",
                operationError
                  ? "Migration failed and recovery session lock release could not be proven"
                  : "Recovery session lock release could not be proven",
              );
            }
          }
        }
      });
      if (!didApply) {
        log(`  ${mig.filename} already completed by another locked runner — skipping.`);
        continue;
      }
      log(`  ${mig.filename} OK`);
      applied.push(mig.filename);
      continue;
    }

    // Non-recovery migrations retain the existing per-batch transaction
    // behavior. Recovery migrations above pin one connection and hold a
    // session-owned applock on one pinned connection from before batch 1
    // through the final ledger write and guaranteed release attempt.
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      const isLast = i === batches.length - 1;
      try {
        if (isLast) {
          // Wrap the final batch + ledger write in ONE transaction using the
          // driver's protocol-level transaction (tedious BEGIN/COMMIT via
          // kysely `db.transaction()`). We must NOT issue `BEGIN TRAN` /
          // `COMMIT TRAN` as standalone kysely `sql` executes: the MSSQL
          // dialect runs each through `sp_executesql`, so the transaction is
          // opened inside the RPC scope and SQL Server raises error 266
          // ("Transaction count after EXECUTE indicates a mismatching number
          // of BEGIN and COMMIT statements") when that RPC returns. The
          // driver-level transaction keeps @@TRANCOUNT balanced.
          // The ledger bootstrap migration (0018) writes its own row here as
          // part of its bootstrap apply; subsequent runs already have the row
          // in `known`/SHA-checked above and never re-enter this loop for it.
          await db.transaction().execute(async (trx) => {
            await sql.raw(batch).execute(trx);
            await sql`
              INSERT INTO [${sql.raw(LEDGER_TABLE)}] ([filename], [sha256], [applied_by])
              VALUES (${mig.filename}, ${mig.sha256}, ${appliedBy})
            `.execute(trx);
          });
        } else {
          await sql.raw(batch).execute(db);
        }
      } catch (err) {
        log(`  Batch ${i + 1}/${batches.length} of ${mig.filename} failed: ${(err as Error).message}`);
        throw err;
      }
    }
    log(`  ${mig.filename} OK`);
    applied.push(mig.filename);
  }

  return { applied, backfilled };
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  await runMigrations(defaultDb, { dryRun });
  await defaultDb.destroy();
}

// Skip the auto-run when imported by tests / dry-run harness.
const isMain = process.argv[1] && process.argv[1].endsWith("mssql-migrate.ts");
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = err instanceof RecoveryGateError || err instanceof MigrationRunnerError
      ? err.exitCode
      : 1;
  });
}
