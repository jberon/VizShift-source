import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import BetterSqlite3 from "better-sqlite3";
import {
  readSqliteDatabaseIdentity,
  MigrationRunnerError,
  runSqliteMigrations,
  type RunnerOptions,
} from "./sqlite-migrate";
import {
  RecoveryGateError,
  loadRecoveryManifest,
  preStateReportSchema,
  recoveryRequestSchema,
} from "./migration-recovery";

/**
 * Forward-only gate semantics against the REAL migrations/sqlite set.
 * 0011_chat_owner_required.sql is policy-listed forward-only; the current
 * tail, 0012_drop_scheduled_conversions.sql, is an ORDINARY migration
 * (its MSSQL twin 0059 ships a .down.sql; the dropped rows were inert) —
 * so the upgrade scenarios below rewind BOTH and expect 0011 to face the
 * approver gate while 0012 rides along without one:
 *
 *   - virgin database: the full set applies with NO approver, the forward-
 *     only file is stamped 'fresh-install', and the installation-in-progress
 *     marker is retired afterwards
 *   - resuming an interrupted first install (marker still present) keeps
 *     the exemption — a crashed provisioning never demands an approver
 *   - a genuine upgrade (application tables exist, no marker) refuses the
 *     forward-only file without MIGRATION_FORWARD_ONLY_APPROVER (exit 7)
 *     and applies + stamps the approver when it is set
 *
 * Complements server/db/sqliteMultiprocess.integration.test.ts, which proves
 * the two-process first-boot race end-to-end through the real boot path.
 */

const FO_FILE = "0011_chat_owner_required.sql";
// Newest on-disk migration. The rewind fixture below must un-apply the exact
// tail of the set: rewinding only 0011 while 0012 stays in the ledger makes
// the runner (correctly) refuse with BACK-DATED exit 3 before any gate under
// test is reached — which is how this suite broke, silently unnoticed, when
// 0012 landed. The fixture-guard test keeps that failure loud and specific.
const ORDINARY_TAIL = "0017_retention_purge_conversion_guard.sql";
const ORDINARY_FILES_AFTER_FORWARD_ONLY = [
  "0012_drop_scheduled_conversions.sql",
  "0013_conversion_job_attempt_generation.sql",
  "0014_tool_state_revision.sql",
  "0015_retention_purge_ledger.sql",
  "0016_retention_purge_ledger_hardening.sql",
  ORDINARY_TAIL,
] as const;

let tmp: string;
let raws: BetterSqlite3.Database[];
let savedApprover: string | undefined;

function openDb(name: string): BetterSqlite3.Database {
  const raw = new BetterSqlite3(join(tmp, name));
  // Mirror the boot-path pragmas that matter to migrations: 0011's DELETE
  // relies on ON DELETE CASCADE, which needs foreign_keys=ON.
  raw.pragma("journal_mode = WAL");
  raw.pragma("foreign_keys = ON");
  raw.pragma("busy_timeout = 5000");
  raws.push(raw);
  return raw;
}

const silent = (): void => {};

function run(
  raw: BetterSqlite3.Database,
  options: RunnerOptions = {},
): { applied: string[] } {
  return runSqliteMigrations(raw, { log: silent, ...options });
}

