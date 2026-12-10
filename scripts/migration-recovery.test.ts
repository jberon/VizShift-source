import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  RecoveryGateError,
  buildPreStateReportEntry,
  canonicalDigest,
  createRecoveryRequest,
  createRecoveryEvidence,
  deriveExpectedDestructiveSet,
  evidenceDigest,
  expectedSetDigest,
  loadRecoveryManifest,
  inspectBackupArtifact,
  readJsonFileStrict,
  recoveryEvidenceSchema,
  preStateReportSchema,
  scanDestructiveSql,
  validateRecoveryRequest,
  validateRecoveryEvidence,
  validateMssqlCaptureBoundary,
  writePreStateReport,
  type RecoveryEvidence,
  type RecoveryManifest,
  type RecoveryManifestEntry,
} from "./migration-recovery";

const MSSQL_TARGET = "123e4567-e89b-42d3-a456-426614174000";
const MSSQL_ENCRYPTION = {
  kind: "mssql-backup-header" as const,
  algorithm: "AES_256" as const,
  encryptorType: "CERTIFICATE" as const,
  encryptorThumbprint: "aabbccdd",
  hasBackupChecksums: true as const,
  backupFamilyGuid: MSSQL_TARGET,
  backupStartedAt: "2026-09-01T09:55:00.000Z",
  backupFinishedAt: "2026-09-01T10:00:00.000Z",
};

function temporaryDirectory(): string {
  return mkdtempSync(join(tmpdir(), "migration-recovery-"));
}

function artifactFixture() {
  const directory = temporaryDirectory();
  const path = join(directory, "backup.enc");
  const bytes = Buffer.from("authentic test backup bytes");
  writeFileSync(path, bytes, { mode: 0o600 });
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const now = new Date("2026-09-01T12:00:00.000Z");
  utimesSync(path, now, now);
  const migration = {
    provider: "mssql" as const,
    filename: "0059_drop_scheduled_conversions.sql",
    sha256: "4a6d279e4a986cbe3f88f5e9e12dcc7d9839a6ab9bb4e97e0353e46cb881f385",
  };
  const manifest: RecoveryManifest = {
    schemaVersion: 2,
    schemaDeclarations: [],
    migrations: [{
      ...migration,
      operations: ["drop-object"],
      classification: "destructive-drop-table",
      rationale: "Rows are removed.",
      freshInstallExempt: true,
      recoveryRequired: true,
      maxBackupAgeHours: 24,
      maxRestoreAgeHours: 48,
      preState: [{
        name: "scheduled",
        countSql: "SELECT COUNT(*) FROM scheduled_conversions;",
        rowsSql: "SELECT id FROM scheduled_conversions ORDER BY id;",
        maxRows: 100,
        checksumColumns: ["id"],
      }],
    }],
  };
  const evidence: RecoveryEvidence = {
    schemaVersion: 3,
    provider: "mssql",
    targetDatabaseId: MSSQL_TARGET,
    migrations: [{ filename: migration.filename, sha256: migration.sha256 }],
    issuedAt: "2026-09-01T11:00:00.000Z",
    backup: {
      id: "backup-7",
      artifactFilename: basename(path),
      sha256,
      bytes: bytes.length,
      snapshotCreatedAt: "2026-09-01T10:00:00.000Z",
      artifactMtime: now.toISOString(),
      integrityVerifiedAt: "2026-09-01T10:30:00.000Z",
      integrityOutcome: "passed",
      encryption: {
        status: "encrypted",
        ...MSSQL_ENCRYPTION,
        method: "AES_256/CERTIFICATE",
        keyReference: "thumbprint:aabbccdd",
      },
    },
    restoreDrill: {
      id: "restore-7",
      targetDatabaseId: MSSQL_TARGET,
      backupSha256: sha256,
      environment: "isolated-restore",
      verifier: "operator-a",
      startedAt: "2026-09-01T10:35:00.000Z",
      completedAt: "2026-09-01T10:45:00.000Z",
      expiresAt: "2026-09-03T10:45:00.000Z",
      outcome: "passed",
      integrityOutcome: "passed",
      measuredRestoreMs: 600_000,
    },
  };
  return { path, now, migration, manifest, evidence, bytes };
}

function reasonOf(run: () => unknown): string {
  try { run(); return "none"; }
  catch (error) { return (error as RecoveryGateError).reason; }
}

