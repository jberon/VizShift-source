// SQLite migration runner — same ledger/drift/forward-only semantics as
// scripts/mssql-migrate.ts, adapted to an embedded database:
//
//   * Walks `migrations/sqlite/` lexicographically, skipping `*.down.sql`.
//   * `__schema_migrations` ledger with SHA-256 drift detection, back-dated
//     and orphan refusal — REUSING the pure plan logic from mssql-migrate.ts
//     so the two runners cannot drift in policy behavior.
//   * Each migration file applies inside ONE transaction (SQLite DDL is
//     fully transactional — no MSSQL-style GO batch splitting needed), with
//     the ledger row written in the same transaction.
//   * Forward-only migrations listed in MIGRATIONS_POLICY.md require
//     MIGRATION_FORWARD_ONLY_APPROVER, with the same fresh-install exemption
//     (empty ledger + no application tables = nothing to lose).
//   * The ledger table is created directly by the runner (idempotent DDL).
//     SQLite has no pre-ledger legacy installs, so the 0018-style pinned-SHA
//     bootstrap migration and canary backfill machinery are not needed.
//
// Also exported as `runSqliteMigrations()` for the local-mode boot path:
// zero-configuration installs auto-migrate on startup (enterprise SQL Server
// keeps the explicit operator-run `npm run db:push`).
//
// Usage:
//   npx tsx scripts/sqlite-migrate.ts [--dry-run]
//
// Exit codes match mssql-migrate.ts: 0 ok, 1 failure, 2 drift, 3 back-dated,
// 6 orphan ledger row, 7 forward-only approver missing.

import "../server/loadEnv"; // FIRST — honors .env; never overrides already-set env
import { randomUUID } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type BetterSqlite3 from "better-sqlite3";
import {
  computeApplyPlan,
  isFreshInstall,
  loadOnDiskMigrations,
  readForwardOnlyFromPolicy,
  type LedgerRow,
} from "./mssql-migrate";
import {
  RecoveryGateError,
  buildPreStateReportEntry,
  canonicalDigest,
  createRecoveryRequest,
  deriveExpectedDestructiveSet,
  evidenceDigest,
  expectedSetDigest,
  loadRecoveryManifest,
  readJsonFileStrict,
  validateRecoveryEvidence,
  writePreStateReport,
  writeRecoveryRequest,
  type ExpectedRecoveryMigration,
  type RecoveryEvidence,
  type RecoveryManifest,
} from "./migration-recovery";

export const SQLITE_MIGRATIONS_DIR = join(process.cwd(), "migrations", "sqlite");
const LEDGER_TABLE = "__schema_migrations";
const INSTALL_STATE_TABLE = "__install_state";
const RECOVERY_APPROVALS_TABLE = "__migration_recovery_approvals";
/** __install_state key holding the last on-disk migration filename of the
 *  set being provisioned from an empty database. Present = initial
 *  provisioning still in progress; removed atomically once the ledger
 *  covers the whole recorded set. See resolveProvisioningTarget. */
const PROVISIONING_TARGET_KEY = "initial_provisioning_target";
/** Versioned so a future identity representation can coexist during upgrade. */
export const SQLITE_DATABASE_IDENTITY_KEY = "database_identity_v1";
const SQLITE_DATABASE_IDENTITY_PATTERN =
  /^sqlite:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class MigrationRunnerError extends Error {
  constructor(readonly exitCode: number, message: string) {
    super(message);
    this.name = "MigrationRunnerError";
  }
}

