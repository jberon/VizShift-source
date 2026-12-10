import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createRecoveryEvidence,
  createRecoveryRequest,
  inspectBackupArtifact,
  writeRecoveryEvidence,
  writeRecoveryRequest,
} from "./migration-recovery";
import { runMigrationPreflight } from "./migration-preflight";

let root: string;
let migrationsRoot: string;
let requestPath: string;
let evidencePath: string;
let backupPath: string;
let manifestPath: string;
const filename = "9999_destructive.sql";
const additiveFilename = "9998_additive.sql";
let now: Date;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "migration-preflight-"));
  migrationsRoot = join(root, "migrations");
  const sqliteRoot = join(migrationsRoot, "sqlite");
  const mssqlRoot = join(migrationsRoot, "mssql");
  mkdirSync(sqliteRoot, { recursive: true });
  mkdirSync(mssqlRoot, { recursive: true });
  const body = Buffer.from("DELETE FROM example;\n");
  writeFileSync(join(sqliteRoot, filename), body);
  const sha256 = createHash("sha256").update(body).digest("hex");
  const additiveBody = Buffer.from("CREATE TABLE example (id int);\n");
  writeFileSync(join(mssqlRoot, additiveFilename), additiveBody);
  const additiveSha256 = createHash("sha256").update(additiveBody).digest("hex");
  manifestPath = join(root, "manifest.json");
  writeFileSync(manifestPath, JSON.stringify({
    schemaVersion: 2,
    migrations: [
      {
        provider: "mssql",
        filename: additiveFilename,
        sha256: additiveSha256,
        operations: [],
        classification: "additive-or-declaration",
        rationale: "Reviewed zero-signal additive fixture required for complete inventory coverage",
        freshInstallExempt: true,
        recoveryRequired: false,
        maxBackupAgeHours: 24,
        maxRestoreAgeHours: 168,
        preState: [],
        nonRecoveryProof: {
          kind: "reviewed-additive-declaration",
          verificationTest: "scripts/migration-preflight.test.ts",
          reviewedAt: "2026-09-01",
          why: "The exact fixture only creates a table and its ordered lexical operation set is empty",
        },
      },
      {
        provider: "sqlite",
        filename,
        sha256,
        operations: ["delete-from"],
        classification: "test",
        rationale: "test-only destructive fixture",
        freshInstallExempt: false,
        recoveryRequired: true,
        maxBackupAgeHours: 24,
        maxRestoreAgeHours: 168,
        preState: [{
          name: "example",
          countSql: "SELECT COUNT(*) AS count FROM example",
          rowsSql: "SELECT id FROM example ORDER BY id",
          maxRows: 10,
          checksumColumns: ["id"],
        }],
      },
    ],
  }));
  requestPath = join(root, "request.json");
  evidencePath = join(root, "evidence.json");
  backupPath = join(root, "backup.db");
  writeFileSync(backupPath, "authentic backup bytes");
  now = new Date();
  const request = createRecoveryRequest(
    "sqlite",
    "sqlite:123e4567-e89b-42d3-a456-426614174000",
    [{ provider: "sqlite", filename, sha256 }],
    new Date(now.getTime() - 60_000),
  );
  writeRecoveryRequest(requestPath, request);
  const evidence = createRecoveryEvidence({
    request,
    backupArtifactPath: backupPath,
    restoredBackupArtifact: inspectBackupArtifact(backupPath),
    restoredTargetDatabaseId: request.targetDatabaseId,
    restoreEnvironment: "disposable-test",
    verifier: "operator-test",
    restoreStartedAt: new Date(now.getTime() - 50_000).toISOString(),
    restoreCompletedAt: new Date(now.getTime() - 40_000).toISOString(),
    restoreExpiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
    measuredRestoreMs: 10_000,
    verifiedEncryption: {
      kind: "sqlite-aes-256-gcm-container",
      containerVersion: 1,
      authenticated: true,
      keyReference: "test-key-label",
      plaintextSha256: "b".repeat(64),
      databaseIdentity: request.targetDatabaseId,
      containerCreatedAt: new Date(now.getTime() - 120_000).toISOString(),
    },
  });
  writeRecoveryEvidence(evidencePath, evidence);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const run = (overrides: Partial<Parameters<typeof runMigrationPreflight>[0]> = {}) =>
  runMigrationPreflight({
    requestPath,
    evidencePath,
    backupPath,
    manifestPath,
    migrationsRoot,
    now,
    ...overrides,
  });

function expectExit(fn: () => unknown, exitCode: number): void {
  try {
    fn();
    throw new Error("expected failure");
  } catch (error) {
    expect(error).toMatchObject({ exitCode });
  }
}