describe("recovery manifest", () => {
  it("validates the checked-in inventory and pinned hashes", () => {
    const manifest = loadRecoveryManifest({
      policyForwardOnly: new Set(["0001_initial.sql", "0058_chat_owner_required.sql", "0011_chat_owner_required.sql"]),
    });
    expect(manifest.migrations.length + manifest.schemaDeclarations.length).toBe(79);
    expect(manifest.migrations.filter((entry) => entry.provider === "mssql").length +
      manifest.schemaDeclarations.filter((entry) => entry.provider === "mssql").length).toBe(62);
    expect(manifest.migrations.filter((entry) => entry.provider === "sqlite").length +
      manifest.schemaDeclarations.filter((entry) => entry.provider === "sqlite").length).toBe(17);
    expect(manifest.migrations.filter((entry) => entry.recoveryRequired).map(
      (entry) => `${entry.provider}/${entry.filename}`,
    )).toEqual([
      "mssql/0023_abac_approvals.sql",
      "mssql/0047_conversion_jobs_is_sample_data.sql",
      "mssql/0058_chat_owner_required.sql",
      "mssql/0059_drop_scheduled_conversions.sql",
      "sqlite/0011_chat_owner_required.sql",
      "sqlite/0012_drop_scheduled_conversions.sql",
    ]);
  });

  it("fails closed on missing/stale/unsafe MSSQL capture boundaries", () => {
    const source = JSON.parse(readFileSync("migrations/recovery-requirements.json", "utf8"));
    const original = source.migrations.find(
      (entry: { filename: string }) => entry.filename === "0047_conversion_jobs_is_sample_data.sql",
    ) as RecoveryManifestEntry;
    const body = readFileSync("migrations/mssql/0047_conversion_jobs_is_sample_data.sql", "utf8");

    const missing = structuredClone(source);
    delete missing.migrations.find(
      (entry: { filename: string }) => entry.filename === original.filename,
    ).captureBoundary;
    const manifestPath = join(temporaryDirectory(), "manifest.json");
    writeFileSync(manifestPath, JSON.stringify(missing));
    expect(reasonOf(() => loadRecoveryManifest({ manifestPath }))).toBe("malformed");

    const stale = structuredClone(original);
    stale.captureBoundary!.safeSetup[0].sha256 = "0".repeat(64);
    expect(reasonOf(() => validateMssqlCaptureBoundary(stale, body))).toBe("mismatch");

    const outOfRange = structuredClone(original);
    outOfRange.captureBoundary!.batchIndex = 99;
    expect(reasonOf(() => validateMssqlCaptureBoundary(outOfRange, body))).toBe("invalid");

    const unsafe = structuredClone(original);
    const unsafeBody = "IF COL_LENGTH('conversion_jobs','x') IS NULL UPDATE conversion_jobs SET status='x';\nGO\n" +
      "UPDATE conversion_jobs SET is_sample_data=1;";
    unsafe.captureBoundary!.safeSetup[0].sha256 =
      createHash("sha256").update(unsafeBody.split(/\nGO\n/)[0]).digest("hex");
    expect(reasonOf(() => validateMssqlCaptureBoundary(unsafe, unsafeBody))).toBe("invalid");

    const nonIdempotent = structuredClone(original);
    const nonIdempotentBody = "ALTER TABLE conversion_jobs ADD x int;\nGO\nUPDATE conversion_jobs SET x=1;";
    nonIdempotent.captureBoundary!.safeSetup[0].sha256 =
      createHash("sha256").update(nonIdempotentBody.split(/\nGO\n/)[0]).digest("hex");
    expect(reasonOf(() => validateMssqlCaptureBoundary(nonIdempotent, nonIdempotentBody))).toBe("invalid");

    const additiveBoundary = structuredClone(original);
    additiveBoundary.captureBoundary = { batchIndex: 1, batchCount: 1, safeSetup: [] };
    expect(reasonOf(() => validateMssqlCaptureBoundary(
      additiveBoundary,
      "IF COL_LENGTH('conversion_jobs','x') IS NULL ALTER TABLE conversion_jobs ADD x int;",
    ))).toBe("invalid");
  });

  it("rejects missing, extra, and empty-operation-stale inventory entries", () => {
    const source = JSON.parse(readFileSync("migrations/recovery-requirements.json", "utf8"));
    const manifestPath = join(temporaryDirectory(), "manifest.json");

    const missing = structuredClone(source);
    missing.migrations = missing.migrations.filter(
      (entry: { filename: string }) => entry.filename !== "0042_user_tool_state.sql",
    );
    writeFileSync(manifestPath, JSON.stringify(missing));
    expect(reasonOf(() => loadRecoveryManifest({ manifestPath }))).toBe("mismatch");

    const extra = structuredClone(source);
    extra.schemaDeclarations.push(["mssql", "9999_extra.sql", "0".repeat(64), []]);
    writeFileSync(manifestPath, JSON.stringify(extra));
    expect(reasonOf(() => loadRecoveryManifest({ manifestPath }))).toBe("mismatch");

    const staleOperations = structuredClone(source);
    staleOperations.migrations.find(
      (entry: { filename: string }) => entry.filename === "0042_user_tool_state.sql",
    ).operations = ["update"];
    writeFileSync(manifestPath, JSON.stringify(staleOperations));
    expect(reasonOf(() => loadRecoveryManifest({ manifestPath }))).toBe("mismatch");
  });

  it("strictly validates zero-signal non-recovery proofs", () => {
    const source = JSON.parse(readFileSync("migrations/recovery-requirements.json", "utf8"));
    const manifestPath = join(temporaryDirectory(), "manifest.json");
    const find0042 = (manifest: typeof source) => manifest.migrations.find(
      (entry: { filename: string }) => entry.filename === "0042_user_tool_state.sql",
    );

    const valid = structuredClone(source);
    expect(find0042(valid).operations).toEqual([]);
    expect(find0042(valid).nonRecoveryProof.kind).toBe("reviewed-additive-declaration");
    writeFileSync(manifestPath, JSON.stringify(valid));
    expect(() => loadRecoveryManifest({ manifestPath })).not.toThrow();

    const missingProof = structuredClone(source);
    delete find0042(missingProof).nonRecoveryProof;
    writeFileSync(manifestPath, JSON.stringify(missingProof));
    expect(reasonOf(() => loadRecoveryManifest({ manifestPath }))).toBe("malformed");

    const wrongKind = structuredClone(source);
    find0042(wrongKind).nonRecoveryProof.kind = "fresh-install-baseline";
    writeFileSync(manifestPath, JSON.stringify(wrongKind));
    expect(reasonOf(() => loadRecoveryManifest({ manifestPath }))).toBe("invalid");

    const wrongClassification = structuredClone(source);
    find0042(wrongClassification).classification = "baseline-forward-only";
    writeFileSync(manifestPath, JSON.stringify(wrongClassification));
    expect(reasonOf(() => loadRecoveryManifest({ manifestPath }))).toBe("invalid");

    const missingTest = structuredClone(source);
    find0042(missingTest).nonRecoveryProof.verificationTest = "scripts/does-not-exist.test.ts";
    writeFileSync(manifestPath, JSON.stringify(missingTest));
    expect(reasonOf(() => loadRecoveryManifest({ manifestPath }))).toBe("invalid");
  });

  it("detects pinned hash drift", () => {
    const root = temporaryDirectory();
    mkdirSync(join(root, "mssql"), { recursive: true });
    mkdirSync(join(root, "sqlite"), { recursive: true });
    writeFileSync(join(root, "mssql", "0001_initial.sql"), "changed");
    const source = JSON.parse(readFileSync("migrations/recovery-requirements.json", "utf8"));
    source.migrations = [source.migrations[0]];
    source.schemaDeclarations = [];
    delete source.schemaDeclarationProof;
    const manifestPath = join(root, "manifest.json");
    writeFileSync(manifestPath, JSON.stringify(source));
    expect(() => loadRecoveryManifest({ manifestPath, migrationsRoot: root })).toThrow(/hash drift/);
  });

  it("does not allow a rationale to bypass non-recovery proof", () => {
    const source = JSON.parse(readFileSync("migrations/recovery-requirements.json", "utf8"));
    const entry = source.migrations.find((item: { filename: string }) =>
      item.filename === "0062_retention_purge_ledger.sql");
    delete entry.nonRecoveryProof;
    entry.rationale = "Arbitrary reviewed words are not proof.";
    const manifestPath = join(temporaryDirectory(), "manifest.json");
    writeFileSync(manifestPath, JSON.stringify(source));
    expect(reasonOf(() => loadRecoveryManifest({ manifestPath }))).toBe("malformed");
  });

  it("rejects a non-recovery proof kind that does not match scanner signals", () => {
    const source = JSON.parse(readFileSync("migrations/recovery-requirements.json", "utf8"));
    const entry = source.migrations.find((item: { filename: string }) =>
      item.filename === "0062_retention_purge_ledger.sql");
    entry.nonRecoveryProof.kind = "transactional-lossless-rebuild";
    const manifestPath = join(temporaryDirectory(), "manifest.json");
    writeFileSync(manifestPath, JSON.stringify(source));
    expect(reasonOf(() => loadRecoveryManifest({ manifestPath }))).toBe("invalid");
  });

  it("never permits dynamic SQL in a non-recovery migration", () => {
    const root = temporaryDirectory();
    mkdirSync(join(root, "mssql"), { recursive: true });
    mkdirSync(join(root, "sqlite"), { recursive: true });
    const body = "DECLARE @statement nvarchar(max); EXEC(@statement);";
    const filename = "0099_dynamic_bootstrap.sql";
    writeFileSync(join(root, "mssql", filename), body);
    const manifestPath = join(root, "manifest.json");
    writeFileSync(manifestPath, JSON.stringify({
      schemaVersion: 2,
      migrations: [{
        provider: "mssql",
        filename,
        sha256: createHash("sha256").update(body).digest("hex"),
        operations: ["dynamic-sql"],
        classification: "baseline-forward-only",
        rationale: "Even a classified fresh-install operation cannot waive dynamic SQL.",
        freshInstallExempt: true,
        recoveryRequired: false,
        maxBackupAgeHours: 24,
        maxRestoreAgeHours: 24,
        preState: [],
        nonRecoveryProof: {
          kind: "fresh-install-baseline",
          verificationTest: "scripts/migration-recovery.test.ts",
          reviewedAt: "2026-09-01",
          why: "A present test reference and review still must not create a dynamic escape hatch.",
        },
      }],
    }));
    expect(reasonOf(() => loadRecoveryManifest({
      manifestPath,
      migrationsRoot: root,
    }))).toBe("invalid");
  });

  it("loads declaration signals only with an exact hash and constrained shared proof", () => {
    const root = temporaryDirectory();
    mkdirSync(join(root, "mssql"), { recursive: true });
    mkdirSync(join(root, "sqlite"), { recursive: true });
    const baselineFilename = "0001_baseline.sql";
    const baselineBody = "CREATE TABLE jobs (id INTEGER);";
    const declarationFilename = "0002_declaration.sql";
    const declarationBody =
      "CREATE TABLE child (job_id INTEGER REFERENCES jobs(id) ON DELETE CASCADE);";
    writeFileSync(join(root, "sqlite", baselineFilename), baselineBody);
    writeFileSync(join(root, "sqlite", declarationFilename), declarationBody);
    const manifest = {
      schemaVersion: 2,
      migrations: [{
        provider: "sqlite",
        filename: baselineFilename,
        sha256: createHash("sha256").update(baselineBody).digest("hex"),
        operations: [],
        classification: "additive-or-declaration",
        rationale: "Test-only additive baseline.",
        freshInstallExempt: true,
        recoveryRequired: false,
        maxBackupAgeHours: 24,
        maxRestoreAgeHours: 24,
        preState: [],
        nonRecoveryProof: {
          kind: "reviewed-additive-declaration",
          verificationTest: "scripts/migration-recovery.test.ts",
          reviewedAt: "2026-09-01",
          why: "The baseline fixture is additive and scans to no operations.",
        },
      }],
      schemaDeclarations: [[
        "sqlite",
        declarationFilename,
        createHash("sha256").update(declarationBody).digest("hex"),
        ["delete-from"],
      ]],
      schemaDeclarationProof: {
        kind: "reviewed-schema-declaration",
        verificationTest: "scripts/migration-recovery.test.ts",
        reviewedAt: "2026-09-01",
        rationale: "Exact declaration-only test fixture.",
        why: "DELETE is a foreign-key declaration token, conservatively signaled by policy.",
      },
    };
    const manifestPath = join(root, "manifest.json");
    writeFileSync(manifestPath, JSON.stringify(manifest));
    expect(loadRecoveryManifest({ manifestPath, migrationsRoot: root }).schemaDeclarations)
      .toHaveLength(1);

    const missingProof = { ...manifest, schemaDeclarationProof: undefined };
    writeFileSync(manifestPath, JSON.stringify(missingProof));
    expect(reasonOf(() => loadRecoveryManifest({ manifestPath, migrationsRoot: root })))
      .toBe("invalid");

    const hashMismatch = structuredClone(manifest);
    hashMismatch.schemaDeclarations[0][2] = "0".repeat(64);
    writeFileSync(manifestPath, JSON.stringify(hashMismatch));
    expect(reasonOf(() => loadRecoveryManifest({ manifestPath, migrationsRoot: root })))
      .toBe("mismatch");
  });
});