const NOW_UTC = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export function ensureSqliteLedger(raw: BetterSqlite3.Database): void {
  raw.exec(
    `CREATE TABLE IF NOT EXISTS ${LEDGER_TABLE} (
       filename   TEXT NOT NULL PRIMARY KEY,
       sha256     TEXT NOT NULL,
       applied_at TEXT NOT NULL DEFAULT (${NOW_UTC}),
       applied_by TEXT NOT NULL DEFAULT 'runner'
     );
     CREATE INDEX IF NOT EXISTS ix___schema_migrations_applied_at
       ON ${LEDGER_TABLE} (applied_at DESC);
     CREATE TABLE IF NOT EXISTS ${INSTALL_STATE_TABLE} (
       key        TEXT NOT NULL PRIMARY KEY,
       value      TEXT NOT NULL,
       created_at TEXT NOT NULL DEFAULT (${NOW_UTC})
      );
      CREATE TABLE IF NOT EXISTS ${RECOVERY_APPROVALS_TABLE} (
        provider TEXT NOT NULL CHECK (provider = 'sqlite'),
        filename TEXT NOT NULL CHECK (
          length(filename) BETWEEN 1 AND 255 AND
          filename NOT LIKE '%/%' AND filename NOT LIKE '%\\%'
        ),
        sha256 TEXT NOT NULL CHECK (
          length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'
        ),
        expected_migrations_digest TEXT NOT NULL CHECK (
          length(expected_migrations_digest) = 64 AND
          expected_migrations_digest NOT GLOB '*[^0-9a-f]*'
        ),
        evidence_digest TEXT NOT NULL CHECK (
          length(evidence_digest) = 64 AND evidence_digest NOT GLOB '*[^0-9a-f]*'
        ),
        approver TEXT NOT NULL CHECK (
          length(approver) BETWEEN 1 AND 256 AND
          approver NOT GLOB '*[' || char(0) || '-' || char(31) || char(127) || ']*'
        ),
        recorded_at TEXT NOT NULL,
        UNIQUE (
          provider, filename, sha256, expected_migrations_digest,
          evidence_digest, approver
        )
     );`,
  );
}

function loadSqliteLedger(raw: BetterSqlite3.Database): LedgerRow[] {
  const rows = raw
    .prepare(`SELECT filename, sha256 FROM ${LEDGER_TABLE}`)
    .all() as { filename: string; sha256: string }[];
  return rows.map((r) => ({ filename: r.filename, sha256: r.sha256 }));
}

/** Reads the durable database identity used to bind recovery evidence. */
export function readSqliteDatabaseIdentity(
  raw: BetterSqlite3.Database,
): string | null {
  const row = raw
    .prepare(`SELECT value FROM ${INSTALL_STATE_TABLE} WHERE key = ?`)
    .get(SQLITE_DATABASE_IDENTITY_KEY) as { value: string } | undefined;
  if (!row) return null;
  if (!SQLITE_DATABASE_IDENTITY_PATTERN.test(row.value)) {
    throw new RecoveryGateError("invalid", "Stored SQLite database identity is invalid");
  }
  return row.value;
}

/**
 * Creates the identity exactly once while holding SQLite's write lock.
 * The optional value is intended for controlled tooling/tests; it can never
 * replace or disagree with an identity already stored in the database.
 */
export function ensureSqliteDatabaseIdentity(
  raw: BetterSqlite3.Database,
  requestedIdentity?: string,
): string {
  if (requestedIdentity !== undefined &&
      !SQLITE_DATABASE_IDENTITY_PATTERN.test(requestedIdentity)) {
    throw new RecoveryGateError("invalid", "Requested SQLite database identity is invalid");
  }
  const tx = raw.transaction(() => {
    const existing = readSqliteDatabaseIdentity(raw);
    if (existing !== null) {
      if (requestedIdentity !== undefined && requestedIdentity !== existing) {
        throw new RecoveryGateError(
          "mismatch",
          "Requested SQLite database identity differs from the stored identity",
        );
      }
      return existing;
    }
    const identity = requestedIdentity ?? `sqlite:${randomUUID()}`;
    raw.prepare(
      `INSERT INTO ${INSTALL_STATE_TABLE} (key, value) VALUES (?, ?)`,
    ).run(SQLITE_DATABASE_IDENTITY_KEY, identity);
    return identity;
  });
  return tx.immediate() as string;
}

function appTablesExist(raw: BetterSqlite3.Database): boolean {
  // Same canary as the MSSQL runner: audit_logs is created by the baseline
  // and never dropped.
  const r = raw
    .prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='audit_logs'")
    .get() as { n: number };
  return r.n > 0;
}

function readProvisioningTarget(raw: BetterSqlite3.Database): string | null {
  const row = raw
    .prepare(`SELECT value FROM ${INSTALL_STATE_TABLE} WHERE key = ?`)
    .get(PROVISIONING_TARGET_KEY) as { value: string } | undefined;
  return row?.value ?? null;
}

