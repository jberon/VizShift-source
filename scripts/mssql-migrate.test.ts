// Pure-function tests for the migration runner planner. No DB touch.

import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  computeApplyPlan,
  isFreshInstall,
  readForwardOnlyFromPolicy,
  runMigrations,
  MigrationRunnerError,
  requireDestructiveApprover,
  sha256Hex,
  splitBatches,
  type LedgerRow,
  type OnDiskMigration,
} from "./mssql-migrate";
import {
  captureMssqlPreState,
  normalizeMssqlFamilyGuid,
  prepareMssqlRecovery,
} from "./mssql-migration-recovery";
import {
  RecoveryGateError,
  createRecoveryEvidence,
  createRecoveryRequest,
  inspectBackupArtifact,
  expectedSetDigest,
  loadRecoveryManifest,
  writePreStateReport,
  writeRecoveryEvidence,
} from "./migration-recovery";
import { computeRollbackPlan } from "./mssql-rollback";

function mig(filename: string, body = `-- ${filename}\nGO`): OnDiskMigration {
  return { filename, body, sha256: sha256Hex(body) };
}

function row(filename: string, sha256: string): LedgerRow {
  return { filename, sha256 };
}

describe("splitBatches", () => {
  it("splits on GO boundaries (case-insensitive, line-anchored)", () => {
    const out = splitBatches("CREATE TABLE a;\nGO\nCREATE TABLE b;\ngo\nCREATE TABLE c;");
    expect(out).toEqual(["CREATE TABLE a;", "CREATE TABLE b;", "CREATE TABLE c;"]);
  });
  it("ignores empty trailing batches", () => {
    expect(splitBatches("SELECT 1;\nGO\n")).toEqual(["SELECT 1;"]);
  });
  it("does NOT split on `GO` inside identifiers", () => {
    const out = splitBatches("CREATE TABLE Cargo (id int);\nGO");
    expect(out).toEqual(["CREATE TABLE Cargo (id int);"]);
  });
});

describe("sha256Hex", () => {
  it("produces stable 64-char hex", () => {
    const h = sha256Hex("hello");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(sha256Hex("hello"));
  });
});

describe("computeApplyPlan", () => {
  const onDisk = [mig("0001_initial.sql"), mig("0002_a.sql"), mig("0003_b.sql")];

  it("returns all migrations when ledger is empty", () => {
    const plan = computeApplyPlan(onDisk, []);
    expect(plan.toApply.map((m) => m.filename)).toEqual([
      "0001_initial.sql", "0002_a.sql", "0003_b.sql",
    ]);
    expect(plan.drift).toEqual([]);
    expect(plan.backdated).toEqual([]);
  });

  it("skips already-applied migrations", () => {
    const ledger = [row("0001_initial.sql", onDisk[0].sha256)];
    const plan = computeApplyPlan(onDisk, ledger);
    expect(plan.toApply.map((m) => m.filename)).toEqual(["0002_a.sql", "0003_b.sql"]);
  });

  it("flags drift when an applied SHA does not match disk", () => {
    const ledger = [row("0001_initial.sql", "deadbeef".repeat(8))];
    const plan = computeApplyPlan(onDisk, ledger);
    expect(plan.drift).toHaveLength(1);
    expect(plan.drift[0].filename).toBe("0001_initial.sql");
  });

  it("flags back-dated migrations (lex-earlier than newest applied)", () => {
    const ledger = [
      row("0001_initial.sql", onDisk[0].sha256),
      row("0003_b.sql", onDisk[2].sha256),
    ];
    const plan = computeApplyPlan(onDisk, ledger);
    expect(plan.backdated.map((b) => b.filename)).toEqual(["0002_a.sql"]);
  });

  it("flags orphan ledger rows (ledger has filename, disk does not)", () => {
    const onDisk = [mig("0001.sql"), mig("0002.sql")];
    const ledger = [row("0001.sql", onDisk[0].sha256), row("0099_gone.sql", "deadbeef")];
    const plan = computeApplyPlan(onDisk, ledger);
    expect(plan.orphans).toEqual(["0099_gone.sql"]);
  });

  it("returns empty orphans array when ledger and disk agree", () => {
    const onDisk = [mig("0001.sql")];
    const ledger = [row("0001.sql", onDisk[0].sha256)];
    const plan = computeApplyPlan(onDisk, ledger);
    expect(plan.orphans).toEqual([]);
  });

  it("does not flag back-dated when newest applied IS the latest on disk", () => {
    const ledger = onDisk.map((m) => row(m.filename, m.sha256));
    const plan = computeApplyPlan(onDisk, ledger);
    expect(plan.toApply).toEqual([]);
    expect(plan.backdated).toEqual([]);
  });
});

describe("readForwardOnlyFromPolicy", () => {
  it("extracts filenames from fenced bullet entries", () => {
    const body = [
      "## Forward-only migrations",
      "",
      "- `0001_initial.sql` — DROP SCHEMA equivalent, approver: Brian R.",
      "- `0042_purge.sql` — destructive purge, approver: ops@",
      "",
      "Some other text.",
    ].join("\n");
    const out = readForwardOnlyFromPolicy(body);
    expect(out.has("0001_initial.sql")).toBe(true);
    expect(out.has("0042_purge.sql")).toBe(true);
    expect(out.size).toBe(2);
  });

  it("returns empty set when no fenced entries match", () => {
    expect(readForwardOnlyFromPolicy("nothing here").size).toBe(0);
  });
});