describe("static scanner", () => {
  it("ignores comments and quoted false positives", () => {
    expect(scanDestructiveSql("-- DELETE FROM patients\nSELECT 'DROP TABLE x; UPDATE y SET z=1';")).toEqual([]);
    expect(scanDestructiveSql(`
      SELECT "owner's -- DELETE note", [DROP]]/* TABLE */], \`UPDATE\`\`--x\`,
             'DELETE /* UPDATE */ DROP TABLE';
      /* DELETE FROM jobs; */
    `)).toEqual([]);
    expect(scanDestructiveSql("CREATE TABLE child (parent_id TEXT REFERENCES parent(id) ON UPDATE CASCADE);")).toEqual(["update"]);
    expect(scanDestructiveSql("CREATE TABLE child (parent_id TEXT REFERENCES parent(id) ON DELETE CASCADE);")).toEqual(["delete-from"]);
    expect(scanDestructiveSql("CREATE TRIGGER t BEFORE UPDATE OF status ON jobs BEGIN SELECT 1; END;")).toEqual(["update"]);
    expect(scanDestructiveSql("CREATE TRIGGER t AFTER UPDATE OR DELETE ON jobs BEGIN SELECT 1; END;"))
      .toEqual(["update", "delete-from"]);
  });

  it("fails closed on nested or unterminated lexical constructs", () => {
    expect(scanDestructiveSql("/* outer /* nested */ DELETE FROM jobs; */"))
      .toEqual(["ambiguous-sql", "delete-from"]);
    expect(scanDestructiveSql("SELECT 'unterminated DELETE FROM jobs;")).toEqual(["ambiguous-sql"]);
    expect(scanDestructiveSql("SELECT \"unterminated UPDATE jobs SET x=1;")).toEqual(["ambiguous-sql"]);
    expect(scanDestructiveSql("/* unterminated DROP TABLE jobs;")).toEqual(["ambiguous-sql"]);
    expect(scanDestructiveSql("/* ordinary DELETE UPDATE DROP */ SELECT 1;")).toEqual([]);
  });

  it.each([
    ["DELETE FROM x;", "delete-from"],
    ["DELETE TOP (10) FROM [x];", "delete-from"],
    ["DELETE j FROM [jobs] AS j JOIN [old] o ON o.id=j.id;", "delete-from"],
    ["TRUNCATE TABLE x;", "truncate-table"],
    ["DROP TABLE x;", "drop-object"],
    ["DROP TABLE IF EXISTS \"old table\";", "drop-object"],
    ["ALTER TABLE x DROP COLUMN y;", "alter-table"],
    ["ALTER TABLE \"jobs\" DROP COLUMN `old_value`;", "alter-table"],
    ["UPDATE x SET y=1;", "update"],
    ["IF 1=1 BEGIN UPDATE TOP (5) [jobs] SET [status]=0; END;", "update"],
    ["UPDATE \"jobs\" SET \"status\"=0;", "update"],
    ["UPDATE `jobs` SET `status`=0;", "update"],
    ["UPDATE OR REPLACE jobs SET status='ready';", "update"],
    ["UPDATE jobs WITH (ROWLOCK) SET status='ready';", "update"],
    ["DELETE [jobs];", "delete-from"],
    ["DELETE TOP (10) [jobs];", "delete-from"],
    ["ALTER TABLE [jobs]\nDROP [old-column];", "alter-table"],
    ["CREATE TRIGGER t AFTER UPDATE ON jobs BEGIN UPDATE jobs SET status=0; END;", "update"],
    ["CREATE TRIGGER t AFTER INSERT ON jobs AS SET NOCOUNT ON\nUPDATE jobs SET status=0;", "update"],
    ["SET NOCOUNT ON UPDATE jobs SET status=0;", "update"],
    ["SET XACT_ABORT ON DELETE jobs;", "delete-from"],
    ["CREATE TABLE c (p INT REFERENCES p(id) ON UPDATE CASCADE); SET NOCOUNT ON UPDATE jobs SET x=1;", "update"],
    ["CREATE TABLE c (p INT REFERENCES p(id) ON DELETE CASCADE); SET XACT_ABORT ON DELETE jobs;", "delete-from"],
    ["ALTER TABLE jobs DROP CONSTRAINT c, COLUMN old_column;", "alter-table"],
    ["ALTER TABLE jobs DROP CONSTRAINT c,\nold_column;", "alter-table"],
    ["ALTER TABLE jobs DROP CONSTRAINT c, DROP COLUMN old_column;", "alter-table"],
    ["INSERT OR REPLACE INTO jobs(id) VALUES (1);", "replace"],
    ["REPLACE INTO jobs(id) VALUES (1);", "replace"],
    ["MERGE jobs AS j USING source AS s ON j.id=s.id WHEN MATCHED THEN DELETE;", "merge"],
    ["EXEC(@statement);", "dynamic-sql"],
  ])("detects %s", (sql, operation) => {
    expect(scanDestructiveSql(sql)).toContain(operation);
  });

  it("proves SQLite UPDATE OR REPLACE can destroy an existing row", () => {
    const db = new BetterSqlite3(":memory:");
    try {
      db.exec(`
        CREATE TABLE jobs (id INTEGER PRIMARY KEY, status TEXT UNIQUE);
        INSERT INTO jobs VALUES (1, 'queued'), (2, 'ready');
      `);
      const sql = "UPDATE OR REPLACE jobs SET status='ready' WHERE id=1;";
      db.exec(sql);
      expect(db.prepare("SELECT id, status FROM jobs ORDER BY id").all()).toEqual([
        { id: 1, status: "ready" },
      ]);
      expect(scanDestructiveSql(sql)).toContain("update");
      const { manifest } = artifactFixture();
      expect(reasonOf(() => deriveExpectedDestructiveSet([{
        filename: "0099_update_or_replace.sql",
        sha256: "a".repeat(64),
        body: sql,
      }], "sqlite", manifest))).toBe("mismatch");
    } finally {
      db.close();
    }
  });

  it("lexes an apostrophe in a quoted identifier and rejects the following real DELETE", () => {
    const db = new BetterSqlite3(":memory:");
    try {
      db.exec(`
        CREATE TABLE jobs (id INTEGER PRIMARY KEY, "owner's -- DELETE note" TEXT);
        INSERT INTO jobs VALUES (1, 'literal /* UPDATE */');
      `);
      const sql = `
        SELECT "owner's -- DELETE note" FROM jobs;
        DELETE FROM jobs;
      `;
      db.exec(sql);
      expect(db.prepare("SELECT COUNT(*) AS count FROM jobs").get()).toEqual({ count: 0 });
      expect(scanDestructiveSql(sql)).toContain("delete-from");
      const { manifest } = artifactFixture();
      expect(reasonOf(() => deriveExpectedDestructiveSet([{
        filename: "0099_quoted_identifier_then_delete.sql",
        sha256: "b".repeat(64),
        body: sql,
      }], "sqlite", manifest))).toBe("mismatch");
    } finally {
      db.close();
    }
  });

  it("requires classification for a zero-signal INSERT that SQLite resolves as REPLACE", () => {
    const db = new BetterSqlite3(":memory:");
    try {
      db.exec(`
        CREATE TABLE jobs (
          id INTEGER PRIMARY KEY,
          code TEXT UNIQUE ON CONFLICT REPLACE
        );
        INSERT INTO jobs VALUES (1, 'same');
      `);
      const sql = "INSERT INTO jobs VALUES (2, 'same');";
      expect(scanDestructiveSql(sql)).toEqual([]);
      db.exec(sql);
      expect(db.prepare("SELECT id, code FROM jobs").all()).toEqual([{ id: 2, code: "same" }]);
      const { manifest } = artifactFixture();
      expect(reasonOf(() => deriveExpectedDestructiveSet([{
        filename: "0099_schema_replace.sql",
        sha256: createHash("sha256").update(sql).digest("hex"),
        body: sql,
      }], "sqlite", manifest))).toBe("mismatch");
    } finally {
      db.close();
    }
  });
});