function recoveryOptions(
  raw: BetterSqlite3.Database,
  filenames: string[] = [FO_FILE, "0012_drop_scheduled_conversions.sql"],
): RunnerOptions {
  const identity = readSqliteDatabaseIdentity(raw);
  if (!identity) throw new Error("fixture database has no identity");
  const now = new Date();
  const artifactPath = join(tmp, "backup.enc");
  const artifact = Buffer.from("encrypted sqlite backup fixture");
  writeFileSync(artifactPath, artifact, { mode: 0o600 });
  utimesSync(artifactPath, now, now);
  const manifest = loadRecoveryManifest();
  const migrations = filenames.map((filename) => {
    const entry = manifest.migrations.find(
      (candidate) => candidate.provider === "sqlite" && candidate.filename === filename,
    );
    if (!entry) throw new Error(`missing fixture manifest entry ${filename}`);
    return { filename, sha256: entry.sha256 };
  });
  const sha256 = createHash("sha256").update(artifact).digest("hex");
  const evidencePath = join(tmp, "evidence.json");
  writeFileSync(evidencePath, JSON.stringify({
    schemaVersion: 3,
    provider: "sqlite",
    targetDatabaseId: identity,
    migrations,
    issuedAt: new Date(now.getTime() - 60_000).toISOString(),
    backup: {
      id: "backup-test",
      artifactFilename: "backup.enc",
      sha256,
      bytes: artifact.length,
      snapshotCreatedAt: new Date(now.getTime() - 120_000).toISOString(),
      artifactMtime: now.toISOString(),
      integrityVerifiedAt: new Date(now.getTime() - 110_000).toISOString(),
      integrityOutcome: "passed",
      encryption: {
        status: "encrypted",
        kind: "sqlite-aes-256-gcm-container",
        containerVersion: 1,
        authenticated: true,
        method: "aes-256-gcm",
        keyReference: "test-key",
        plaintextSha256: "a".repeat(64),
        databaseIdentity: identity,
        containerCreatedAt: new Date(now.getTime() - 120_000).toISOString(),
      },
    },
    restoreDrill: {
      id: "restore-test",
      targetDatabaseId: identity,
      backupSha256: sha256,
      environment: "isolated-test",
      verifier: "test-operator",
      startedAt: new Date(now.getTime() - 100_000).toISOString(),
      completedAt: new Date(now.getTime() - 90_000).toISOString(),
      expiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
      outcome: "passed",
      integrityOutcome: "passed",
      measuredRestoreMs: 10_000,
    },
  }), { mode: 0o600 });
  return {
    evidencePath,
    backupPath: artifactPath,
    reportDir: tmp,
    now,
    destructiveApprover: "Destructive Approver CAB-D-001",
  };
}

function ledgerRow(
  raw: BetterSqlite3.Database,
  filename: string,
): { filename: string; applied_by: string } | undefined {
  return raw
    .prepare(
      "SELECT filename, applied_by FROM __schema_migrations WHERE filename = ?",
    )
    .get(filename) as { filename: string; applied_by: string } | undefined;
}

function markerRows(raw: BetterSqlite3.Database): Array<{ key: string; value: string }> {
  return raw.prepare("SELECT key, value FROM __install_state").all() as Array<{
    key: string;
    value: string;
  }>;
}

function approvalRows(raw: BetterSqlite3.Database): Array<Record<string, unknown>> {
  return raw.prepare(
    "SELECT * FROM __migration_recovery_approvals ORDER BY filename",
  ).all() as Array<Record<string, unknown>>;
}

/** Rewinds a fully-provisioned DB to "0011 + 0012 pending" (the full tail
 *  after 0010): ledger rows removed, 0011's trigger pair dropped so it can
 *  genuinely re-apply, and 0012 re-applies as-is (DROP TABLE IF EXISTS is
 *  idempotent). Rewinding anything less than the whole tail trips the
 *  back-dated gate (exit 3) instead of the gates under test. */
function rewindForwardOnly(raw: BetterSqlite3.Database): void {
  raw.exec(`
    DROP TRIGGER IF EXISTS retention_guard_purged_conversion_update;
    DROP TRIGGER IF EXISTS retention_guard_conversion_marker_update;
    DROP TRIGGER IF EXISTS retention_guard_pbix_paths_insert;
    DROP TRIGGER IF EXISTS retention_guard_pbix_paths_update;
    DROP TRIGGER IF EXISTS retention_guard_fidelity_job_paths_insert;
    DROP TRIGGER IF EXISTS retention_guard_fidelity_job_paths_update;
    DROP TRIGGER IF EXISTS retention_guard_visual_baseline_paths_insert;
    DROP TRIGGER IF EXISTS retention_guard_visual_baseline_paths_update;
    DROP TRIGGER IF EXISTS retention_guard_fidelity_page_paths_insert;
    DROP TRIGGER IF EXISTS retention_guard_fidelity_page_paths_update;
    DROP TRIGGER IF EXISTS retention_preserve_ledger_on_conversion_delete;
    DROP TABLE retention_purge_sweeps;
    DROP TABLE retention_purge_objects;
    DROP TABLE retention_purge_jobs;
    ALTER TABLE user_tool_state DROP COLUMN revision;
    ALTER TABLE conversion_jobs DROP COLUMN attempt_generation;
  `);
  raw.exec(`
    DELETE FROM __schema_migrations
    WHERE filename IN (
      '${FO_FILE}',
      ${ORDINARY_FILES_AFTER_FORWARD_ONLY.map((file) => `'${file}'`).join(", ")}
    );
    DROP TRIGGER IF EXISTS chat_conversations_owner_required_ins;
    DROP TRIGGER IF EXISTS chat_conversations_owner_required_upd;
    CREATE TABLE scheduled_conversions (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      source_file_name TEXT NOT NULL,
      source_file_size INTEGER NOT NULL,
      source_file_path TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'normal',
      department TEXT,
      submitted_by TEXT,
      scheduled_for TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'scheduled',
      created_at TEXT NOT NULL
    );
  `);
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "qs-sqlite-migrate-"));
  raws = [];
  savedApprover = process.env.MIGRATION_FORWARD_ONLY_APPROVER;
  delete process.env.MIGRATION_FORWARD_ONLY_APPROVER;
});