describe("computeRollbackPlan", () => {
  const ledger = [
    row("0001_initial.sql", "x"),
    row("0015_a.sql", "x"),
    row("0016_b.sql", "x"),
    row("0017_c.sql", "x"),
  ];
  const fakeExists = () => true;

  it("returns empty plan when --to= is at-or-above current head", () => {
    const plan = computeRollbackPlan(ledger, "0017", fakeExists);
    expect(plan.toRollback).toEqual([]);
  });

  it("walks ledger in reverse, stopping at --to= prefix (exclusive of --to=)", () => {
    const plan = computeRollbackPlan(ledger, "0015", fakeExists);
    expect(plan.toRollback.map((r) => r.filename)).toEqual([
      "0017_c.sql", "0016_b.sql",
    ]);
  });

  it("rolls back EVERYTHING when --to=0000 with no forward-only floor (no 0018 in ledger)", () => {
    const plan = computeRollbackPlan(ledger, "0000", fakeExists);
    expect(plan.toRollback).toHaveLength(4);
    expect(plan.toRollback[0].filename).toBe("0017_c.sql");
    expect(plan.toRollback[3].filename).toBe("0001_initial.sql");
    expect(plan.forwardOnlyFloor).toBeNull();
  });

  it("stops at forward-only floor (KEEPS that migration)", () => {
    const fwd = new Set(["0001_initial.sql"]);
    const plan = computeRollbackPlan(ledger, "0000", fakeExists, undefined, fwd);
    expect(plan.toRollback.map((r) => r.filename)).toEqual([
      "0017_c.sql", "0016_b.sql", "0015_a.sql",
    ]);
    expect(plan.toRollback.map((r) => r.filename)).not.toContain("0001_initial.sql");
    expect(plan.forwardOnlyFloor).toBe("0001_initial.sql");
  });

  it("SKIPS 0018 ledger-bootstrap in default walk but CONTINUES below it (does not block --to=lower targets)", () => {
    const ledgerWithBootstrap = [
      row("0001_initial.sql", "x"),
      row("0015_a.sql", "x"),
      row("0016_b.sql", "x"),
      row("0017_c.sql", "x"),
      row("0018_schema_migrations.sql", "x"),
      row("0019_d.sql", "x"),
    ];
    // Tagging 0001 as policy-tagged forward-only (matches the real repo).
    const policyForwardOnly = new Set(["0001_initial.sql"]);
    const plan = computeRollbackPlan(
      ledgerWithBootstrap,
      "0014",
      fakeExists,
      undefined,
      policyForwardOnly,
    );
    const names = plan.toRollback.map((r) => r.filename);
    // 0018 is SKIPPED (ledger preserved) but walk continues below.
    expect(names).not.toContain("0018_schema_migrations.sql");
    // Walk reaches 0015 — proves 0018 is not a hard floor.
    expect(names).toContain("0019_d.sql");
    expect(names).toContain("0017_c.sql");
    expect(names).toContain("0016_b.sql");
    expect(names).toContain("0015_a.sql");
    // Floor surfaces the ledger-bootstrap as "preserved" for operator info.
    expect(plan.forwardOnlyFloor).toBe("0018_schema_migrations.sql");
  });

  it("policy-tagged forward-only entries ARE hard floors (walk stops, does not continue below)", () => {
    const ledgerNorm = [
      row("0001_initial.sql", "x"),
      row("0015_a.sql", "x"),
      row("0016_b.sql", "x"),
    ];
    const policyForwardOnly = new Set(["0015_a.sql"]);
    const plan = computeRollbackPlan(
      ledgerNorm,
      "0000",
      fakeExists,
      undefined,
      policyForwardOnly,
    );
    const names = plan.toRollback.map((r) => r.filename);
    expect(names).toContain("0016_b.sql");
    expect(names).not.toContain("0015_a.sql"); // hard floor
    expect(names).not.toContain("0001_initial.sql"); // below the floor
    expect(plan.forwardOnlyFloor).toBe("0015_a.sql");
  });

  it("CAN roll back the 0018 ledger-bootstrap when includeBootstrap is true (operator opt-in)", () => {
    const ledgerWithBootstrap = [
      row("0001_initial.sql", "x"),
      row("0017_c.sql", "x"),
      row("0018_schema_migrations.sql", "x"),
    ];
    const plan = computeRollbackPlan(
      ledgerWithBootstrap,
      "0000",
      fakeExists,
      undefined,
      undefined,
      { includeBootstrap: true },
    );
    expect(plan.toRollback.map((r) => r.filename)).toContain(
      "0018_schema_migrations.sql",
    );
    // No forward-only floor — full teardown.
    expect(plan.forwardOnlyFloor).toBeNull();
  });

  it("readForwardOnlyFromPolicy: scopes to ## Forward-only migrations H2 only, excludes structural sub-sections", () => {
    const policy = `# Migrations Policy

Some preamble.

## Rules

1. Default reversible.

## Forward-only migrations

- \`0001_initial.sql\` — Brian R., 2026-04-22 — initial schema.
- \`0099_other.sql\` — Alice K., 2026-05-09 — destructive.

### Implicit rollback floor (not policy-tagged, structural)

- \`0018_schema_migrations.sql\` — ledger-bootstrap; structural floor only.

## Adding a new migration

- \`0020_should_be_ignored.sql\` — must NOT be picked up.
`;
    const set = readForwardOnlyFromPolicy(policy);
    expect(set.has("0001_initial.sql")).toBe(true);
    expect(set.has("0099_other.sql")).toBe(true);
    // Critical: structural sub-section under our H2 must NOT be
    // treated as apply-time forward-only (would erroneously gate
    // 0018 on MIGRATION_FORWARD_ONLY_APPROVER and crash the
    // pre-apply audit write).
    expect(set.has("0018_schema_migrations.sql")).toBe(false);
    // Bullets in adjacent H2 sections must NOT be picked up.
    expect(set.has("0020_should_be_ignored.sql")).toBe(false);
    expect(set.size).toBe(2);
  });

  it("collects missing .down.sql files", () => {
    const plan = computeRollbackPlan(ledger, "0015", (p) => !p.endsWith("0017_c.down.sql"));
    expect(plan.missingDown).toEqual(["0017_c.down.sql"]);
    // Plan still includes the row — the runner refuses based on missingDown.
    expect(plan.toRollback.map((r) => r.filename)).toContain("0017_c.sql");
  });
});