/**
 * Race-safe fresh-install verdict for the forward-only gate.
 *
 * The naive check (empty ledger + no tables, taken from the pre-lock plan
 * snapshot) misclassifies the SECOND of two concurrent first boots: by the
 * time it evaluates the gate, the winner has already committed some of the
 * baseline files, so the virgin install looks like an existing database
 * being upgraded and gets refused for missing an approver.
 *
 * Instead the verdict is taken UNDER the SQLite write lock and persisted:
 * whichever process first observes the truly-empty database records the
 * final filename of the set it is provisioning in __install_state. Every
 * process of the same provisioning wave — a concurrent racer, or a re-run
 * resuming after a crash that never completed first boot — inherits the
 * exemption by reading that marker. The marker is deleted atomically once
 * the ledger covers the whole recorded set, so any forward-only migration
 * that arrives LATER (a genuine upgrade) faces the approver gate again.
 *
 * Returns the provisioning-target filename when this run is (part of) the
 * initial provisioning of a database that began empty, else null.
 */
function resolveProvisioningTarget(
  raw: BetterSqlite3.Database,
  lastOnDiskFilename: string,
): string | null {
  const tx = raw.transaction((): string | null => {
    const existing = readProvisioningTarget(raw);
    if (existing !== null) return existing;
    if (isFreshInstall(loadSqliteLedger(raw), appTablesExist(raw))) {
      raw
        .prepare(`INSERT INTO ${INSTALL_STATE_TABLE} (key, value) VALUES (?, ?)`)
        .run(PROVISIONING_TARGET_KEY, lastOnDiskFilename);
      return lastOnDiskFilename;
    }
    return null; // existing installation — normal upgrade rules apply
  });
  return tx.immediate() as string | null;
}

/** Ends the installation-in-progress state: once the ledger covers every
 *  on-disk migration, the marker is removed (atomically, under the write
 *  lock) so future forward-only migrations are treated as upgrades. Safe
 *  to call from every process of the wave — the last one through cleans
 *  up, the rest no-op. */
function clearProvisioningMarkerIfComplete(
  raw: BetterSqlite3.Database,
  onDiskFilenames: string[],
): void {
  const tx = raw.transaction(() => {
    if (readProvisioningTarget(raw) === null) return;
    const ledgerNames = new Set(loadSqliteLedger(raw).map((r) => r.filename));
    if (onDiskFilenames.every((f) => ledgerNames.has(f))) {
      raw
        .prepare(`DELETE FROM ${INSTALL_STATE_TABLE} WHERE key = ?`)
        .run(PROVISIONING_TARGET_KEY);
    }
  });
  tx.immediate();
}

export interface RunnerOptions {
  dryRun?: boolean;
  log?: (line: string) => void;
  /** Recorded in the ledger's applied_by for non-forward-only applies —
   *  'runner' for the CLI, 'boot-auto-migrate' for the local boot path. */
  appliedBy?: string;
  now?: Date | (() => Date);
  evidencePath?: string;
  backupPath?: string;
  reportDir?: string;
  requestPath?: string;
  databaseIdentity?: string;
  destructiveApprover?: string;
  env?: Record<string, string | undefined>;
}

function optionNow(value: RunnerOptions["now"]): Date {
  return typeof value === "function" ? value() : value ?? new Date();
}

function recoveryEntry(
  manifest: RecoveryManifest,
  migration: ExpectedRecoveryMigration,
) {
  const entry = manifest.migrations.find((candidate) =>
    candidate.provider === "sqlite" &&
    candidate.filename === migration.filename &&
    candidate.sha256 === migration.sha256);
  if (!entry) {
    throw new RecoveryGateError(
      "mismatch",
      `Recovery manifest entry is absent for ${migration.filename}`,
    );
  }
  return entry;
}

