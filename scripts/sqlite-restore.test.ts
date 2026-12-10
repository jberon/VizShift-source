import BetterSqlite3 from "better-sqlite3";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createRecoveryRequest,
  inspectBackupArtifact,
  loadRecoveryManifest,
  validateRecoveryEvidence,
} from "./migration-recovery";
import {
  createPrivateSqliteRecoveryStaging,
  decryptSqliteBackup,
  encryptSqliteBackup,
} from "./sqlite-encrypted-backup";
import { ensureSqliteDatabaseIdentity, ensureSqliteLedger } from "./sqlite-migrate";
import {
  createSqliteRestoreEvidence,
  installSqliteEvidenceTarget,
  resolveSqliteRestoreEvidenceOptions,
} from "./sqlite-restore";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "sqlite-restore-evidence-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("SQLite recovery evidence helpers", () => {
  it("never touches a target or sidecars that appear after validation", () => {
    const target = join(dir, "raced.db");
    const stagingDir = createPrivateSqliteRecoveryStaging(dir);
    const staged = join(stagingDir, "restored.db");
    writeFileSync(staged, "owned staged bytes");
    let targetBytes = Buffer.alloc(0);
    const walBytes = Buffer.from("competing wal sentinel");
    const shmBytes = Buffer.from("competing shm sentinel");
    expect(() => installSqliteEvidenceTarget({
      stagedPath: staged,
      targetPath: target,
      afterTargetValidation: () => {
        const competing = new BetterSqlite3(target);
        competing.exec(
          "CREATE TABLE sentinel (value TEXT); INSERT INTO sentinel VALUES ('newer-live')",
        );
        competing.close();
        targetBytes = readFileSync(target);
        writeFileSync(`${target}-wal`, walBytes);
        writeFileSync(`${target}-shm`, shmBytes);
      },
    })).toThrow(/appeared before installation/i);
    expect(readFileSync(target)).toEqual(targetBytes);
    expect(readFileSync(`${target}-wal`)).toEqual(walBytes);
    expect(readFileSync(`${target}-shm`)).toEqual(shmBytes);
    expect(readFileSync(staged, "utf8")).toBe("owned staged bytes");
  });

  it("uses unique private staging and collision losers mutate no files", async () => {
    const target = join(dir, "winner.db");
    const firstDir = createPrivateSqliteRecoveryStaging(dir);
    const secondDir = createPrivateSqliteRecoveryStaging(dir);
    expect(firstDir).not.toBe(secondDir);
    const first = join(firstDir, "restored.db");
    const second = join(secondDir, "restored.db");
    writeFileSync(first, "first invocation");
    writeFileSync(second, "second invocation");
    const outcomes = await Promise.allSettled([
      Promise.resolve().then(() => installSqliteEvidenceTarget({
        stagedPath: first, targetPath: target,
      })),
      Promise.resolve().then(() => installSqliteEvidenceTarget({
        stagedPath: second, targetPath: target,
      })),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);
    expect(["first invocation", "second invocation"]).toContain(
      readFileSync(target, "utf8"),
    );
    expect(readFileSync(first, "utf8")).toBe("first invocation");
    expect(readFileSync(second, "utf8")).toBe("second invocation");
  });

  it("CLI evidence mode requires a new explicit non-live target", async () => {
    const livePath = join(dir, "live.db");
    const sourcePath = join(dir, "snapshot.db");
    const encryptedPath = join(dir, "snapshot.db.enc");
    const keyFile = join(dir, "key");
    const requestPath = join(dir, "request.json");
    const evidencePath = join(dir, "evidence.json");
    const disposableDir = join(dir, "disposable");
    const explicitTarget = join(disposableDir, "restored.db");
    writeFileSync(keyFile, Buffer.alloc(32, 5), { mode: 0o600 });
    const live = new BetterSqlite3(livePath);
    live.exec("CREATE TABLE sentinel (value TEXT); INSERT INTO sentinel VALUES ('newer-live')");
    live.close();
    const source = new BetterSqlite3(sourcePath);
    ensureSqliteLedger(source);
    const identity = ensureSqliteDatabaseIdentity(source);
    source.exec("CREATE TABLE sentinel (value TEXT); INSERT INTO sentinel VALUES ('older-snapshot')");
    source.close();
    await encryptSqliteBackup({
      plaintextPath: sourcePath,
      outputPath: encryptedPath,
      keyFile,
      keyReference: "cli-key",
    });
    const manifest = loadRecoveryManifest();
    const listed = manifest.migrations.find((migration) =>
      migration.provider === "sqlite" &&
      migration.filename === "0011_chat_owner_required.sql"
    )!;
    writeFileSync(requestPath, JSON.stringify(createRecoveryRequest(
      "sqlite",
      identity,
      [{ provider: "sqlite", filename: listed.filename, sha256: listed.sha256 }],
    )));
    const liveBytes = readFileSync(livePath);
    const baseArgs = [
      "scripts/sqlite-restore.ts",
      "--from", encryptedPath,
      "--yes",
      "--recovery-request", requestPath,
      "--evidence-out", evidencePath,
      "--verifier", "cli-reviewer",
      "--restore-environment", "disposable-cli",
      "--encryption-key-file", keyFile,
      "--encryption-key-reference", "cli-key",
    ];
    const env = {
      ...process.env,
      DB_PROVIDER: "sqlite",
      SQLITE_DB_PATH: livePath,
      VIZSHIFT_DATA_DIR: disposableDir,
    };
    const tsx = join(process.cwd(), "node_modules", ".bin", "tsx");
    const withoutTarget = spawnSync(tsx, baseArgs, {
      cwd: process.cwd(), env, encoding: "utf8",
    });
    expect(withoutTarget.status).not.toBe(0);
    expect(`${withoutTarget.stderr}${withoutTarget.stdout}`).toMatch(/requires --target/i);
    expect(readFileSync(livePath)).toEqual(liveBytes);

    const successful = spawnSync(
      tsx,
      [...baseArgs, "--target", explicitTarget],
      { cwd: process.cwd(), env, encoding: "utf8" },
    );
    expect(successful.status, successful.stderr).toBe(0);
    expect(readFileSync(livePath)).toEqual(liveBytes);
    const restored = new BetterSqlite3(explicitTarget, { readonly: true });
    expect(restored.prepare("SELECT value FROM sentinel").pluck().get())
      .toBe("older-snapshot");
    restored.close();

    const existing = spawnSync(
      tsx,
      [...baseArgs, "--target", explicitTarget],
      { cwd: process.cwd(), env, encoding: "utf8" },
    );
    expect(existing.status).not.toBe(0);
    const alias = join(dir, "live-alias.db");
    symlinkSync(livePath, alias);
    const aliased = spawnSync(
      tsx,
      [...baseArgs, "--target", alias],
      { cwd: process.cwd(), env, encoding: "utf8" },
    );
    expect(aliased.status).not.toBe(0);
    expect(readFileSync(livePath)).toEqual(liveBytes);
  }, 60_000);

  it("rejects stale authenticated snapshot time despite a freshly copied artifact", async () => {
    const source = join(dir, "source.db");
    const encrypted = join(dir, "old.db.enc");
    const copied = join(dir, "copied.db.enc");
    const restored = join(dir, "restored.db");
    const keyFile = join(dir, "key");
    const evidenceOutputPath = join(dir, "evidence.json");
    writeFileSync(keyFile, Buffer.alloc(32, 9), { mode: 0o600 });
    const db = new BetterSqlite3(source);
    ensureSqliteLedger(db);
    const identity = ensureSqliteDatabaseIdentity(db);
    db.close();
    const now = new Date();
    await encryptSqliteBackup({
      plaintextPath: source,
      outputPath: encrypted,
      keyFile,
      keyReference: "snapshot-key",
      now: new Date(now.getTime() - 8 * 24 * 60 * 60 * 1_000),
    });
    copyFileSync(encrypted, copied);
    utimesSync(copied, now, now);
    const decrypted = await decryptSqliteBackup({
      encryptedPath: copied,
      outputPath: restored,
      keyFile,
      keyReference: "snapshot-key",
    });
    const manifest = loadRecoveryManifest();
    const listed = manifest.migrations.find((migration) =>
      migration.provider === "sqlite" &&
      migration.filename === "0011_chat_owner_required.sql"
    )!;
    const expected = [{
      provider: "sqlite" as const,
      filename: listed.filename,
      sha256: listed.sha256,
    }];
    const request = createRecoveryRequest("sqlite", identity, expected, now);
    const options = resolveSqliteRestoreEvidenceOptions({
      requestPath: join(dir, "request.json"),
      evidenceOutputPath,
      verifier: "dba",
      restoreEnvironment: "disposable",
      encryptionKeyFile: keyFile,
      encryptionKeyReference: "snapshot-key",
      validityHours: "24",
    }, {})!;
    createSqliteRestoreEvidence({
      options,
      request,
      backupPath: copied,
      restoredDbPath: restored,
      startedAt: new Date(now.getTime() - 1_000),
      completedAt: now,
      verifiedEncryption: decrypted.verifiedEncryption,
      restoredBackupArtifact: decrypted.encryptedArtifact,
    });
    const evidence = JSON.parse(
      readFileSync(evidenceOutputPath, "utf8"),
    );
    expect(evidence.backup.artifactMtime).toBe(
      inspectBackupArtifact(copied).mtime,
    );
    expect(evidence.backup.snapshotCreatedAt).toBe(
      decrypted.header.createdAt,
    );
    expect(() => validateRecoveryEvidence({
      evidence,
      provider: "sqlite",
      targetDatabaseId: identity,
      expectedMigrations: expected,
      manifest,
      backupArtifactPath: copied,
      now,
    })).toThrow(/stale/i);
  });

  it("requires paired paths, complete attestations, and bounded validity", () => {
    expect(resolveSqliteRestoreEvidenceOptions({}, {})).toBeNull();
    expect(() => resolveSqliteRestoreEvidenceOptions({ requestPath: "request.json" }, {}))
      .toThrow(/supplied together/);
    expect(() => resolveSqliteRestoreEvidenceOptions({
      requestPath: "request.json",
      evidenceOutputPath: "evidence.json",
      verifier: "dba",
      restoreEnvironment: "disposable",
      encryptionKeyFile: "key",
      encryptionKeyReference: "key-label",
      validityHours: "169",
    }, {})).toThrow(/no more than 168/);
  });

  it("writes evidence only for an exact durable restored identity", () => {
    const source = join(dir, "backup.db");
    const encrypted = join(dir, "backup.db.enc");
    const target = join(dir, "restored.db");
    const evidenceOutputPath = join(dir, "evidence.json");
    const db = new BetterSqlite3(source);
    ensureSqliteLedger(db);
    const identity = ensureSqliteDatabaseIdentity(db);
    db.exec("CREATE TABLE example (id INTEGER PRIMARY KEY)");
    db.close();
    copyFileSync(source, target);
    writeFileSync(encrypted, "authenticated artifact fixture");
    const migration = { provider: "sqlite" as const, filename: "9999_destructive.sql", sha256: "a".repeat(64) };
    const request = createRecoveryRequest("sqlite", identity, [migration]);
    const options = resolveSqliteRestoreEvidenceOptions({
      requestPath: join(dir, "request.json"),
      evidenceOutputPath,
      verifier: "dba",
      restoreEnvironment: "disposable",
      encryptionKeyFile: "key",
      encryptionKeyReference: "key-label",
      validityHours: "24",
    }, {})!;
    const completedAt = new Date();
    expect(createSqliteRestoreEvidence({
      options,
      request,
      backupPath: encrypted,
      restoredDbPath: target,
      startedAt: new Date(completedAt.getTime() - 1_000),
      completedAt,
      verifiedEncryption: {
        kind: "sqlite-aes-256-gcm-container",
        containerVersion: 1,
        authenticated: true,
        keyReference: "key-label",
        plaintextSha256: "b".repeat(64),
        databaseIdentity: identity,
        containerCreatedAt: completedAt.toISOString(),
      },
      restoredBackupArtifact: inspectBackupArtifact(encrypted),
    }).digest).toMatch(/^[0-9a-f]{64}$/);
    expect(existsSync(evidenceOutputPath)).toBe(true);

    rmSync(evidenceOutputPath);
    const wrong = createRecoveryRequest("sqlite", "sqlite:123e4567-e89b-42d3-a456-426614174000", [migration]);
    expect(() => createSqliteRestoreEvidence({
      options,
      request: wrong,
      backupPath: encrypted,
      restoredDbPath: target,
      startedAt: new Date(completedAt.getTime() - 1_000),
      completedAt,
      verifiedEncryption: {
        kind: "sqlite-aes-256-gcm-container",
        containerVersion: 1,
        authenticated: true,
        keyReference: "key-label",
        plaintextSha256: "b".repeat(64),
        databaseIdentity: identity,
        containerCreatedAt: completedAt.toISOString(),
      },
      restoredBackupArtifact: inspectBackupArtifact(encrypted),
    })).toThrow(/does not match/);
    expect(existsSync(evidenceOutputPath)).toBe(false);
  });

  it("refuses evidence if encrypted bytes changed after authenticated restore", () => {
    const restoredDbPath = join(dir, "restored.db");
    const artifactPath = join(dir, "backup.db.enc");
    const db = new BetterSqlite3(restoredDbPath);
    ensureSqliteLedger(db);
    const identity = ensureSqliteDatabaseIdentity(db);
    db.close();
    writeFileSync(artifactPath, "original encrypted bytes");
    const restoredBackupArtifact = inspectBackupArtifact(artifactPath);
    writeFileSync(artifactPath, "replacement encrypted bytes");
    const migration = {
      provider: "sqlite" as const,
      filename: "9999_destructive.sql",
      sha256: "a".repeat(64),
    };
    const request = createRecoveryRequest("sqlite", identity, [migration]);
    const options = resolveSqliteRestoreEvidenceOptions({
      requestPath: join(dir, "request.json"),
      evidenceOutputPath: join(dir, "evidence.json"),
      verifier: "dba",
      restoreEnvironment: "disposable",
      encryptionKeyFile: "key",
      encryptionKeyReference: "key-label",
      validityHours: "24",
    }, {})!;
    expect(() => createSqliteRestoreEvidence({
      options,
      request,
      backupPath: artifactPath,
      restoredDbPath,
      startedAt: new Date(Date.now() - 1_000),
      completedAt: new Date(),
      restoredBackupArtifact,
      verifiedEncryption: {
        kind: "sqlite-aes-256-gcm-container",
        containerVersion: 1,
        authenticated: true,
        keyReference: "key-label",
        plaintextSha256: "b".repeat(64),
        databaseIdentity: identity,
        containerCreatedAt: new Date().toISOString(),
      },
    })).toThrow(/exact bytes restored/);
  });
});