afterEach(() => {
  for (const raw of raws) raw.close();
  rmSync(tmp, { recursive: true, force: true });
  if (savedApprover === undefined) delete process.env.MIGRATION_FORWARD_ONLY_APPROVER;
  else process.env.MIGRATION_FORWARD_ONLY_APPROVER = savedApprover;
  vi.restoreAllMocks();
});

describe("sqlite-migrate forward-only gate", () => {
  it("fixture guard: the on-disk migration tail is exactly what this suite rewinds", () => {
    const files = readdirSync(join(process.cwd(), "migrations", "sqlite"))
      .filter((f) => /^\d{4}_.*\.sql$/.test(f))
      .sort();
    expect(
      files[files.length - 1],
      `A migration newer than ${ORDINARY_TAIL} landed. Update this suite: ` +
        `extend rewindForwardOnly() to also un-apply the new file (ledger row ` +
        `+ any object undo it needs), bump ORDINARY_TAIL, and update the ` +
        `applied-set expectations below — otherwise the upgrade tests die on ` +
        `a misleading back-dated exit 3.`,
    ).toBe(ORDINARY_TAIL);
  });

  it(
    "virgin database: applies the full set without an approver and retires the marker",
    () => {
      const raw = openDb("fresh.db");
      const { applied } = run(raw);
      expect(applied).toContain(FO_FILE);
      expect(ledgerRow(raw, FO_FILE)?.applied_by).toBe("fresh-install");
      // Provisioning ended → future forward-only migrations are upgrades.
      expect(markerRows(raw).filter((row) =>
        row.key === "initial_provisioning_target")).toHaveLength(0);
      expect(readSqliteDatabaseIdentity(raw)).toMatch(/^sqlite:/);
      expect(approvalRows(raw)).toHaveLength(0);
      // Second run is a clean no-op.
      expect(run(raw).applied).toHaveLength(0);
    },
    60_000,
  );

  it(
    "resumes an interrupted first install (marker present) without an approver",
    () => {
      const raw = openDb("resume.db");
      run(raw);
      rewindForwardOnly(raw);
      // Recreate the state of a first install that died before finishing:
      // installation-in-progress marker present, forward-only file pending.
      raw
        .prepare("INSERT INTO __install_state (key, value) VALUES (?, ?)")
        .run("initial_provisioning_target", FO_FILE);
      const { applied } = run(
        raw,
        recoveryOptions(raw, ["0012_drop_scheduled_conversions.sql"]),
      );
      expect(applied).toEqual([FO_FILE, ...ORDINARY_FILES_AFTER_FORWARD_ONLY]);
      expect(ledgerRow(raw, FO_FILE)?.applied_by).toBe("fresh-install");
      // 0012 arrived after the recorded provisioning target and is not
      // forward-only — it applies as a plain migration.
      expect(ledgerRow(raw, ORDINARY_TAIL)?.applied_by).toBe("runner");
      expect(approvalRows(raw).map((row) => row.filename)).toEqual([
        "0012_drop_scheduled_conversions.sql",
      ]);
      // Completion retires the marker.
      expect(markerRows(raw).filter((row) =>
        row.key === "initial_provisioning_target")).toHaveLength(0);
    },
    60_000,
  );

  it(
    "genuine upgrade: refuses the forward-only file without an approver (exit 7)",
    () => {
      const raw = openDb("upgrade-refuse.db");
      run(raw);
      rewindForwardOnly(raw); // tables exist, no marker → existing installation
      const recovery = recoveryOptions(raw);
      const exit = vi.spyOn(process, "exit");
      expect(() => run(raw, recovery)).toThrowError(
        expect.objectContaining({ exitCode: 7, name: "MigrationRunnerError" }),
      );
      expect(exit).not.toHaveBeenCalled();
      expect(ledgerRow(raw, FO_FILE)).toBeUndefined(); // nothing was applied
      expect(ledgerRow(raw, ORDINARY_TAIL)).toBeUndefined(); // refusal is all-or-nothing
    },
    60_000,
  );

  it(
    "genuine upgrade: applies with a named approver and stamps it in the ledger",
    () => {
      const raw = openDb("upgrade-approved.db");
      run(raw);
      rewindForwardOnly(raw);
      const recovery = recoveryOptions(raw);
      delete recovery.reportDir; // exercise the evidence-adjacent default
      process.env.MIGRATION_FORWARD_ONLY_APPROVER = "Test Approver CAB-000";
      const { applied } = run(raw, recovery);
      expect(applied).toEqual([FO_FILE, ...ORDINARY_FILES_AFTER_FORWARD_ONLY]);
      expect(ledgerRow(raw, FO_FILE)?.applied_by).toBe(
        "forward-only:Test Approver CAB-000",
      );
      // The ordinary tail never inherits the approver stamp.
      expect(ledgerRow(raw, ORDINARY_TAIL)?.applied_by).toBe("runner");
      expect(approvalRows(raw).map((row) => row.filename)).toEqual([
        FO_FILE,
        "0012_drop_scheduled_conversions.sql",
      ]);
      const reportDir = join(tmp, "migration-recovery-reports");
      const reports = readdirSync(reportDir).filter((name) => name.endsWith(".json"));
      expect(reports).toHaveLength(2);
      expect(new Set(reports).size).toBe(2);
      for (const report of reports) {
        const path = join(reportDir, report);
        const parsed = preStateReportSchema.parse(
          JSON.parse(readFileSync(path, "utf8")),
        );
        expect(parsed.provider).toBe("sqlite");
        expect(parsed.schemaVersion).toBe(2);
        expect(parsed.expectedMigrations.map((migration) => migration.filename))
          .toEqual([FO_FILE, "0012_drop_scheduled_conversions.sql"]);
        expect(statSync(path).mode & 0o777).toBe(0o600);
      }
      // Replaying the exact same approved proof is idempotent.
      rewindForwardOnly(raw);
      expect(run(raw, recovery).applied).toEqual([
        FO_FILE,
        ...ORDINARY_FILES_AFTER_FORWARD_ONLY,
      ]);
      expect(approvalRows(raw)).toHaveLength(2);
    },
    60_000,
  );
});