function captureSqlitePreState(
  raw: BetterSqlite3.Database,
  manifest: RecoveryManifest,
  migration: ExpectedRecoveryMigration,
  originalExpected: readonly ExpectedRecoveryMigration[],
  identity: string,
  evidence: RecoveryEvidence,
  reportDir: string | undefined,
  createdAt: Date,
  log: (line: string) => void,
): void {
  try {
    if (!reportDir) {
      throw new Error("MIGRATION_RECOVERY_REPORT_DIR is required");
    }
    const entry = recoveryEntry(manifest, migration);
    const probes = entry.preState.map((probe) => {
      const countRows = raw.prepare(probe.countSql).all() as Record<string, unknown>[];
      if (countRows.length !== 1 || !("row_count" in countRows[0])) {
        throw new Error(`Probe ${probe.name} did not return one row_count`);
      }
      const value = countRows[0].row_count;
      const count =
        typeof value === "bigint"
          ? Number(value)
          : typeof value === "number"
            ? value
            : Number.NaN;
      if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error(`Probe ${probe.name} returned an unsafe row_count`);
      }
      const rows = raw.prepare(probe.rowsSql).all() as Record<string, unknown>[];
      if (rows.length > probe.maxRows) {
        throw new Error(`Probe ${probe.name} returned more than its declared row bound`);
      }
      return buildPreStateReportEntry(probe, count, rows);
    });
    const report = {
      schemaVersion: 2,
      provider: "sqlite",
      targetDatabaseId: identity,
      evidenceDigest: evidenceDigest(evidence),
      expectedMigrations: originalExpected.map(({ filename, sha256 }) => ({
        filename,
        sha256,
      })),
      expectedMigrationsDigest: expectedSetDigest(originalExpected),
      migration: {
        filename: migration.filename,
        sha256: migration.sha256,
      },
      createdAt: createdAt.toISOString(),
      probes,
    };
    mkdirSync(reportDir, { recursive: true, mode: 0o700 });
    chmodSync(reportDir, 0o700);
    const stamp = createdAt.toISOString().replace(/[:.]/g, "-");
    const filename =
      `${basename(migration.filename, ".sql")}-${stamp}-${randomUUID()}.json`;
    writePreStateReport(join(reportDir, filename), report);
    log(`  Pre-state report ${filename} digest=${canonicalDigest(report).slice(0, 12)}`);
  } catch (error) {
    if (error instanceof RecoveryGateError && error.reason === "prestate") {
      throw error;
    }
    throw new RecoveryGateError(
      "prestate",
      `Could not capture pre-migration state for ${migration.filename}`,
      { cause: error },
    );
  }
}

function persistDestructiveApprovals(
  raw: BetterSqlite3.Database,
  expected: readonly ExpectedRecoveryMigration[],
  expectedDigest: string,
  validatedEvidenceDigest: string,
  approver: string,
  recordedAt: Date,
): void {
  const validSha = /^[0-9a-f]{64}$/;
  const tx = raw.transaction(() => {
    const readRows = raw.prepare(
      `SELECT provider, filename, sha256, expected_migrations_digest,
              evidence_digest, approver, recorded_at
       FROM ${RECOVERY_APPROVALS_TABLE}
       WHERE provider = 'sqlite' AND filename = ?`,
    );
    const insert = raw.prepare(
      `INSERT OR IGNORE INTO ${RECOVERY_APPROVALS_TABLE}
       (provider, filename, sha256, expected_migrations_digest,
        evidence_digest, approver, recorded_at)
       VALUES ('sqlite', ?, ?, ?, ?, ?, ?)`,
    );
    for (const migration of expected) {
      const rows = readRows.all(migration.filename) as Array<Record<string, unknown>>;
      for (const row of rows) {
        if (row.provider !== "sqlite" ||
            row.filename !== migration.filename ||
            typeof row.sha256 !== "string" || !validSha.test(row.sha256) ||
            typeof row.expected_migrations_digest !== "string" ||
              !validSha.test(row.expected_migrations_digest) ||
            typeof row.evidence_digest !== "string" ||
              !validSha.test(row.evidence_digest) ||
            typeof row.approver !== "string" ||
              row.approver.length < 1 || row.approver.length > 256 ||
              /[\u0000-\u001f\u007f]/.test(row.approver) ||
            typeof row.recorded_at !== "string" ||
              !Number.isFinite(Date.parse(row.recorded_at))) {
          throw new Error("Existing destructive approval metadata is malformed");
        }
      }
      insert.run(
        migration.filename,
        migration.sha256,
        expectedDigest,
        validatedEvidenceDigest,
        approver,
        recordedAt.toISOString(),
      );
    }
  });
  try {
    tx.immediate();
  } catch (error) {
    throw new MigrationRunnerError(
      8,
      "Could not persist destructive migration approval metadata",
    );
  }
}