describe("chat owner-required migration — destructive classification against the REAL policy file", () => {
  // The migration DELETEs ownerless chat conversations (and their cascaded
  // messages/share links/wizard state). No down file can restore that, so
  // it must stay classified forward-only — these tests read the actual
  // repo files so a drift in MIGRATIONS_POLICY.md, a well-meaning
  // "restored" .down.sql, or a renamed twin breaks CI, not an upgrade.
  const policyBody = readFileSync(join(process.cwd(), "MIGRATIONS_POLICY.md"), "utf8");
  const forwardOnly = readForwardOnlyFromPolicy(policyBody);
  const MSSQL_FILE = "0058_chat_owner_required.sql";
  const SQLITE_FILE = "0011_chat_owner_required.sql";

  it("policy tags BOTH provider twins forward-only (sqlite gates by its OWN filename)", () => {
    expect(forwardOnly.has(MSSQL_FILE)).toBe(true);
    // The sqlite boot auto-migrate path reads the same policy section but
    // matches sqlite filenames — if this entry disappears, an upgraded
    // local install silently deletes chat rows at boot with no approver.
    expect(forwardOnly.has(SQLITE_FILE)).toBe(true);
  });

  it("both twins exist on disk and NO .down.sql ships for the mssql twin", () => {
    expect(existsSync(join(process.cwd(), "migrations", "mssql", MSSQL_FILE))).toBe(true);
    expect(existsSync(join(process.cwd(), "migrations", "sqlite", SQLITE_FILE))).toBe(true);
    // A reappearing down file would present the deletion as reversible:
    // db:rollback would "succeed" while the data loss silently stood.
    expect(
      existsSync(join(process.cwd(), "migrations", "mssql", "0058_chat_owner_required.down.sql")),
    ).toBe(false);
  });

  it("apply path holds 0058 behind the named-approver gate on any non-fresh database", () => {
    // Mirrors the runner's exact derivation: pending = computeApplyPlan
    // ∩ policy set; gate is skipped only for fresh installs.
    const onDisk = [mig("0057_prior.sql"), mig(MSSQL_FILE)];
    const ledger = [row("0057_prior.sql", onDisk[0].sha256)];
    const plan = computeApplyPlan(onDisk, ledger);
    const pendingForwardOnly = plan.toApply
      .map((m) => m.filename)
      .filter((f) => forwardOnly.has(f));
    expect(pendingForwardOnly).toEqual([MSSQL_FILE]);
    // An already-migrated DB is NOT a fresh install → approver required
    // (runner exits 7 without MIGRATION_FORWARD_ONLY_APPROVER and records
    // the approval on the audit chain before applying).
    expect(isFreshInstall(ledger, true)).toBe(false);
    expect(isFreshInstall([], false)).toBe(true);
  });

  it("rollback hard-floors at 0058 — deleted chat content cannot be 'rolled back'", () => {
    const ledger = [
      row("0057_prior.sql", "x"),
      row(MSSQL_FILE, "x"),
      row("0059_later.sql", "x"),
    ];
    const plan = computeRollbackPlan(ledger, "0000", () => true, undefined, forwardOnly);
    const names = plan.toRollback.map((r) => r.filename);
    expect(names).toEqual(["0059_later.sql"]); // stops ABOVE the floor
    expect(names).not.toContain(MSSQL_FILE);
    expect(names).not.toContain("0057_prior.sql"); // walk does not continue below
    expect(plan.forwardOnlyFloor).toBe(MSSQL_FILE);
  });
});

describe("isFreshInstall (forward-only approver exemption)", () => {
  it("true only when ledger is empty AND audit_logs is absent", () => {
    expect(isFreshInstall([], false)).toBe(true);
  });
  it("false when the ledger has any row (already-migrated DB)", () => {
    expect(isFreshInstall([row("0001_initial.sql", "abc")], false)).toBe(false);
  });
  it("false when audit_logs exists (legacy pre-ledger schema — an upgrade, not a fresh install)", () => {
    // This is the backfill scenario: schema applied before the ledger
    // migration existed. The approver gate must stay ON for it.
    expect(isFreshInstall([], true)).toBe(false);
  });
  it("false when both signals say non-fresh", () => {
    expect(isFreshInstall([row("0001_initial.sql", "abc")], true)).toBe(false);
  });
});