describe("exact set and canonical digests", () => {
  it("preserves pending order and binds hashes", () => {
    const { manifest, migration } = artifactFixture();
    manifest.migrations.push({
      provider: "mssql",
      filename: "0058_other.sql",
      sha256: "a".repeat(64),
      operations: [],
      classification: "additive-or-declaration",
      rationale: "Test-only zero-signal classification.",
      freshInstallExempt: true,
      recoveryRequired: false,
      maxBackupAgeHours: 24,
      maxRestoreAgeHours: 24,
      preState: [],
      nonRecoveryProof: {
        kind: "reviewed-additive-declaration",
        verificationTest: "scripts/migration-recovery.test.ts",
        reviewedAt: "2026-09-01",
        why: "The exact test body has an empty operation set.",
      },
    });
    const set = deriveExpectedDestructiveSet([
      { filename: "0058_other.sql", sha256: "a".repeat(64), body: "SELECT 1;" },
      { ...migration, body: "DROP TABLE scheduled_conversions;" },
    ], "mssql", manifest);
    expect(set).toEqual([migration]);
    expect(expectedSetDigest(set)).toBe(canonicalDigest(set));
    expect(createRecoveryRequest("mssql", "db", set, new Date(0)).digest).toBe(expectedSetDigest(set));
    expect(canonicalDigest({ b: 1, a: 2 })).toBe(canonicalDigest({ a: 2, b: 1 }));
  });

  it("refuses an undeclared destructive pending migration at runtime", () => {
    const { manifest } = artifactFixture();
    expect(reasonOf(() => deriveExpectedDestructiveSet([{
      filename: "0099_unreviewed.sql",
      sha256: "a".repeat(64),
      body: "IF 1=1 BEGIN UPDATE [patients] SET [status]=0; END;",
    }], "mssql", manifest))).toBe("mismatch");
  });

  it("refuses undeclared and hash-stale zero-signal pending migrations", () => {
    const { manifest } = artifactFixture();
    const body = "SELECT 1;";
    expect(reasonOf(() => deriveExpectedDestructiveSet([{
      filename: "0099_unreviewed.sql",
      sha256: createHash("sha256").update(body).digest("hex"),
      body,
    }], "mssql", manifest))).toBe("mismatch");

    manifest.migrations.push({
      provider: "mssql",
      filename: "0099_reviewed.sql",
      sha256: "a".repeat(64),
      operations: [],
      classification: "additive-or-declaration",
      rationale: "Test-only additive classification.",
      freshInstallExempt: true,
      recoveryRequired: false,
      maxBackupAgeHours: 24,
      maxRestoreAgeHours: 24,
      preState: [],
      nonRecoveryProof: {
        kind: "reviewed-additive-declaration",
        verificationTest: "scripts/migration-recovery.test.ts",
        reviewedAt: "2026-09-01",
        why: "The body scans to no operations.",
      },
    });
    expect(reasonOf(() => deriveExpectedDestructiveSet([{
      filename: "0099_reviewed.sql",
      sha256: "b".repeat(64),
      body,
    }], "mssql", manifest))).toBe("mismatch");
  });

  it.each([
    ["UPDATE OR REPLACE jobs SET status=0;"],
    ["UPDATE jobs WITH (ROWLOCK) SET status=0;"],
    ["DELETE [jobs];"],
    ["DELETE TOP (10) [jobs];"],
    ["ALTER TABLE [jobs] DROP [old-column];"],
    ["CREATE TRIGGER t AFTER UPDATE ON jobs BEGIN UPDATE jobs SET status=0; END;"],
    ["SET NOCOUNT ON UPDATE jobs SET status=0;"],
    ["SET XACT_ABORT ON DELETE jobs;"],
    ["ALTER TABLE jobs DROP CONSTRAINT c, COLUMN old_column;"],
    ["/* outer /* nested */ DELETE FROM jobs; */"],
  ])("refuses undeclared scanner signal at runtime: %s", (body) => {
    const { manifest } = artifactFixture();
    expect(reasonOf(() => deriveExpectedDestructiveSet([{
      filename: "0099_unreviewed.sql",
      sha256: "a".repeat(64),
      body,
    }], "mssql", manifest))).toBe("mismatch");
  });

  it.each([
    ["CREATE TABLE child (parent_id TEXT REFERENCES parent(id) ON UPDATE CASCADE ON DELETE SET NULL);"],
    ["CREATE TRIGGER t BEFORE UPDATE OF status ON jobs BEGIN SELECT 1; END;"],
    ["CREATE TRIGGER t AFTER UPDATE OR DELETE ON jobs BEGIN SELECT 1; END;"],
  ])("allows a declaration signal only through an exact reviewed manifest proof: %s", (body) => {
    const { manifest: base } = artifactFixture();
    const filename = "0099_declaration_only.sql";
    const sha256 = createHash("sha256").update(body).digest("hex");
    const manifest: RecoveryManifest = {
      ...base,
      schemaDeclarations: [{
        provider: "sqlite",
        filename,
        sha256,
        operations: scanDestructiveSql(body),
      }],
      schemaDeclarationProof: {
        kind: "reviewed-schema-declaration",
        verificationTest: "scripts/migration-recovery.test.ts",
        reviewedAt: "2026-09-01",
        rationale: "Exact declaration-only fixture.",
        why: "The fixture contains no executable row mutation.",
      },
    };
    expect(deriveExpectedDestructiveSet([{
      filename,
      sha256,
      body,
    }], "sqlite", manifest)).toEqual([]);
    expect(reasonOf(() => deriveExpectedDestructiveSet([{
      filename,
      sha256: "a".repeat(64),
      body,
    }], "sqlite", manifest))).toBe("mismatch");
  });

  it("rejects a declaration signal when its reviewed proof is missing", () => {
    const { manifest } = artifactFixture();
    const body = "CREATE TRIGGER t BEFORE UPDATE ON jobs BEGIN SELECT 1; END;";
    expect(reasonOf(() => deriveExpectedDestructiveSet([{
      filename: "0099_declaration_only.sql",
      sha256: createHash("sha256").update(body).digest("hex"),
      body,
    }], "sqlite", manifest))).toBe("mismatch");
  });

  it("rejects request digest tampering with a typed mismatch", () => {
    const { migration } = artifactFixture();
    const request = createRecoveryRequest("mssql", MSSQL_TARGET, [migration]);
    expect(validateRecoveryRequest(request)).toEqual(request);
    expect(reasonOf(() => validateRecoveryRequest({ ...request, digest: "0".repeat(64) }))).toBe("mismatch");
    expect(reasonOf(() => validateRecoveryRequest({ ...request, unexpected: true }))).toBe("malformed");
  });

  it("normalizes driver-shaped dates, bigints, and byte arrays without collisions", () => {
    const first = [{ id: 1n, at: new Date("2026-01-01T00:00:00.000Z"), digest: Buffer.from([0, 1]) }];
    const laterDate = [{ id: 1n, at: new Date("2026-01-02T00:00:00.000Z"), digest: Buffer.from([0, 1]) }];
    const laterId = [{ id: 2n, at: new Date("2026-01-01T00:00:00.000Z"), digest: new Uint8Array([0, 1]) }];
    expect(canonicalDigest(first)).not.toBe(canonicalDigest(laterDate));
    expect(canonicalDigest(first)).not.toBe(canonicalDigest(laterId));
    expect(canonicalDigest(first)).toBe(canonicalDigest([
      { digest: new Uint8Array([0, 1]), at: new Date("2026-01-01T00:00:00.000Z"), id: 1n },
    ]));
    expect(() => canonicalDigest({ value: Number.NaN })).toThrow(/non-finite/);
    expect(() => canonicalDigest({ value: undefined })).toThrow(/rejects undefined/);
  });
});