describe("runMigrationPreflight", () => {
  it("passes exact current request, evidence, policy, and artifact", () => {
    expect(run().request.provider).toBe("sqlite");
  });

  it("uses missing and malformed typed failures", () => {
    expectExit(() => run({ requestPath: join(root, "missing.json") }), 9);
    writeFileSync(requestPath, "{");
    expectExit(() => run(), 10);
  });

  it("rejects stale evidence", () => {
    expectExit(() => run({ now: new Date(now.getTime() + 8 * 24 * 3_600_000) }), 11);
  });

  it("rejects a request absent from recovery-required policy", () => {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const entry = manifest.migrations.find((candidate: { provider: string }) =>
      candidate.provider === "sqlite");
    entry.recoveryRequired = false;
    entry.classification = "operational-recomputable-update";
    entry.preState = [];
    entry.nonRecoveryProof = {
      kind: "recomputable-operational-update",
      verificationTest: "scripts/migration-preflight.test.ts",
      reviewedAt: "2026-09-01",
      why: "Test-only classification keeps inventory valid so preflight reaches the recovery-required policy gate",
    };
    writeFileSync(manifestPath, JSON.stringify(manifest));
    expectExit(() => run(), 12);
  });

  it("rejects omission of a zero-signal forward migration from complete inventory", () => {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.migrations = manifest.migrations.filter(
      (entry: { filename: string }) => entry.filename !== additiveFilename,
    );
    writeFileSync(manifestPath, JSON.stringify(manifest));
    expectExit(() => run(), 12);
  });

  it("rejects target and exact migration-set mismatches", () => {
    const targetMismatch = JSON.parse(readFileSync(evidencePath, "utf8"));
    targetMismatch.targetDatabaseId = "sqlite:223e4567-e89b-42d3-a456-426614174000";
    targetMismatch.backup.encryption.databaseIdentity = targetMismatch.targetDatabaseId;
    targetMismatch.restoreDrill.targetDatabaseId = targetMismatch.targetDatabaseId;
    writeFileSync(evidencePath, JSON.stringify(targetMismatch));
    expectExit(() => run(), 12);

    const base = createRecoveryEvidence({
      request: validateRequest(),
      backupArtifactPath: backupPath,
      restoredBackupArtifact: inspectBackupArtifact(backupPath),
      restoredTargetDatabaseId: validateRequest().targetDatabaseId,
      restoreEnvironment: "disposable-test",
      verifier: "operator-test",
      restoreStartedAt: new Date(now.getTime() - 50_000).toISOString(),
      restoreCompletedAt: new Date(now.getTime() - 40_000).toISOString(),
      restoreExpiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
      measuredRestoreMs: 10_000,
      verifiedEncryption: {
        kind: "sqlite-aes-256-gcm-container",
        containerVersion: 1,
        authenticated: true,
        keyReference: "test-key-label",
        plaintextSha256: "b".repeat(64),
        databaseIdentity: validateRequest().targetDatabaseId,
        containerCreatedAt: new Date(now.getTime() - 120_000).toISOString(),
      },
    });
    const setMismatch = structuredClone(base);
    setMismatch.migrations[0].sha256 = "c".repeat(64);
    writeFileSync(evidencePath, JSON.stringify(setMismatch));
    expectExit(() => run(), 12);
  });

  it("rejects obsolete v1 free-form encryption evidence", () => {
    const obsolete = JSON.parse(readFileSync(evidencePath, "utf8"));
    obsolete.schemaVersion = 1;
    obsolete.backup.encryption = {
      status: "encrypted",
      method: "operator-says-encrypted",
      keyReference: "free-form",
    };
    writeFileSync(evidencePath, JSON.stringify(obsolete));
    expectExit(() => run(), 10);
  });

  it("rejects obsolete v2 evidence", () => {
    const obsolete = JSON.parse(readFileSync(evidencePath, "utf8"));
    obsolete.schemaVersion = 2;
    writeFileSync(evidencePath, JSON.stringify(obsolete));
    expectExit(() => run(), 10);
  });

  it("keeps an old authenticated snapshot stale after copying or touching it today", () => {
    utimesSync(backupPath, now, now);
    const request = validateRequest();
    const oldSnapshot = new Date(now.getTime() - 25 * 3_600_000).toISOString();
    const evidence = createRecoveryEvidence({
      request,
      backupArtifactPath: backupPath,
      restoredBackupArtifact: inspectBackupArtifact(backupPath),
      restoredTargetDatabaseId: request.targetDatabaseId,
      restoreEnvironment: "disposable-test",
      verifier: "operator-test",
      restoreStartedAt: new Date(now.getTime() - 50_000).toISOString(),
      restoreCompletedAt: new Date(now.getTime() - 40_000).toISOString(),
      restoreExpiresAt: new Date(now.getTime() + 3_600_000).toISOString(),
      measuredRestoreMs: 10_000,
      verifiedEncryption: {
        kind: "sqlite-aes-256-gcm-container",
        containerVersion: 1,
        authenticated: true,
        keyReference: "test-key-label",
        plaintextSha256: "b".repeat(64),
        databaseIdentity: request.targetDatabaseId,
        containerCreatedAt: oldSnapshot,
      },
    });
    expect(evidence.backup.snapshotCreatedAt).toBe(oldSnapshot);
    expect(evidence.backup.artifactMtime).toBe(now.toISOString());
    writeRecoveryEvidence(evidencePath, evidence);
    expectExit(() => run(), 11);
  });

  it("rejects changed backup artifact bytes", () => {
    writeFileSync(backupPath, "tampered backup bytes");
    expectExit(() => run(), 12);
  });
});

function validateRequest() {
  return JSON.parse(readFileSync(requestPath, "utf8"));
}