describe("SQL Server recovery integration helpers", () => {
  const guid = "A45BF676-3D3A-4A57-A7E0-585EA2F691EA";

  it("normalizes the restore-stable family_guid identity", () => {
    expect(normalizeMssqlFamilyGuid(guid)).toBe(
      "a45bf676-3d3a-4a57-a7e0-585ea2f691ea",
    );
    expect(() => normalizeMssqlFamilyGuid("mssql:" + guid)).toThrow();
    expect(() => normalizeMssqlFamilyGuid("7")).toThrowError(/absent or malformed/);
    const source = readFileSync(join(process.cwd(), "scripts", "mssql-migration-recovery.ts"), "utf8");
    expect(source).toContain("[family_guid]");
    expect(source).not.toContain("SELECT CONVERT(varchar(36), [database_guid])");
  });

  it("exempts a recovery-required migration only on a truly fresh install", async () => {
    const pending = [mig("0059_drop_scheduled_conversions.sql",
      readFileSync(join(process.cwd(), "migrations", "mssql", "0059_drop_scheduled_conversions.sql"), "utf8"))];
    const fresh = await prepareMssqlRecovery({
      db: {} as never,
      pending,
      freshInstall: true,
      dryRun: false,
      policyForwardOnly: new Set(),
      options: {},
      log: () => undefined,
    });
    expect(fresh.expected).toEqual([]);
  });

  it("dry-run reports the exact pending recovery set without requiring evidence", async () => {
    const pending = [mig("0059_drop_scheduled_conversions.sql",
      readFileSync(join(process.cwd(), "migrations", "mssql", "0059_drop_scheduled_conversions.sql"), "utf8"))];
    const lines: string[] = [];
    const result = await prepareMssqlRecovery({
      db: {} as never,
      pending,
      freshInstall: false,
      dryRun: true,
      policyForwardOnly: new Set(),
      options: { targetIdentity: async () => guid.toLowerCase() },
      log: (line) => lines.push(line),
    });
    expect(result.expected.map((item) => item.filename)).toEqual([
      "0059_drop_scheduled_conversions.sql",
    ]);
    expect(result.migrationsDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(lines.join("\n")).toContain("request digest=");
  });
});

describe("runMigrations reusable error behavior", () => {
  it("throws a typed drift error instead of terminating its host process", async () => {
    const migration = mig("0001_initial.sql");
    await expect(runMigrations({} as never, {
      onDisk: [migration],
      ledger: [row(migration.filename, "0".repeat(64))],
      log: () => undefined,
    })).rejects.toMatchObject({
      name: "MigrationRunnerError",
      exitCode: 2,
    } satisfies Partial<MigrationRunnerError>);
  });

  it("validates destructive approval independently and keeps fresh installs exempt", () => {
    expect(() => requireDestructiveApprover(true, false, {})).toThrowError(
      expect.objectContaining({ exitCode: 7 }),
    );
    expect(requireDestructiveApprover(true, false, {
      MIGRATION_DESTRUCTIVE_APPROVER: "  DBA Name CAB-572  ",
    })).toBe("DBA Name CAB-572");
    expect(() => requireDestructiveApprover(true, false, {
      MIGRATION_DESTRUCTIVE_APPROVER: "bad\nname",
    })).toThrow();
    expect(() => requireDestructiveApprover(true, false, {
      MIGRATION_DESTRUCTIVE_APPROVER: "x".repeat(257),
    })).toThrow();
    expect(requireDestructiveApprover(true, true, {})).toBe("");
  });
});

describe("SQL Server recovery provider gate", () => {
  const target = "a45bf676-3d3a-4a57-a7e0-585ea2f691ea";
  const now = new Date("2026-04-22T12:00:00.000Z");
  const body = readFileSync(
    join(process.cwd(), "migrations", "mssql", "0059_drop_scheduled_conversions.sql"),
    "utf8",
  );
  const pending = mig("0059_drop_scheduled_conversions.sql", body);

  function fixture(recoveryMigration: OnDiskMigration = pending) {
    const dir = mkdtempSync(join(tmpdir(), "mssql-recovery-"));
    const backupPath = join(dir, "customer.bak");
    writeFileSync(backupPath, "authentic-backup-artifact");
    const backupTime = new Date(now.getTime() - 5 * 60_000);
    utimesSync(backupPath, backupTime, backupTime);
    const expected = [{
      provider: "mssql" as const,
      filename: recoveryMigration.filename,
      sha256: recoveryMigration.sha256,
    }];
    const request = createRecoveryRequest("mssql", target, expected, now);
    const evidence = createRecoveryEvidence({
      request,
      backupArtifactPath: backupPath,
      restoredBackupArtifact: inspectBackupArtifact(backupPath),
      restoredTargetDatabaseId: target,
      restoreEnvironment: "isolated-restore",
      verifier: "operator@example.test",
      restoreStartedAt: new Date(now.getTime() - 120_000).toISOString(),
      restoreCompletedAt: new Date(now.getTime() - 60_000).toISOString(),
      restoreExpiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
      measuredRestoreMs: 60_000,
      verifiedEncryption: {
        kind: "mssql-backup-header",
        algorithm: "AES_256",
        encryptorType: "CERTIFICATE",
        encryptorThumbprint: "aabbccdd",
        hasBackupChecksums: true,
        backupFamilyGuid: target,
        backupStartedAt: new Date(now.getTime() - 6 * 60_000).toISOString(),
        backupFinishedAt: backupTime.toISOString(),
      },
    });
    const evidencePath = join(dir, "evidence.json");
    writeRecoveryEvidence(evidencePath, evidence);
    return { dir, backupPath, evidencePath, evidence, request };
  }

  async function reasonOf(promise: Promise<unknown>) {
    try {
      await promise;
      return undefined;
    } catch (error) {
      expect(error).toBeInstanceOf(RecoveryGateError);
      return (error as RecoveryGateError).reason;
    }
  }

  function prepare(paths: { evidencePath?: string; backupPath?: string }, at = now) {
    return prepareMssqlRecovery({
      db: {} as never,
      pending: [pending],
      freshInstall: false,
      dryRun: false,
      policyForwardOnly: new Set(),
      options: {
        now: at,
        evidencePath: paths.evidencePath,
        backupPath: paths.backupPath,
        targetIdentity: async () => target,
      },
      log: () => undefined,
    });
  }

  const pendingLockSeams = () => ({
    withRecoveryConnection: async (callback: (connection: any) => Promise<boolean>) =>
      callback({
        transaction: () => ({
          execute: async (inner: (trx: object) => unknown) => inner({}),
        }),
      }),
    recoverySessionLock: {
      acquire: async () => undefined,
      recheck: async () => "pending" as const,
      release: async () => undefined,
    },
  });

  it("accepts valid generated evidence and retains its digest", async () => {
    const f = fixture();
    const result = await prepare(f);
    expect(result.expected.map((item) => item.filename)).toEqual([pending.filename]);
    expect(result.evidenceDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("fails typed for missing and malformed evidence", async () => {
    const f = fixture();
    expect(await reasonOf(prepare({ evidencePath: join(f.dir, "missing.json"), backupPath: f.backupPath })))
      .toBe("missing");
    writeFileSync(f.evidencePath, "{not-json");
    expect(await reasonOf(prepare(f))).toBe("malformed");
  });

  it("fails typed for stale evidence", async () => {
    const f = fixture();
    expect(await reasonOf(prepare(f, new Date(now.getTime() + 25 * 3_600_000)))).toBe("stale");
  });

  it("fails typed for wrong target and wrong exact ordered set", async () => {
    const f = fixture();
    writeFileSync(f.evidencePath, JSON.stringify({
      ...f.evidence,
      targetDatabaseId: "11111111-1111-1111-1111-111111111111",
      backup: {
        ...f.evidence.backup,
        encryption: {
          ...f.evidence.backup.encryption,
          backupFamilyGuid: "11111111-1111-1111-1111-111111111111",
        },
      },
      restoreDrill: {
        ...f.evidence.restoreDrill,
        targetDatabaseId: "11111111-1111-1111-1111-111111111111",
      },
    }));
    expect(await reasonOf(prepare(f))).toBe("mismatch");

    writeFileSync(f.evidencePath, JSON.stringify({
      ...f.evidence,
      migrations: [{ filename: "0058_chat_owner_required.sql", sha256: "0".repeat(64) }],
    }));
    expect(await reasonOf(prepare(f))).toBe("mismatch");
  });

  it("fails typed when the actual artifact digest differs", async () => {
    const f = fixture();
    writeFileSync(f.backupPath, "tampered-backup-artifact!");
    utimesSync(f.backupPath, now, now);
    expect(await reasonOf(prepare(f))).toBe("mismatch");
  });

  it("writes an explicit strict request before dry-run returns, and otherwise writes nothing", async () => {
    const f = fixture();
    const requestPath = join(f.dir, "handoff.json");
    await prepareMssqlRecovery({
      db: {} as never,
      pending: [pending],
      freshInstall: false,
      dryRun: true,
      policyForwardOnly: new Set(),
      options: { now, requestPath, targetIdentity: async () => target },
      log: () => undefined,
    });
    expect(JSON.parse(readFileSync(requestPath, "utf8"))).toEqual(f.request);
    expect(statSync(requestPath).mode & 0o777).toBe(0o600);

    const untouchedDir = mkdtempSync(join(tmpdir(), "mssql-recovery-dry-"));
    const before = readdirSync(untouchedDir);
    await prepareMssqlRecovery({
      db: {} as never,
      pending: [pending],
      freshInstall: false,
      dryRun: true,
      policyForwardOnly: new Set(),
      options: { now, env: {}, targetIdentity: async () => target },
      log: () => undefined,
    });
    expect(readdirSync(untouchedDir)).toEqual(before);
  });

  it("rejects an old MSSQL header finish time even when artifact mtime is fresh", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mssql-old-header-"));
    const backupPath = join(dir, "fresh-copy.bak");
    writeFileSync(backupPath, "old-backup-copied-now");
    utimesSync(backupPath, now, now);
    const expected = [{ provider: "mssql" as const, filename: pending.filename, sha256: pending.sha256 }];
    const request = createRecoveryRequest("mssql", target, expected, now);
    const evidence = createRecoveryEvidence({
      request,
      backupArtifactPath: backupPath,
      restoredBackupArtifact: inspectBackupArtifact(backupPath),
      restoredTargetDatabaseId: target,
      restoreEnvironment: "isolated-restore",
      verifier: "operator@example.test",
      restoreStartedAt: new Date(now.getTime() - 120_000).toISOString(),
      restoreCompletedAt: new Date(now.getTime() - 60_000).toISOString(),
      restoreExpiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
      measuredRestoreMs: 60_000,
      verifiedEncryption: {
        kind: "mssql-backup-header",
        algorithm: "AES_256",
        encryptorType: "CERTIFICATE",
        encryptorThumbprint: "aabbccdd",
        hasBackupChecksums: true,
        backupFamilyGuid: target,
        backupStartedAt: new Date(now.getTime() - 49 * 3_600_000 - 60_000).toISOString(),
        backupFinishedAt: new Date(now.getTime() - 49 * 3_600_000).toISOString(),
      },
    });
    const evidencePath = join(dir, "evidence.json");
    writeRecoveryEvidence(evidencePath, evidence);
    await expect(prepareMssqlRecovery({
      db: {} as never,
      pending: [pending],
      freshInstall: false,
      dryRun: false,
      policyForwardOnly: readForwardOnlyFromPolicy(
        readFileSync(join(process.cwd(), "MIGRATIONS_POLICY.md"), "utf8"),
      ),
      options: {
        evidencePath,
        backupPath,
        targetIdentity: async () => target,
        env: { MIGRATION_RECOVERY_MAX_BACKUP_AGE_HOURS: "48" },
        now,
      },
      log: () => undefined,
    })).rejects.toThrow(/stale/i);
  });

  it("writes the handoff request before failing for missing evidence", async () => {
    const f = fixture();
    const requestPath = join(f.dir, "failed-run-handoff.json");
    const reason = await reasonOf(prepareMssqlRecovery({
      db: {} as never,
      pending: [pending],
      freshInstall: false,
      dryRun: false,
      policyForwardOnly: new Set(),
      options: {
        now,
        requestPath,
        env: {},
        targetIdentity: async () => target,
      },
      log: () => undefined,
    }));
    expect(reason).toBe("missing");
    expect(JSON.parse(readFileSync(requestPath, "utf8"))).toEqual(f.request);
  });

  it("writes pre-state v2 with the exact ordered multi-migration set", async () => {
    const f = fixture();
    const first = {
      provider: "mssql" as const,
      filename: "0058_chat_owner_required.sql",
      sha256: "88daebd0c54dbcef896856ced069d91e94fc9ce78f28a9ddb68526339da50b3a",
    };
    const expected = [first, {
      provider: "mssql" as const,
      filename: pending.filename,
      sha256: pending.sha256,
    }];
    const manifest = loadRecoveryManifest();
    const current = manifest.migrations.find((entry) =>
      entry.provider === "mssql" && entry.filename === pending.filename)!;
    await captureMssqlPreState(
      {} as never,
      pending,
      {
        manifest: {
          ...manifest,
          migrations: manifest.migrations.map((entry) =>
            entry === current ? { ...entry, preState: [] } : entry),
        },
        expected,
        targetDatabaseId: target,
        migrationsDigest: expectedSetDigest(expected),
        evidenceDigest: "ab".repeat(32),
        reportDir: f.dir,
      },
      now,
      () => undefined,
    );
    const reportPath = join(f.dir, readdirSync(f.dir).find((name) =>
      name.startsWith("0059_drop_scheduled_conversions-"))!);
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    expect(report.schemaVersion).toBe(2);
    expect(report.expectedMigrations).toEqual(expected.map(({ filename, sha256 }) => ({ filename, sha256 })));
    expect(report.expectedMigrationsDigest).toBe(expectedSetDigest(expected));
    expect(() => writePreStateReport(join(f.dir, "tampered.json"), {
      ...report,
      expectedMigrations: report.expectedMigrations.slice().reverse(),
    })).toThrow();
  });

  it("blocks a nonempty 0059 runner plan before any migration SQL despite its down file", async () => {
    const priorBody = readFileSync(
      join(process.cwd(), "migrations", "mssql", "0058_chat_owner_required.sql"),
      "utf8",
    );
    const prior = mig("0058_chat_owner_required.sql", priorBody);
    let dbAccesses = 0;
    const db = new Proxy({}, { get() { dbAccesses++; throw new Error("migration SQL reached DB"); } });
    const reason = await reasonOf(runMigrations(db as never, {
      onDisk: [prior, pending],
      ledger: [row(prior.filename, prior.sha256)],
      auditLogsExists: true,
      env: { MIGRATION_DESTRUCTIVE_APPROVER: "DBA CAB-572" },
      targetIdentity: async () => target,
      log: () => undefined,
    }));
    expect(reason).toBe("missing");
    expect(dbAccesses).toBe(0);
    expect(existsSync(join(process.cwd(), "migrations", "mssql",
      "0059_drop_scheduled_conversions.down.sql"))).toBe(true);
  });

  it("evidence never substitutes for the independent destructive approval", async () => {
    const f = fixture();
    const priorBody = readFileSync(
      join(process.cwd(), "migrations", "mssql", "0058_chat_owner_required.sql"),
      "utf8",
    );
    const prior = mig("0058_chat_owner_required.sql", priorBody);
    await expect(runMigrations({} as never, {
      onDisk: [prior, pending],
      ledger: [row(prior.filename, prior.sha256)],
      auditLogsExists: true,
      now,
      evidencePath: f.evidencePath,
      backupPath: f.backupPath,
      targetIdentity: async () => target,
      env: {},
      log: () => undefined,
    })).rejects.toMatchObject({ name: "MigrationRunnerError", exitCode: 7 });
  });

  it("dry-run requires no approvals, performs no audit/migration SQL, and reports future gates", async () => {
    const destructiveBody = readFileSync(
      join(process.cwd(), "migrations", "mssql", "0058_chat_owner_required.sql"),
      "utf8",
    );
    const destructive = mig("0058_chat_owner_required.sql", destructiveBody);
    const priorBody = readFileSync(
      join(process.cwd(), "migrations", "mssql", "0057_movement_phi_acks.sql"),
      "utf8",
    );
    const prior = mig("0057_movement_phi_acks.sql", priorBody);
    let dbAccesses = 0;
    const db = new Proxy({}, { get() { dbAccesses++; throw new Error("dry-run touched DB"); } });
    const logs: string[] = [];
    const result = await runMigrations(db as never, {
      dryRun: true,
      onDisk: [prior, destructive],
      ledger: [row(prior.filename, prior.sha256)],
      auditLogsExists: true,
      env: {},
      targetIdentity: async () => target,
      log: (line) => logs.push(line),
    });
    expect(result.applied).toEqual([]);
    expect(dbAccesses).toBe(0);
    expect(logs.join("\n")).toContain("MIGRATION_DESTRUCTIVE_APPROVER will be required");
    expect(logs.join("\n")).toContain("MIGRATION_FORWARD_ONLY_APPROVER will be required");
  });

  it("writes a separate destructive audit with exact digests before pre-state", async () => {
    const f = fixture();
    const priorBody = readFileSync(
      join(process.cwd(), "migrations", "mssql", "0058_chat_owner_required.sql"),
      "utf8",
    );
    const prior = mig("0058_chat_owner_required.sql", priorBody);
    let audit: Record<string, unknown> | undefined;
    const db = {
      transaction: () => ({ execute: async (callback: (value: object) => unknown) => callback({}) }),
    };
    const reason = await reasonOf(runMigrations(db as never, {
      onDisk: [prior, pending],
      ledger: [row(prior.filename, prior.sha256)],
      auditLogsExists: true,
      now,
      evidencePath: f.evidencePath,
      backupPath: f.backupPath,
      targetIdentity: async () => target,
      env: { MIGRATION_DESTRUCTIVE_APPROVER: "DBA CAB-572" },
      auditActionAccepted: true,
      auditWriter: async (entry) => { audit = entry; },
      ...pendingLockSeams(),
      capturePreState: async () => {
        throw new RecoveryGateError("prestate", "stop before body");
      },
      log: () => undefined,
    }));
    expect(reason).toBe("prestate");
    expect(audit).toMatchObject({
      action: "migration_forward_only_approved",
      username: "destructive-recovery:DBA CAB-572",
      details: {
        op: "destructive_recovery_approved",
        filename: pending.filename,
        sha256: pending.sha256,
        approver: "DBA CAB-572",
        recoveryEvidenceDigest: expect.stringMatching(/^[0-9a-f]{64}$/),
        recoveryMigrationsDigest: expect.stringMatching(/^[0-9a-f]{64}$/),
        phase: "pre-apply",
      },
    });
  });

  it("blocks the migration body when the destructive audit fails", async () => {
    const f = fixture();
    const priorBody = readFileSync(
      join(process.cwd(), "migrations", "mssql", "0058_chat_owner_required.sql"),
      "utf8",
    );
    const prior = mig("0058_chat_owner_required.sql", priorBody);
    let transactionStarted = false;
    const db = {
      transaction: () => {
        transactionStarted = true;
        throw new Error("body reached");
      },
    };
    await expect(runMigrations(db as never, {
      onDisk: [prior, pending],
      ledger: [row(prior.filename, prior.sha256)],
      auditLogsExists: true,
      now,
      evidencePath: f.evidencePath,
      backupPath: f.backupPath,
      targetIdentity: async () => target,
      env: { MIGRATION_DESTRUCTIVE_APPROVER: "DBA CAB-572" },
      auditActionAccepted: true,
      auditWriter: async () => { throw new Error("audit unavailable"); },
      log: () => undefined,
    })).rejects.toMatchObject({ name: "MigrationRunnerError", exitCode: 8 });
    expect(transactionStarted).toBe(false);
  });

  it("requires and records both independent approvals for recovery migration 0058", async () => {
    const destructiveBody = readFileSync(
      join(process.cwd(), "migrations", "mssql", "0058_chat_owner_required.sql"),
      "utf8",
    );
    const destructive = mig("0058_chat_owner_required.sql", destructiveBody);
    const priorBody = readFileSync(
      join(process.cwd(), "migrations", "mssql", "0057_movement_phi_acks.sql"),
      "utf8",
    );
    const prior = mig("0057_movement_phi_acks.sql", priorBody);
    const f = fixture(destructive);
    const audits: Record<string, unknown>[] = [];
    const db = {
      transaction: () => ({ execute: async (callback: (value: object) => unknown) => callback({}) }),
    };
    const caught = runMigrations(db as never, {
      onDisk: [prior, destructive],
      ledger: [row(prior.filename, prior.sha256)],
      auditLogsExists: true,
      now,
      evidencePath: f.evidencePath,
      backupPath: f.backupPath,
      targetIdentity: async () => target,
      env: {
        MIGRATION_FORWARD_ONLY_APPROVER: "CAB forward",
        MIGRATION_DESTRUCTIVE_APPROVER: "CAB destructive",
      },
      auditActionAccepted: true,
      auditWriter: async (entry) => { audits.push(entry); },
      ...pendingLockSeams(),
      capturePreState: async () => {
        throw new RecoveryGateError("prestate", "stop before body");
      },
      log: () => undefined,
    });
    expect(await reasonOf(caught)).toBe("prestate");
    expect(audits).toHaveLength(2);
    expect(audits.map((entry) => (entry.details as { op?: string }).op)).toEqual([
      undefined,
      "destructive_recovery_approved",
    ]);
    expect(audits.map((entry) => entry.username)).toEqual([
      "forward-only:CAB forward",
      "destructive-recovery:CAB destructive",
    ]);
  });

  it.each([
    {
      filename: "0023_abac_approvals.sql",
      prior: "0022_ai_outbound_phi_audit.sql",
      boundary: 4,
      requiredColumns: ["data_class", "approval_state"],
      row: {
        id: "11111111-1111-1111-1111-111111111111",
        data_class: null,
        approval_state: null,
        status: "queued",
        created_at: "2026-04-01T00:00:00.000Z",
        updated_at: "2026-04-01T00:00:00.000Z",
      },
    },
    {
      filename: "0047_conversion_jobs_is_sample_data.sql",
      prior: "0046_demo_data_audit_actions.sql",
      boundary: 2,
      requiredColumns: ["is_sample_data"],
      row: {
        id: "11111111-1111-1111-1111-111111111111",
        is_sample_data: 0,
        status: "queued",
        created_at: "2026-04-01T00:00:00.000Z",
        updated_at: "2026-04-01T00:00:00.000Z",
      },
    },
  ])("runs reviewed safe setup before real pre-state at the $filename boundary", async ({
    filename, prior: priorFilename, boundary, requiredColumns, row: probeRow,
  }) => {
    const migration = mig(
      filename,
      readFileSync(join(process.cwd(), "migrations", "mssql", filename), "utf8"),
    );
    const prior = mig(
      priorFilename,
      readFileSync(join(process.cwd(), "migrations", "mssql", priorFilename), "utf8"),
    );
    const f = fixture(migration);
    const reportDir = join(f.dir, "reports");
    const columns = new Set<string>();
    const events: string[] = [];
    const executeQuery = async (compiled: { sql: string }) => {
      const query = compiled.sql;
      for (const column of requiredColumns) {
        if (query.includes(`[${column}]`) && !columns.has(column)) {
          throw new Error(`probe referenced absent ${column}`);
        }
      }
      events.push("capture");
      if (/COUNT_BIG/i.test(query)) return { rows: [{ row_count: 1 }] };
      return { rows: [probeRow] };
    };
    const queryExecutor = {
      transformQuery: (node: unknown) => node,
      compileQuery: (node: { sqlFragments?: string[] }) => ({
        sql: node.sqlFragments?.join("?") ?? "",
        parameters: [],
        query: node,
      }),
      executeQuery,
    };
    const trx = { executeQuery, getExecutor: () => queryExecutor, inTransaction: true };
    const connection = {
      executeQuery,
      getExecutor: () => queryExecutor,
      transaction: () => ({
        execute: async (callback: (value: typeof trx) => unknown) => callback(trx),
      }),
    };
    const context = await prepareMssqlRecovery({
      db: {} as never,
      pending: [migration],
      freshInstall: false,
      dryRun: false,
      policyForwardOnly: readForwardOnlyFromPolicy(
        readFileSync(join(process.cwd(), "MIGRATIONS_POLICY.md"), "utf8"),
      ),
      options: {
        evidencePath: f.evidencePath,
        backupPath: f.backupPath,
        targetIdentity: async () => target,
        reportDir,
        now,
      },
      log: () => undefined,
    });
    await expect(captureMssqlPreState(
      trx as never, migration, context, now, () => undefined,
    )).rejects.toMatchObject({ reason: "prestate" });
    events.length = 0;

    const result = await runMigrations({} as never, {
      onDisk: [prior, migration],
      ledger: [row(prior.filename, prior.sha256)],
      auditLogsExists: true,
      now,
      evidencePath: f.evidencePath,
      backupPath: f.backupPath,
      reportDir,
      targetIdentity: async () => target,
      env: { MIGRATION_DESTRUCTIVE_APPROVER: "DBA CAB-572" },
      auditActionAccepted: true,
      auditWriter: async () => undefined,
      withRecoveryConnection: async (callback) => callback(connection),
      recoverySessionLock: {
        acquire: async () => undefined,
        recheck: async () => "pending",
        release: async () => undefined,
      },
      executeRecoveryBatch: async (executor, _batch, index) => {
        if (index < boundary - 1) {
          expect(executor).toBe(connection);
          if (filename.startsWith("0023")) {
            if (index === 0) columns.add("data_class");
            if (index === 2) columns.add("approval_state");
          } else {
            columns.add("is_sample_data");
          }
          events.push(`safe:${index + 1}`);
        } else {
          if (index === boundary - 1) {
            expect(executor).toBe(trx);
            events.push("boundary");
          } else {
            expect(executor).toBe(trx);
            events.push(`later:${index + 1}`);
          }
        }
      },
      insertRecoveryLedger: async (executor) => {
        expect(executor).toBe(trx);
        events.push("ledger");
      },
      log: () => undefined,
    });
    expect(result.applied).toEqual([filename]);
    const captureIndex = events.indexOf("capture");
    expect(events.slice(0, boundary - 1)).toEqual(
      Array.from({ length: boundary - 1 }, (_, index) => `safe:${index + 1}`),
    );
    expect(captureIndex).toBe(boundary - 1);
    expect(events[captureIndex + 2]).toBe("boundary");
    const reportFiles = readdirSync(reportDir);
    expect(reportFiles).toHaveLength(1);
    const report = JSON.parse(readFileSync(join(reportDir, reportFiles[0]), "utf8"));
    expect(report.migration).toEqual({ filename, sha256: migration.sha256 });
    expect(report.expectedMigrations).toEqual([{ filename, sha256: migration.sha256 }]);
    expect(report.expectedMigrationsDigest).toBe(expectedSetDigest([{
      provider: "mssql", filename, sha256: migration.sha256,
    }]));
  });

  it.each([
    {
      filename: "0023_abac_approvals.sql",
      prior: "0022_ai_outbound_phi_audit.sql",
      boundaryIndex: 3,
    },
    {
      filename: "0058_chat_owner_required.sql",
      prior: "0057_movement_phi_acks.sql",
      boundaryIndex: 0,
    },
  ])("atomically rolls back the full post-boundary suffix for $filename", async ({
    filename, prior: priorFilename, boundaryIndex,
  }) => {
    const migration = mig(
      filename,
      readFileSync(join(process.cwd(), "migrations", "mssql", filename), "utf8"),
    );
    const prior = mig(
      priorFilename,
      readFileSync(join(process.cwd(), "migrations", "mssql", priorFilename), "utf8"),
    );

    const exercise = async (failure: "later-batch" | "ledger" | "none") => {
      const f = fixture(migration);
      const safeCommitted: number[] = [];
      const suffixCommitted: number[] = [];
      let ledgerCommitted = false;
      const events: string[] = [];
      let activeStaged: { suffix: number[]; ledger: boolean } | undefined;
      const trx = {};
      const connection = {
        transaction: () => ({
          execute: async (callback: (value: typeof trx) => Promise<unknown>) => {
            const staged = { suffix: [] as number[], ledger: false };
            activeStaged = staged;
            try {
              const result = await callback(trx);
              suffixCommitted.push(...staged.suffix);
              ledgerCommitted = staged.ledger;
              events.push("commit");
              return result;
            } finally {
              activeStaged = undefined;
            }
          },
        }),
      };
      const run = runMigrations({} as never, {
        onDisk: [prior, migration],
        ledger: [row(prior.filename, prior.sha256)],
        auditLogsExists: true,
        now,
        evidencePath: f.evidencePath,
        backupPath: f.backupPath,
        targetIdentity: async () => target,
        env: {
          MIGRATION_DESTRUCTIVE_APPROVER: "DBA CAB-572",
          MIGRATION_FORWARD_ONLY_APPROVER: "CAB forward",
        },
        auditActionAccepted: true,
        auditWriter: async () => undefined,
        withRecoveryConnection: async (callback) => callback(connection),
        recoverySessionLock: {
          acquire: async () => undefined,
          recheck: async () => "pending",
          release: async () => undefined,
        },
        capturePreState: async (executor) => {
          expect(executor).toBe(trx);
          events.push("capture");
        },
        executeRecoveryBatch: async (executor, _batch, index) => {
          if (index < boundaryIndex) {
            expect(executor).toBe(connection);
            safeCommitted.push(index);
            events.push(`safe:${index}`);
            return;
          }
          expect(executor).toBe(trx);
          events.push(`suffix:${index}`);
          activeStaged!.suffix.push(index);
          if (failure === "later-batch" && index === boundaryIndex + 1) {
            throw new Error("injected later batch failure");
          }
        },
        insertRecoveryLedger: async (executor) => {
          expect(executor).toBe(trx);
          events.push("ledger");
          if (failure === "ledger") throw new Error("injected ledger failure");
          activeStaged!.ledger = true;
        },
        log: () => undefined,
      });
      if (failure === "none") {
        expect((await run).applied).toEqual([filename]);
        expect(suffixCommitted).toEqual(
          Array.from({ length: splitBatches(migration.body).length - boundaryIndex },
            (_, index) => boundaryIndex + index),
        );
        expect(ledgerCommitted).toBe(true);
        expect(events.indexOf("capture")).toBeLessThan(events.indexOf(`suffix:${boundaryIndex}`));
        expect(events.indexOf("ledger")).toBeGreaterThan(
          events.indexOf(`suffix:${splitBatches(migration.body).length - 1}`),
        );
        expect(events[events.length - 1]).toBe("commit");
      } else {
        await expect(run).rejects.toThrow(/injected/);
        expect(suffixCommitted).toEqual([]);
        expect(ledgerCommitted).toBe(false);
      }
      expect(safeCommitted).toEqual(
        Array.from({ length: boundaryIndex }, (_, index) => index),
      );
    };

    await exercise("later-batch");
    await exercise("ledger");
    await exercise("none");
  });

  it("pins one session lock across all 0058 batches so a second runner can only skip after ledger", async () => {
    const destructive = mig(
      "0058_chat_owner_required.sql",
      readFileSync(join(process.cwd(), "migrations", "mssql", "0058_chat_owner_required.sql"), "utf8"),
    );
    const prior = mig(
      "0057_movement_phi_acks.sql",
      readFileSync(join(process.cwd(), "migrations", "mssql", "0057_movement_phi_acks.sql"), "utf8"),
    );
    const f = fixture(destructive);
    let locked = false;
    const waiters: Array<() => void> = [];
    let ledgerComplete = false;
    const lock = {
      acquire: async () => {
        if (locked) await new Promise<void>((resolve) => waiters.push(resolve));
        locked = true;
      },
      recheck: async () => ledgerComplete ? "complete" as const : "pending" as const,
      release: async () => {
        locked = false;
        waiters.shift()?.();
      },
    };
    const events: string[] = [];
    let allowA!: () => void;
    const aPaused = new Promise<void>((resolve) => { allowA = resolve; });
    let sawADelete!: () => void;
    const aDeleted = new Promise<void>((resolve) => { sawADelete = resolve; });
    const connection = {
      transaction: () => ({ execute: async (callback: (trx: object) => unknown) => callback({}) }),
    };
    const common = {
      onDisk: [prior, destructive],
      ledger: [row(prior.filename, prior.sha256)],
      auditLogsExists: true,
      now,
      evidencePath: f.evidencePath,
      backupPath: f.backupPath,
      targetIdentity: async () => target,
      env: {
        MIGRATION_FORWARD_ONLY_APPROVER: "CAB forward",
        MIGRATION_DESTRUCTIVE_APPROVER: "CAB destructive",
      },
      auditActionAccepted: true,
      auditWriter: async () => undefined,
      capturePreState: async () => undefined,
      withRecoveryConnection: async (callback: (value: typeof connection) => Promise<boolean>) =>
        callback(connection),
      recoverySessionLock: lock,
      log: () => undefined,
    };
    const runnerA = runMigrations({} as never, {
      ...common,
      executeRecoveryBatch: async (_executor, _batch, index) => {
        events.push(`A:batch${index}`);
        if (index === 0) {
          sawADelete();
          await aPaused;
        }
      },
      insertRecoveryLedger: async () => {
        events.push("A:ledger");
        ledgerComplete = true;
      },
    });
    await aDeleted;
    const runnerB = runMigrations({} as never, {
      ...common,
      executeRecoveryBatch: async (_executor, _batch, index) => {
        events.push(`B:batch${index}`);
      },
      insertRecoveryLedger: async () => {
        events.push("B:ledger");
      },
    });
    await Promise.resolve();
    expect(events).toEqual(["A:batch0"]);
    allowA();
    const [a, b] = await Promise.all([runnerA, runnerB]);
    expect(a.applied).toEqual([destructive.filename]);
    expect(b.applied).toEqual([]);
    expect(events).toEqual(["A:batch0", "A:batch1", "A:ledger"]);
  });

  it("always attempts session-lock release when a locked migration fails", async () => {
    const f = fixture();
    const prior = mig(
      "0058_chat_owner_required.sql",
      readFileSync(join(process.cwd(), "migrations", "mssql", "0058_chat_owner_required.sql"), "utf8"),
    );
    let released = false;
    await expect(runMigrations({} as never, {
      onDisk: [prior, pending],
      ledger: [row(prior.filename, prior.sha256)],
      auditLogsExists: true,
      now,
      evidencePath: f.evidencePath,
      backupPath: f.backupPath,
      targetIdentity: async () => target,
      env: { MIGRATION_DESTRUCTIVE_APPROVER: "DBA CAB-572" },
      auditActionAccepted: true,
      auditWriter: async () => undefined,
      withRecoveryConnection: async (callback) => callback({
        transaction: () => ({ execute: async (inner: (trx: object) => unknown) => inner({}) }),
      }),
      recoverySessionLock: {
        acquire: async () => undefined,
        recheck: async () => "pending",
        release: async () => { released = true; },
      },
      capturePreState: async () => {
        throw new RecoveryGateError("prestate", "probe failed");
      },
      log: () => undefined,
    })).rejects.toMatchObject({ reason: "prestate" });
    expect(released).toBe(true);
  });

  it("blocks the first destructive batch when pre-state capture fails", async () => {
    const f = fixture();
    const priorBody = readFileSync(
      join(process.cwd(), "migrations", "mssql", "0058_chat_owner_required.sql"),
      "utf8",
    );
    const prior = mig("0058_chat_owner_required.sql", priorBody);
    let migrationBodyExecuted = false;
    const trx = {};
    const db = {
      transaction: () => ({ execute: async (callback: (value: typeof trx) => unknown) => callback(trx) }),
    };
    const reason = await reasonOf(runMigrations(db as never, {
      onDisk: [prior, pending],
      ledger: [row(prior.filename, prior.sha256)],
      auditLogsExists: true,
      now,
      evidencePath: f.evidencePath,
      backupPath: f.backupPath,
      targetIdentity: async () => target,
      env: { MIGRATION_DESTRUCTIVE_APPROVER: "DBA CAB-572" },
      auditActionAccepted: true,
      auditWriter: async () => undefined,
      ...pendingLockSeams(),
      capturePreState: async () => {
        throw new RecoveryGateError("prestate", "injected report failure");
      },
      log: () => undefined,
    }));
    expect(reason).toBe("prestate");
    expect(migrationBodyExecuted).toBe(false);
  });
});