describe("recovery evidence gate", () => {
  it("securely inspects an artifact without returning its path", () => {
    const fixture = artifactFixture();
    const inspected = inspectBackupArtifact(fixture.path);
    expect(inspected).toEqual({
      artifactFilename: "backup.enc",
      sha256: fixture.evidence.backup.sha256,
      bytes: fixture.bytes.length,
      mtime: fixture.now.toISOString(),
    });
    expect(inspected).not.toHaveProperty("path");
  });

  it("creates exact evidence from a validated request and actual artifact", () => {
    const fixture = artifactFixture();
    const artifactTime = new Date("2026-09-01T10:00:00.000Z");
    utimesSync(fixture.path, artifactTime, artifactTime);
    const request = createRecoveryRequest("mssql", MSSQL_TARGET, [fixture.migration],
      new Date("2026-09-01T09:00:00.000Z"));
    const generated = createRecoveryEvidence({
      request,
      backupArtifactPath: fixture.path,
      restoredBackupArtifact: inspectBackupArtifact(fixture.path),
      restoredTargetDatabaseId: MSSQL_TARGET,
      restoreEnvironment: "isolated-restore",
      verifier: "operator-a",
      restoreStartedAt: "2026-09-01T10:35:00.000Z",
      restoreCompletedAt: "2026-09-01T10:45:00.000Z",
      restoreExpiresAt: "2026-09-03T10:45:00.000Z",
      measuredRestoreMs: 600_000,
      verifiedEncryption: MSSQL_ENCRYPTION,
    });
    expect(generated.migrations).toEqual(request.migrations);
    expect(generated.backup.snapshotCreatedAt).toBe(MSSQL_ENCRYPTION.backupFinishedAt);
    expect(generated.backup.artifactMtime).toBe(artifactTime.toISOString());
    expect(generated.backup.sha256).toBe(generated.restoreDrill.backupSha256);
    expect(JSON.stringify(generated)).not.toContain(fixture.path);
    expect(validateRecoveryEvidence({
      evidence: generated,
      provider: "mssql",
      targetDatabaseId: MSSQL_TARGET,
      expectedMigrations: [fixture.migration],
      manifest: fixture.manifest,
      backupArtifactPath: fixture.path,
      now: fixture.now,
    })).toEqual(generated);
  });

  it("rejects evidence creation for a different restored target", () => {
    const fixture = artifactFixture();
    const request = createRecoveryRequest("mssql", MSSQL_TARGET, [fixture.migration]);
    expect(reasonOf(() => createRecoveryEvidence({
      request,
      backupArtifactPath: fixture.path,
      restoredBackupArtifact: inspectBackupArtifact(fixture.path),
      restoredTargetDatabaseId: "wrong-db",
      restoreEnvironment: "isolated",
      verifier: "operator",
      restoreStartedAt: "2026-09-01T10:35:00.000Z",
      restoreCompletedAt: "2026-09-01T10:45:00.000Z",
      restoreExpiresAt: "2026-09-03T10:45:00.000Z",
      measuredRestoreMs: 600_000,
      verifiedEncryption: MSSQL_ENCRYPTION,
    }))).toBe("mismatch");
  });

  it("rejects arbitrary encryption labels and old evidence", () => {
    const fixture = artifactFixture();
    const arbitrary = structuredClone(fixture.evidence);
    arbitrary.backup.encryption.method = "operator-says-encrypted";
    arbitrary.backup.encryption.keyReference = "arbitrary-label";
    expect(recoveryEvidenceSchema.safeParse(arbitrary).success).toBe(false);
    expect(recoveryEvidenceSchema.safeParse({ ...fixture.evidence, schemaVersion: 1 }).success).toBe(false);
  });

  it("rejects cross-provider and database-identity encryption proofs", () => {
    const fixture = artifactFixture();
    const mssqlRequest = createRecoveryRequest("mssql", MSSQL_TARGET, [fixture.migration]);
    const common = {
      backupArtifactPath: fixture.path,
      restoredBackupArtifact: inspectBackupArtifact(fixture.path),
      restoredTargetDatabaseId: MSSQL_TARGET,
      restoreEnvironment: "isolated",
      verifier: "operator",
      restoreStartedAt: "2026-09-01T10:35:00.000Z",
      restoreCompletedAt: "2026-09-01T10:45:00.000Z",
      restoreExpiresAt: "2026-09-03T10:45:00.000Z",
      measuredRestoreMs: 600_000,
    };
    expect(reasonOf(() => createRecoveryEvidence({
      ...common,
      request: mssqlRequest,
      verifiedEncryption: {
        kind: "sqlite-aes-256-gcm-container",
        containerVersion: 1,
        authenticated: true,
        keyReference: "sqlite-key",
        plaintextSha256: "a".repeat(64),
        databaseIdentity: MSSQL_TARGET,
        containerCreatedAt: "2026-09-01T10:00:00.000Z",
      },
    }))).toBe("mismatch");
    expect(reasonOf(() => createRecoveryEvidence({
      ...common,
      request: mssqlRequest,
      verifiedEncryption: {
        ...MSSQL_ENCRYPTION,
        backupFamilyGuid: "223e4567-e89b-42d3-a456-426614174000",
      },
    }))).toBe("mismatch");

    const sqliteRequest = createRecoveryRequest("sqlite", "sqlite-db-a", [fixture.migration]);
    expect(reasonOf(() => createRecoveryEvidence({
      ...common,
      request: sqliteRequest,
      restoredTargetDatabaseId: "sqlite-db-a",
      verifiedEncryption: {
        kind: "sqlite-aes-256-gcm-container",
        containerVersion: 1,
        authenticated: true,
        keyReference: "sqlite-key",
        plaintextSha256: "a".repeat(64),
        databaseIdentity: "sqlite-db-b",
        containerCreatedAt: "2026-09-01T10:00:00.000Z",
      },
    }))).toBe("mismatch");
  });

  it("rejects replacement after the restored artifact was inspected", () => {
    const fixture = artifactFixture();
    const restoredBackupArtifact = inspectBackupArtifact(fixture.path);
    writeFileSync(fixture.path, Buffer.alloc(fixture.bytes.length, 7));
    utimesSync(fixture.path, fixture.now, fixture.now);
    const request = createRecoveryRequest("mssql", MSSQL_TARGET, [fixture.migration]);
    expect(reasonOf(() => createRecoveryEvidence({
      request,
      backupArtifactPath: fixture.path,
      restoredBackupArtifact,
      restoredTargetDatabaseId: MSSQL_TARGET,
      restoreEnvironment: "isolated",
      verifier: "operator",
      restoreStartedAt: "2026-09-01T10:35:00.000Z",
      restoreCompletedAt: "2026-09-01T10:45:00.000Z",
      restoreExpiresAt: "2026-09-03T10:45:00.000Z",
      measuredRestoreMs: 600_000,
      verifiedEncryption: MSSQL_ENCRYPTION,
    }))).toBe("mismatch");
  });

  it("accepts matching fresh evidence and actual artifact", () => {
    const fixture = artifactFixture();
    const result = validateRecoveryEvidence({
      evidence: fixture.evidence, provider: "mssql", targetDatabaseId: MSSQL_TARGET,
      expectedMigrations: [fixture.migration], manifest: fixture.manifest,
      backupArtifactPath: fixture.path, now: fixture.now,
    });
    expect(result).toEqual(fixture.evidence);
    expect(evidenceDigest(result)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("distinguishes missing, malformed, stale, mismatch, and invalid evidence", () => {
    const fixture = artifactFixture();
    const base = {
      provider: "mssql" as const, targetDatabaseId: MSSQL_TARGET,
      expectedMigrations: [fixture.migration], manifest: fixture.manifest, now: fixture.now,
    };
    expect(reasonOf(() => validateRecoveryEvidence({ ...base, evidence: fixture.evidence, backupArtifactPath: `${fixture.path}.missing` }))).toBe("missing");
    expect(reasonOf(() => validateRecoveryEvidence({ ...base, evidence: {}, backupArtifactPath: fixture.path }))).toBe("malformed");
    const stale = structuredClone(fixture.evidence);
    stale.backup.snapshotCreatedAt = "2026-08-01T00:00:00.000Z";
    if (stale.backup.encryption.kind === "mssql-backup-header") {
      stale.backup.encryption.backupStartedAt = "2026-07-31T23:55:00.000Z";
      stale.backup.encryption.backupFinishedAt = stale.backup.snapshotCreatedAt;
    }
    expect(reasonOf(() => validateRecoveryEvidence({ ...base, evidence: stale, backupArtifactPath: fixture.path }))).toBe("stale");
    const mismatch = structuredClone(fixture.evidence);
    mismatch.backup.bytes++;
    expect(reasonOf(() => validateRecoveryEvidence({ ...base, evidence: mismatch, backupArtifactPath: fixture.path }))).toBe("mismatch");
    const link = join(temporaryDirectory(), "backup.enc");
    symlinkSync(fixture.path, link);
    expect(reasonOf(() => validateRecoveryEvidence({ ...base, evidence: fixture.evidence, backupArtifactPath: link }))).toBe("invalid");
  });

  it("checks artifact digest and mtime independently", () => {
    const fixture = artifactFixture();
    const input = {
      evidence: fixture.evidence, provider: "mssql" as const, targetDatabaseId: MSSQL_TARGET,
      expectedMigrations: [fixture.migration], manifest: fixture.manifest,
      backupArtifactPath: fixture.path, now: fixture.now,
    };
    writeFileSync(fixture.path, Buffer.alloc(fixture.bytes.length, 1));
    utimesSync(fixture.path, fixture.now, fixture.now);
    expect(reasonOf(() => validateRecoveryEvidence(input))).toBe("mismatch");
    writeFileSync(fixture.path, fixture.bytes);
    utimesSync(fixture.path, new Date("2026-08-01"), new Date("2026-08-01"));
    expect(reasonOf(() => validateRecoveryEvidence(input))).toBe("mismatch");
  });

  it("rejects unknown and credential-like fields through strict objects", () => {
    const fixture = artifactFixture();
    expect(recoveryEvidenceSchema.safeParse({ ...fixture.evidence, password: "do-not-accept" }).success).toBe(false);
    expect(recoveryEvidenceSchema.safeParse({
      ...fixture.evidence,
      backup: { ...fixture.evidence.backup, accessToken: "do-not-accept" },
    }).success).toBe(false);
  });

  it("rejects expired restore evidence", () => {
    const fixture = artifactFixture();
    const expired = structuredClone(fixture.evidence);
    expired.restoreDrill.expiresAt = "2026-09-01T11:30:00.000Z";
    expect(reasonOf(() => validateRecoveryEvidence({
      evidence: expired, provider: "mssql", targetDatabaseId: MSSQL_TARGET,
      expectedMigrations: [fixture.migration], manifest: fixture.manifest,
      backupArtifactPath: fixture.path, now: fixture.now,
    }))).toBe("stale");
  });

  it("uses verified snapshot time rather than a freshly copied artifact mtime", () => {
    const fixture = artifactFixture(); // artifact mtime is today
    const oldMssql = structuredClone(fixture.evidence);
    oldMssql.backup.snapshotCreatedAt = "2026-08-01T10:00:00.000Z";
    if (oldMssql.backup.encryption.kind === "mssql-backup-header") {
      oldMssql.backup.encryption.backupStartedAt = "2026-08-01T09:55:00.000Z";
      oldMssql.backup.encryption.backupFinishedAt = oldMssql.backup.snapshotCreatedAt;
    }
    expect(reasonOf(() => validateRecoveryEvidence({
      evidence: oldMssql, provider: "mssql", targetDatabaseId: MSSQL_TARGET,
      expectedMigrations: [fixture.migration], manifest: fixture.manifest,
      backupArtifactPath: fixture.path, now: fixture.now,
    }))).toBe("stale");

    const sqliteMigration = { ...fixture.migration, provider: "sqlite" as const };
    const sqliteManifest: RecoveryManifest = {
      schemaVersion: 2,
      migrations: [{
        ...fixture.manifest.migrations[0],
        ...sqliteMigration,
      }],
    };
    const request = createRecoveryRequest("sqlite", "sqlite-db-a", [sqliteMigration]);
    const makeSqlite = (containerCreatedAt: string) => createRecoveryEvidence({
      request,
      backupArtifactPath: fixture.path,
      restoredBackupArtifact: inspectBackupArtifact(fixture.path),
      restoredTargetDatabaseId: "sqlite-db-a",
      restoreEnvironment: "isolated",
      verifier: "operator",
      restoreStartedAt: "2026-09-01T10:35:00.000Z",
      restoreCompletedAt: "2026-09-01T10:45:00.000Z",
      restoreExpiresAt: "2026-09-03T10:45:00.000Z",
      measuredRestoreMs: 600_000,
      verifiedEncryption: {
        kind: "sqlite-aes-256-gcm-container",
        containerVersion: 1,
        authenticated: true,
        keyReference: "sqlite-key",
        plaintextSha256: "a".repeat(64),
        databaseIdentity: "sqlite-db-a",
        containerCreatedAt,
      },
    });
    expect(reasonOf(() => validateRecoveryEvidence({
      evidence: makeSqlite("2026-08-01T10:00:00.000Z"),
      provider: "sqlite", targetDatabaseId: "sqlite-db-a",
      expectedMigrations: [sqliteMigration], manifest: sqliteManifest,
      backupArtifactPath: fixture.path, now: fixture.now,
    }))).toBe("stale");
    expect(validateRecoveryEvidence({
      evidence: makeSqlite("2026-09-01T10:00:00.000Z"),
      provider: "sqlite", targetDatabaseId: "sqlite-db-a",
      expectedMigrations: [sqliteMigration], manifest: sqliteManifest,
      backupArtifactPath: fixture.path, now: fixture.now,
    }).backup.artifactMtime).toBe(fixture.now.toISOString());
  });

  it("rejects mismatched and future verified snapshot timestamps", () => {
    const fixture = artifactFixture();
    const mismatch = structuredClone(fixture.evidence);
    mismatch.backup.snapshotCreatedAt = "2026-09-01T10:01:00.000Z";
    expect(recoveryEvidenceSchema.safeParse(mismatch).success).toBe(false);
    const future = structuredClone(fixture.evidence);
    future.backup.snapshotCreatedAt = "2026-09-02T10:00:00.000Z";
    if (future.backup.encryption.kind === "mssql-backup-header") {
      future.backup.encryption.backupStartedAt = "2026-09-02T09:55:00.000Z";
      future.backup.encryption.backupFinishedAt = future.backup.snapshotCreatedAt;
    }
    expect(reasonOf(() => validateRecoveryEvidence({
      evidence: future, provider: "mssql", targetDatabaseId: MSSQL_TARGET,
      expectedMigrations: [fixture.migration], manifest: fixture.manifest,
      backupArtifactPath: fixture.path, now: fixture.now,
    }))).toBe("invalid");
  });

  it("rejects reversed, self-extended, and inconsistent timelines", () => {
    const fixture = artifactFixture();
    const validate = (evidence: RecoveryEvidence) => reasonOf(() => validateRecoveryEvidence({
      evidence, provider: "mssql", targetDatabaseId: MSSQL_TARGET,
      expectedMigrations: [fixture.migration], manifest: fixture.manifest,
      backupArtifactPath: fixture.path, now: fixture.now,
    }));
    const reversedBackup = structuredClone(fixture.evidence);
    reversedBackup.backup.snapshotCreatedAt = "2026-09-01T10:40:01.000Z";
    if (reversedBackup.backup.encryption.kind === "mssql-backup-header") {
      reversedBackup.backup.encryption.backupFinishedAt = reversedBackup.backup.snapshotCreatedAt;
    }
    expect(validate(reversedBackup)).toBe("invalid");
    const reversedRestore = structuredClone(fixture.evidence);
    reversedRestore.restoreDrill.startedAt = "2026-09-01T10:46:00.000Z";
    expect(validate(reversedRestore)).toBe("invalid");
    const issuedTooEarly = structuredClone(fixture.evidence);
    issuedTooEarly.issuedAt = "2026-09-01T10:30:00.000Z";
    expect(validate(issuedTooEarly)).toBe("invalid");
    const selfExtended = structuredClone(fixture.evidence);
    selfExtended.restoreDrill.expiresAt = "2026-09-03T10:45:01.000Z";
    expect(validate(selfExtended)).toBe("invalid");
    const wrongDuration = structuredClone(fixture.evidence);
    wrongDuration.restoreDrill.measuredRestoreMs = 1;
    expect(validate(wrongDuration)).toBe("invalid");
  });

  it("rejects a zero-byte backup declaration", () => {
    const fixture = artifactFixture();
    const zero = structuredClone(fixture.evidence) as RecoveryEvidence & { backup: { bytes: number } };
    zero.backup.bytes = 0;
    expect(recoveryEvidenceSchema.safeParse(zero).success).toBe(false);
  });
});

describe("pre-state reports", () => {
  it("bounds and hashes selected columns without returning raw rows", () => {
    const report = buildPreStateReportEntry({
      name: "affected",
      countSql: "SELECT COUNT(*) FROM jobs;",
      rowsSql: "SELECT id, status FROM jobs ORDER BY id;",
      maxRows: 1,
      checksumColumns: ["id", "status"],
    }, 2, [{ id: "private-id", status: "queued", forbidden: "raw PHI" }, { id: "second", status: "done" }]);
    expect(report).toMatchObject({ rowCount: 2, sampledRows: 1, truncated: true, columns: ["id", "status"] });
    expect(JSON.stringify(report)).not.toContain("private-id");
    expect(JSON.stringify(report)).not.toContain("raw PHI");
    expect(report.checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it("strictly validates complete reports when writing and reading", () => {
    const directory = temporaryDirectory();
    const path = join(directory, "prestate.json");
    const report = {
      schemaVersion: 2 as const,
      provider: "mssql" as const,
      targetDatabaseId: "customer-db-7",
      evidenceDigest: "a".repeat(64),
      expectedMigrations: [{
        filename: "0059_drop_scheduled_conversions.sql",
        sha256: "4a6d279e4a986cbe3f88f5e9e12dcc7d9839a6ab9bb4e97e0353e46cb881f385",
      }],
      expectedMigrationsDigest: expectedSetDigest([{
        provider: "mssql",
        filename: "0059_drop_scheduled_conversions.sql",
        sha256: "4a6d279e4a986cbe3f88f5e9e12dcc7d9839a6ab9bb4e97e0353e46cb881f385",
      }]),
      migration: {
        filename: "0059_drop_scheduled_conversions.sql",
        sha256: "4a6d279e4a986cbe3f88f5e9e12dcc7d9839a6ab9bb4e97e0353e46cb881f385",
      },
      createdAt: "2026-09-01T11:00:00.000Z",
      probes: [{
        name: "scheduled",
        rowCount: 2,
        sampledRows: 2,
        truncated: false,
        algorithm: "sha256-canonical-json-v1" as const,
        columns: ["id"],
        checksum: "b".repeat(64),
      }],
    };
    writePreStateReport(path, report);
    expect(readJsonFileStrict(path)).toEqual(report);
    expect(() => writePreStateReport(path, {
      ...report,
      rawRows: [{ id: "must-not-write" }],
    })).toThrow();
    expect(() => writePreStateReport(path, {
      ...report,
      probes: [{ ...report.probes[0], rowsSql: "SELECT secret FROM patients" }],
    })).toThrow();
  });

  it("binds multi-migration reports to ordered expected set and current migration", () => {
    const expectedMigrations = [
      { filename: "0023_abac_approvals.sql", sha256: "1".repeat(64) },
      { filename: "0059_drop_scheduled_conversions.sql", sha256: "2".repeat(64) },
    ];
    const digest = expectedSetDigest(expectedMigrations.map((migration) => ({
      provider: "mssql" as const,
      ...migration,
    })));
    const report = {
      schemaVersion: 2,
      provider: "mssql",
      targetDatabaseId: MSSQL_TARGET,
      evidenceDigest: "a".repeat(64),
      expectedMigrations,
      expectedMigrationsDigest: digest,
      migration: expectedMigrations[1],
      createdAt: "2026-09-01T11:00:00.000Z",
      probes: [],
    };
    expect(preStateReportSchema.safeParse(report).success).toBe(true);
    expect(preStateReportSchema.safeParse({
      ...report,
      expectedMigrationsDigest: "f".repeat(64),
    }).success).toBe(false);
    expect(preStateReportSchema.safeParse({
      ...report,
      expectedMigrations: [...expectedMigrations].reverse(),
    }).success).toBe(false);
    expect(preStateReportSchema.safeParse({
      ...report,
      expectedMigrations: [expectedMigrations[0]],
      expectedMigrationsDigest: expectedSetDigest([{
        provider: "mssql",
        ...expectedMigrations[0],
      }]),
    }).success).toBe(false);
    expect(preStateReportSchema.safeParse({
      ...report,
      expectedMigrations: [expectedMigrations[0], expectedMigrations[0]],
      expectedMigrationsDigest: expectedSetDigest([
        { provider: "mssql", ...expectedMigrations[0] },
        { provider: "mssql", ...expectedMigrations[0] },
      ]),
      migration: expectedMigrations[0],
    }).success).toBe(false);
    expect(preStateReportSchema.safeParse({
      ...report,
      expectedMigrations: [],
      expectedMigrationsDigest: expectedSetDigest([]),
    }).success).toBe(false);
  });

  it("rejects JSON symlinks without following them", () => {
    const directory = temporaryDirectory();
    const target = join(directory, "target.json");
    const link = join(directory, "link.json");
    writeFileSync(target, JSON.stringify({ safe: true }));
    symlinkSync(target, link);
    expect(reasonOf(() => readJsonFileStrict(link))).toBe("invalid");
  });
});