describe("sqlite-migrate recovery integration", () => {
  it("does not accept valid evidence as destructive approval", () => {
    const raw = openDb("missing-destructive-approver.db");
    run(raw);
    rewindForwardOnly(raw);
    const options = recoveryOptions(raw);
    delete options.destructiveApprover;
    options.env = {};
    expect(() => run(raw, options)).toThrowError(
      expect.objectContaining({ exitCode: 7, name: "MigrationRunnerError" }),
    );
    expect(ledgerRow(raw, FO_FILE)).toBeUndefined();
    expect(approvalRows(raw)).toHaveLength(0);
  }, 60_000);

  it("rejects an old authenticated snapshot even when copied artifact mtime is current", () => {
    const raw = openDb("stale-authenticated-snapshot.db");
    run(raw);
    rewindForwardOnly(raw);
    const options = recoveryOptions(raw);
    const evidence = JSON.parse(readFileSync(options.evidencePath!, "utf8"));
    const old = new Date(options.now!.getTime() - 8 * 24 * 60 * 60 * 1_000)
      .toISOString();
    evidence.backup.snapshotCreatedAt = old;
    evidence.backup.encryption.containerCreatedAt = old;
    writeFileSync(options.evidencePath!, JSON.stringify(evidence), { mode: 0o600 });
    expect(() => run(raw, options)).toThrowError(
      expect.objectContaining({ reason: "stale" }),
    );
    expect(ledgerRow(raw, FO_FILE)).toBeUndefined();
  }, 60_000);

  it("does not accept destructive approval as recovery evidence", () => {
    const raw = openDb("approval-without-evidence.db");
    run(raw);
    rewindForwardOnly(raw);
    expect(() => run(raw, {
      destructiveApprover: "Approver CAB-D-002",
      env: {},
    })).toThrowError(expect.objectContaining({ reason: "missing" }));
    expect(ledgerRow(raw, FO_FILE)).toBeUndefined();
    expect(approvalRows(raw)).toHaveLength(0);
  }, 60_000);

  it("requires destructive approval for ordinary 0012 without a forward approver", () => {
    const raw = openDb("drop-destructive-approval.db");
    run(raw);
    rewindForwardOnly(raw);
    const manifest = loadRecoveryManifest();
    const forward = manifest.migrations.find((candidate) =>
      candidate.provider === "sqlite" && candidate.filename === FO_FILE)!;
    raw.prepare(
      "INSERT INTO __schema_migrations (filename, sha256, applied_by) VALUES (?, ?, ?)",
    ).run(FO_FILE, forward.sha256, "fixture");
    const options = recoveryOptions(raw, ["0012_drop_scheduled_conversions.sql"]);
    delete options.destructiveApprover;
    options.env = {};
    expect(() => run(raw, options)).toThrowError(
      expect.objectContaining({ exitCode: 7 }),
    );
    expect(ledgerRow(raw, "0012_drop_scheduled_conversions.sql")).toBeUndefined();
  }, 60_000);

  it("fails with exit 8 before migration SQL when approval metadata cannot be written", () => {
    const raw = openDb("approval-write-failure.db");
    run(raw);
    rewindForwardOnly(raw);
    raw.exec(`
      CREATE TRIGGER fail_destructive_approval
      BEFORE INSERT ON __migration_recovery_approvals
      BEGIN
        SELECT RAISE(ABORT, 'fixture approval failure');
      END;
    `);
    const options = recoveryOptions(raw);
    options.env = {
      MIGRATION_FORWARD_ONLY_APPROVER: "Forward Approver CAB-F-001",
    };
    expect(() => run(raw, options)).toThrowError(
      expect.objectContaining({ exitCode: 8, name: "MigrationRunnerError" }),
    );
    expect(ledgerRow(raw, FO_FILE)).toBeUndefined();
    expect(raw.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='scheduled_conversions'",
    ).get()).toBeTruthy();
  }, 60_000);

  it("establishes a legacy identity but still refuses missing proof before SQL", () => {
    const raw = openDb("legacy.db");
    run(raw);
    rewindForwardOnly(raw);
    raw.prepare("DELETE FROM __install_state WHERE key = ?")
      .run("database_identity_v1");
    process.env.MIGRATION_FORWARD_ONLY_APPROVER = "Test Approver CAB-001";
    const requestPath = join(tmp, "recovery-request.json");

    let thrown: unknown;
    try {
      run(raw, { requestPath });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(RecoveryGateError);
    expect((thrown as RecoveryGateError).reason).toBe("missing");
    const request = recoveryRequestSchema.parse(
      JSON.parse(readFileSync(requestPath, "utf8")),
    );
    expect(request.targetDatabaseId).toBe(readSqliteDatabaseIdentity(raw));
    expect(request.migrations.map((migration) => migration.filename)).toEqual([
      FO_FILE,
      "0012_drop_scheduled_conversions.sql",
    ]);
    expect(statSync(requestPath).mode & 0o777).toBe(0o600);
    expect(readSqliteDatabaseIdentity(raw)).toMatch(/^sqlite:/);
    expect(ledgerRow(raw, FO_FILE)).toBeUndefined();
    expect(raw.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='scheduled_conversions'",
    ).get()).toBeTruthy();
  }, 60_000);

  it("preserves the durable identity in a backup copy", () => {
    const raw = openDb("identity-source.db");
    run(raw);
    const identity = readSqliteDatabaseIdentity(raw);
    raw.pragma("wal_checkpoint(TRUNCATE)");
    const restoredPath = join(tmp, "identity-restored.db");
    copyFileSync(join(tmp, "identity-source.db"), restoredPath);
    const restored = new BetterSqlite3(restoredPath);
    raws.push(restored);
    expect(readSqliteDatabaseIdentity(restored)).toBe(identity);
  }, 60_000);

  it("dry-run reports recovery work without gating or mutating identity", () => {
    const raw = openDb("dry-run.db");
    run(raw);
    rewindForwardOnly(raw);
    raw.prepare("DELETE FROM __install_state WHERE key = ?")
      .run("database_identity_v1");
    const lines: string[] = [];
    expect(() => runSqliteMigrations(raw, {
      dryRun: true,
      log: (line) => lines.push(line),
    })).not.toThrow();
    expect(lines.join("\n")).toContain("Recovery proof would be required");
    expect(raw.prepare(
      "SELECT value FROM __install_state WHERE key = 'database_identity_v1'",
    ).get()).toBeUndefined();
    expect(ledgerRow(raw, FO_FILE)).toBeUndefined();
  }, 60_000);

  it("gates the ordinary 0012 DROP independently of forward-only policy", () => {
    const raw = openDb("drop-only.db");
    run(raw);
    rewindForwardOnly(raw);
    const manifest = loadRecoveryManifest();
    const entry = manifest.migrations.find(
      (candidate) => candidate.provider === "sqlite" &&
        candidate.filename === FO_FILE,
    )!;
    raw.prepare(
      "INSERT INTO __schema_migrations (filename, sha256, applied_by) VALUES (?, ?, ?)",
    ).run(FO_FILE, entry.sha256, "fixture");
    expect(() => run(raw)).toThrowError(
      expect.objectContaining({ reason: "missing" }),
    );
    expect(raw.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='scheduled_conversions'",
    ).get()).toBeTruthy();
  }, 60_000);

  it("rolls back before migration SQL when the prestate report cannot be written", () => {
    const raw = openDb("prestate-fail.db");
    run(raw);
    rewindForwardOnly(raw);
    process.env.MIGRATION_FORWARD_ONLY_APPROVER = "Test Approver CAB-002";
    const options = recoveryOptions(raw);
    options.reportDir = join(tmp, "not-a-directory");
    writeFileSync(options.reportDir, "occupied");
    expect(() => run(raw, options)).toThrowError(
      expect.objectContaining({ reason: "prestate" }),
    );
    expect(ledgerRow(raw, FO_FILE)).toBeUndefined();
    expect(raw.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='scheduled_conversions'",
    ).get()).toBeTruthy();
  }, 60_000);

  it.each([
    ["malformed", (options: RunnerOptions) => {
      writeFileSync(options.evidencePath!, "{not-json");
    }],
    ["stale", (options: RunnerOptions) => {
      const evidence = JSON.parse(readFileSync(options.evidencePath!, "utf8"));
      evidence.issuedAt = "2000-01-01T00:00:00.000Z";
      writeFileSync(options.evidencePath!, JSON.stringify(evidence));
    }],
    ["wrong target", (options: RunnerOptions) => {
      const evidence = JSON.parse(readFileSync(options.evidencePath!, "utf8"));
      evidence.targetDatabaseId = "sqlite:00000000-0000-4000-8000-000000000000";
      writeFileSync(options.evidencePath!, JSON.stringify(evidence));
    }],
    ["wrong exact set", (options: RunnerOptions) => {
      const evidence = JSON.parse(readFileSync(options.evidencePath!, "utf8"));
      evidence.migrations = evidence.migrations.slice(1);
      writeFileSync(options.evidencePath!, JSON.stringify(evidence));
    }],
    ["artifact mismatch", (options: RunnerOptions) => {
      const bytes = readFileSync(options.backupPath!);
      writeFileSync(options.backupPath!, Buffer.alloc(bytes.length, 1));
    }],
  ])("%s evidence blocks destructive SQL", (_label, damage) => {
    const raw = openDb(`invalid-${_label.replaceAll(" ", "-")}.db`);
    run(raw);
    rewindForwardOnly(raw);
    process.env.MIGRATION_FORWARD_ONLY_APPROVER = "Test Approver CAB-003";
    const options = recoveryOptions(raw);
    damage(options);
    expect(() => run(raw, options)).toThrowError(RecoveryGateError);
    expect(ledgerRow(raw, FO_FILE)).toBeUndefined();
    expect(raw.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='scheduled_conversions'",
    ).get()).toBeTruthy();
  }, 60_000);
});