export function runSqliteMigrations(
  raw: BetterSqlite3.Database,
  opts: RunnerOptions = {},
): { applied: string[] } {
  const log = opts.log ?? ((line: string) => console.log(line));
  const appliedByDefault = opts.appliedBy ?? "runner";
  const env = opts.env ?? process.env;

  const onDisk = loadOnDiskMigrations(SQLITE_MIGRATIONS_DIR);
  if (onDisk.length === 0) {
    log("No migrations found under " + SQLITE_MIGRATIONS_DIR);
    return { applied: [] };
  }

  if (!opts.dryRun) ensureSqliteLedger(raw);

  let ledger: LedgerRow[] = [];
  try {
    ledger = loadSqliteLedger(raw);
  } catch (err) {
    if (!opts.dryRun) throw err;
    log(`(dry-run) ledger read failed (${(err as Error).message}); assuming empty ledger.`);
  }
  const plan = computeApplyPlan(onDisk, ledger);

  if (plan.drift.length > 0) {
    log("DRIFT DETECTED — refusing to apply. The following migrations have been");
    log("modified since they were applied:");
    for (const d of plan.drift) {
      log(`  ${d.filename}`);
      log(`    ledger sha: ${d.ledgerSha}`);
      log(`    disk   sha: ${d.diskSha}`);
    }
    throw new MigrationRunnerError(2, "Applied migration drift detected");
  }
  if (plan.orphans.length > 0) {
    log("ORPHAN LEDGER ROWS DETECTED — refusing to apply:");
    for (const o of plan.orphans) log(`  ${o}`);
    throw new MigrationRunnerError(6, "Orphan migration ledger rows detected");
  }
  if (plan.backdated.length > 0) {
    log("BACK-DATED MIGRATION DETECTED — refusing to apply:");
    for (const b of plan.backdated) {
      log(`  ${b.filename}  (newest applied: ${b.newestApplied})`);
    }
    throw new MigrationRunnerError(3, "Back-dated migration detected");
  }

  const policyPath = join(process.cwd(), "MIGRATIONS_POLICY.md");
  const forwardOnly = readForwardOnlyFromPolicy(readFileSync(policyPath, "utf8"));
  const manifest = loadRecoveryManifest({ policyForwardOnly: forwardOnly });
  let provisioningTarget: string | null = null;
  if (plan.toApply.length > 0 && !opts.dryRun) {
    provisioningTarget = resolveProvisioningTarget(
      raw,
      onDisk[onDisk.length - 1].filename,
    );
  }
  // The plan was read before acquiring the provisioning lock. A concurrent
  // first boot may have completed the entire baseline (and retired its marker)
  // while this process waited. Do not turn that stale, all-pending snapshot
  // into an upgrade recovery requirement.
  const ledgerAfterProvisioningLock = opts.dryRun
    ? null
    : new Set(loadSqliteLedger(raw).map((row) => row.filename));
  const gatePending = ledgerAfterProvisioningLock === null
    ? plan.toApply
    : plan.toApply.filter((migration) =>
        !ledgerAfterProvisioningLock.has(migration.filename));
  const recoveryCandidates = deriveExpectedDestructiveSet(
    gatePending,
    "sqlite",
    manifest,
  );
  const expectedRecovery = recoveryCandidates.filter((migration) => {
    if (provisioningTarget === null || migration.filename > provisioningTarget) {
      return true;
    }
    return !recoveryEntry(manifest, migration).freshInstallExempt;
  });
  if (opts.dryRun && recoveryCandidates.length > 0) {
    log("Recovery proof would be required for a non-exempt upgrade:");
    for (const migration of recoveryCandidates) log(`  ${migration.filename}`);
  }

  let databaseIdentity: string | null = null;
  let recoveryEvidence: RecoveryEvidence | null = null;
  let recoveryEvidenceInput: unknown;
  let recoveryBackupPath: string | undefined;
  let recoveryArtifactStat:
    | { size: number; mtimeMs: number; dev: number; ino: number }
    | undefined;
  let recoveryReportDir: string | undefined;
  const requestPath =
    opts.requestPath ?? env.MIGRATION_RECOVERY_REQUEST_OUT;
  let destructiveApprover = "";
  if (opts.dryRun && expectedRecovery.length > 0 && requestPath) {
    if (opts.databaseIdentity !== undefined) {
      if (!SQLITE_DATABASE_IDENTITY_PATTERN.test(opts.databaseIdentity)) {
        throw new RecoveryGateError(
          "invalid",
          "Requested SQLite database identity is invalid",
        );
      }
      databaseIdentity = opts.databaseIdentity;
    } else {
      try {
        databaseIdentity = readSqliteDatabaseIdentity(raw);
      } catch (error) {
        // A virgin dry run has no install-state table and must remain wholly
        // non-mutating. A malformed stored identity still fails closed.
        if (appTablesExist(raw) && error instanceof RecoveryGateError) throw error;
        databaseIdentity = null;
      }
    }
    if (databaseIdentity) {
      const request = createRecoveryRequest(
        "sqlite",
        databaseIdentity,
        expectedRecovery,
        optionNow(opts.now),
      );
      writeRecoveryRequest(requestPath, request);
      log(
        `Recovery request ${basename(requestPath)} digest=${request.digest.slice(0, 12)}`,
      );
    } else {
      log(
        "A real failed gated attempt must initialize the durable database identity before a recovery request can be written.",
      );
    }
  }
  if (!opts.dryRun) {
    // Every real database gets a durable identity. In particular, a legacy
    // upgrade receives it before evidence is read, so old evidence cannot be
    // accepted by waiving target binding on the first gated attempt.
    databaseIdentity = ensureSqliteDatabaseIdentity(raw, opts.databaseIdentity);
    if (expectedRecovery.length > 0) {
      const evidencePath =
        opts.evidencePath ?? env.MIGRATION_RECOVERY_EVIDENCE;
      const backupPath =
        opts.backupPath ?? env.MIGRATION_RECOVERY_BACKUP;
      const request = createRecoveryRequest(
        "sqlite",
        databaseIdentity,
        expectedRecovery,
        optionNow(opts.now),
      );
      if (requestPath) {
        writeRecoveryRequest(requestPath, request);
        log(
          `Recovery request ${basename(requestPath)} digest=${request.digest.slice(0, 12)}`,
        );
      } else {
        log(`Recovery required; request digest=${request.digest.slice(0, 12)}`);
      }
      if (!evidencePath) {
        throw new RecoveryGateError(
          "missing",
          "MIGRATION_RECOVERY_EVIDENCE is required for this upgrade",
        );
      }
      if (!backupPath) {
        throw new RecoveryGateError(
          "missing",
          "MIGRATION_RECOVERY_BACKUP is required for this upgrade",
        );
      }
      recoveryEvidenceInput = readJsonFileStrict(evidencePath);
      recoveryBackupPath = backupPath;
      recoveryEvidence = validateRecoveryEvidence({
        evidence: recoveryEvidenceInput,
        provider: "sqlite",
        targetDatabaseId: databaseIdentity,
        expectedMigrations: expectedRecovery,
        manifest,
        backupArtifactPath: backupPath,
        now: optionNow(opts.now),
      });
      let artifactStat;
      try {
        artifactStat = lstatSync(backupPath);
      } catch (error) {
        throw new RecoveryGateError(
          "mismatch",
          "Recovery backup artifact changed during initial validation",
          { cause: error },
        );
      }
      recoveryArtifactStat = {
        size: artifactStat.size,
        mtimeMs: artifactStat.mtimeMs,
        dev: artifactStat.dev,
        ino: artifactStat.ino,
      };
      recoveryReportDir =
        opts.reportDir ??
        env.MIGRATION_RECOVERY_REPORT_DIR ??
        join(dirname(evidencePath), "migration-recovery-reports");
      destructiveApprover =
        (opts.destructiveApprover ?? env.MIGRATION_DESTRUCTIVE_APPROVER ?? "").trim();
      if (!destructiveApprover) {
        throw new MigrationRunnerError(
          7,
          "Destructive migration requires a named approver",
        );
      }
      if (destructiveApprover.length > 256 ||
          /[\u0000-\u001f\u007f]/.test(destructiveApprover)) {
        throw new MigrationRunnerError(
          7,
          "Destructive migration approver must be a non-control label of at most 256 characters",
        );
      }
    }
  }

  // Forward-only gate — same policy file, same section, same env var, same
  // fresh-install exemption as the MSSQL runner. Unlike the MSSQL CLI
  // (operator-run, single process), this runner races itself at first boot
  // (server + external worker sharing one fresh file), so the fresh-vs-
  // upgrade verdict must be race-safe: see resolveProvisioningTarget.
  const pendingForwardOnly = plan.toApply
    .map((m) => m.filename)
    .filter((f) => forwardOnly.has(f));
  let approver = "";
  if (pendingForwardOnly.length > 0 && !opts.dryRun) {
    // Exempt exactly the files inside the recorded initial-provisioning
    // set; anything beyond it arrived later and is an upgrade.
    const unexempt =
      provisioningTarget === null
        ? pendingForwardOnly
        : pendingForwardOnly.filter((f) => f > provisioningTarget!);
    if (unexempt.length === 0) {
      log(
        "Fresh install provisioning (database began empty) — " +
          "forward-only approver requirement waived for the initial apply.",
      );
    } else {
      approver = env.MIGRATION_FORWARD_ONLY_APPROVER ?? "";
      if (!approver.trim()) {
        // The plan snapshot above is pre-lock: a first-boot racer that
        // arrives late enough can see a COMPLETED install (marker already
        // cleaned up) while still holding a stale all-pending plan. Only
        // files that are genuinely still missing justify refusing.
        const ledgerNow = new Set(loadSqliteLedger(raw).map((r) => r.filename));
        const stillPending = unexempt.filter((f) => !ledgerNow.has(f));
        if (stillPending.length > 0) {
          log("FORWARD-ONLY MIGRATION REQUIRES NAMED APPROVER — refusing to apply.");
          log("Set MIGRATION_FORWARD_ONLY_APPROVER='<approver-name> <CAB-ticket>'");
          log("and re-run. Pending forward-only migrations:");
          for (const f of stillPending) log(`  ${f}`);
          throw new MigrationRunnerError(
            7,
            "Forward-only migration requires a named approver",
          );
        }
        log(
          "Forward-only migrations already applied by a concurrent process — continuing.",
        );
      }
    }
  }

  if (!opts.dryRun && expectedRecovery.length > 0) {
    if (!recoveryEvidence || !destructiveApprover) {
      throw new MigrationRunnerError(
        7,
        "Destructive migration approval context is incomplete",
      );
    }
    persistDestructiveApprovals(
      raw,
      expectedRecovery,
      expectedSetDigest(expectedRecovery),
      evidenceDigest(recoveryEvidence),
      destructiveApprover,
      optionNow(opts.now),
    );
  }

  if (plan.toApply.length === 0) {
    // A lingering installation-in-progress marker (crash between the last
    // apply and cleanup, or a racer that lost every file) is retired here.
    if (!opts.dryRun) {
      clearProvisioningMarkerIfComplete(raw, onDisk.map((m) => m.filename));
    }
    log("All migrations already applied.");
    return { applied: [] };
  }

  log(`Apply plan (${plan.toApply.length} migration${plan.toApply.length === 1 ? "" : "s"}):`);
  for (const m of plan.toApply) log(`  ${m.filename}  sha=${m.sha256.slice(0, 8)}`);
  if (opts.dryRun) {
    log("(dry run — no changes made)");
    return { applied: [] };
  }

  const applied: string[] = [];
  const recoveryAppliedByThisRun = new Set<string>();
  const insertLedger = raw.prepare(
    `INSERT INTO ${LEDGER_TABLE} (filename, sha256, applied_by) VALUES (?, ?, ?)`,
  );
  for (const mig of plan.toApply) {
    log(`Applying ${mig.filename}...`);
    const exemptAsFreshInstall =
      provisioningTarget !== null && mig.filename <= provisioningTarget;
    const appliedBy = forwardOnly.has(mig.filename)
      ? exemptAsFreshInstall
        ? "fresh-install"
        : `forward-only:${approver}`
      : appliedByDefault;
    // One IMMEDIATE transaction per migration file: DDL + ledger row commit
    // together, so a crash mid-file rolls back cleanly and the next run
    // retries. IMMEDIATE acquires the write lock at BEGIN (busy_timeout
    // queues concurrent processes), and the ledger re-check runs UNDER that
    // lock — so when the server and an external worker both boot against
    // the same fresh file, exactly one applies each migration and the other
    // skips it instead of failing on half-created tables.
    const ledgerHas = raw.prepare(
      `SELECT 1 FROM ${LEDGER_TABLE} WHERE filename = ?`,
    );
    const applyTx = raw.transaction(() => {
      if (ledgerHas.get(mig.filename)) return false; // lost the race — done elsewhere
      const recoveryMigration = expectedRecovery.find(
        (candidate) => candidate.filename === mig.filename,
      );
      if (recoveryMigration) {
        if (!databaseIdentity || !recoveryEvidence) {
          throw new RecoveryGateError(
            "missing",
            "Validated recovery evidence is unavailable",
          );
        }
        if (!recoveryBackupPath || recoveryEvidenceInput === undefined ||
            !recoveryArtifactStat) {
          throw new RecoveryGateError("missing", "Recovery artifact context is unavailable");
        }
        let currentArtifactStat;
        try {
          currentArtifactStat = lstatSync(recoveryBackupPath);
        } catch (error) {
          throw new RecoveryGateError(
            "mismatch",
            "Recovery backup artifact is no longer available",
            { cause: error },
          );
        }
        if (currentArtifactStat.isSymbolicLink() || !currentArtifactStat.isFile() ||
            currentArtifactStat.size !== recoveryArtifactStat.size ||
            currentArtifactStat.mtimeMs !== recoveryArtifactStat.mtimeMs ||
            currentArtifactStat.dev !== recoveryArtifactStat.dev ||
            currentArtifactStat.ino !== recoveryArtifactStat.ino) {
          throw new RecoveryGateError(
            "mismatch",
            "Recovery backup artifact changed after initial validation",
          );
        }
        // Re-open and hash the operator-controlled encrypted artifact while
        // holding BEGIN IMMEDIATE. Replacement after the outer gate must not
        // authorize destructive SQL.
        validateRecoveryEvidence({
          evidence: recoveryEvidenceInput,
          provider: "sqlite",
          targetDatabaseId: databaseIdentity,
          expectedMigrations: expectedRecovery,
          manifest,
          backupArtifactPath: recoveryBackupPath,
          now: optionNow(opts.now),
        });
        // The gate was bound to the exact original pending set. Recompute
        // under BEGIN IMMEDIATE so no destructive SQL can use a stale plan.
        const currentPlan = computeApplyPlan(onDisk, loadSqliteLedger(raw));
        const currentExpected = deriveExpectedDestructiveSet(
          currentPlan.toApply,
          "sqlite",
          manifest,
        ).filter((candidate) => {
          if (provisioningTarget === null ||
              candidate.filename > provisioningTarget) return true;
          return !recoveryEntry(manifest, candidate).freshInstallExempt;
        });
        const expectedNow = expectedRecovery.filter(
          (candidate) => !recoveryAppliedByThisRun.has(candidate.filename),
        );
        if (expectedSetDigest(currentExpected) !==
            expectedSetDigest(expectedNow)) {
          throw new RecoveryGateError(
            "mismatch",
            "Pending recovery migration set changed after evidence validation",
          );
        }
        captureSqlitePreState(
          raw,
          manifest,
          recoveryMigration,
          expectedRecovery,
          databaseIdentity,
          recoveryEvidence,
          recoveryReportDir,
          optionNow(opts.now),
          log,
        );
      }
      raw.exec(mig.body);
      insertLedger.run(mig.filename, mig.sha256, appliedBy);
      return true;
    });
    let didApply: boolean;
    try {
      didApply = applyTx.immediate() as boolean;
    } catch (err) {
      log(`  ${mig.filename} FAILED: ${(err as Error).message}`);
      throw err;
    }
    if (!didApply) {
      log(`  ${mig.filename} already applied by a concurrent process — skipping.`);
      continue;
    }
    log(`  ${mig.filename} OK`);
    applied.push(mig.filename);
    if (expectedRecovery.some((candidate) => candidate.filename === mig.filename)) {
      recoveryAppliedByThisRun.add(mig.filename);
    }
  }
  // Provisioning (if that is what this run was) is complete once every
  // on-disk file is in the ledger — retire the marker so the next
  // forward-only migration to ship faces the approver gate as an upgrade.
  clearProvisioningMarkerIfComplete(raw, onDisk.map((m) => m.filename));
  return { applied };
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  // Import lazily so merely loading this module (e.g. from the boot path or
  // tests) never touches the filesystem.
  const { rawSqliteHandle, resolveSqlitePath } = await import("../server/db.sqlite");
  console.log(`Database: ${resolveSqlitePath()}`);
  runSqliteMigrations(rawSqliteHandle(), { dryRun });
}

const isMain = process.argv[1] && process.argv[1].endsWith("sqlite-migrate.ts");
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(
      err instanceof RecoveryGateError || err instanceof MigrationRunnerError
        ? err.exitCode
        : 1,
    );
  });
}
