import { createHash } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { WINDOWS_RELEASE_CHECKS } from "@shared/windowsRelease";
import pin from "../../packaging/windows/upgrade-baseline.json";
import { createWindowsAttempt } from "./windowsAttemptJournal";

const digest = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const zeroCounts = () => ({ info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 });

/** Exact on-disk release evidence for gate tests; caller owns directory cleanup. */
export async function makeWindowsFixture(options: {
  manifest?: Record<string, unknown>;
  receipt?: Record<string, unknown> | null;
  inventory?: Record<string, unknown> | null;
  bytes?: Buffer;
  /** A past receipt timestamp for expiry tests; build evidence remains current. */
  attemptedAt?: string;
} = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "vizshift-release-test-"));
  const bytes = options.bytes ?? Buffer.from("PK\u0003\u0004controlled-unit-test-fixture");
  const now = new Date().toISOString();
  const [major, minor, patch] = pin.baseline.version.split(/[.-]/).map(Number);
  const version = `${major}.${minor}.${patch + 1}`;
  const revision = "a".repeat(40);
  const provenance = {
    sourceKind: "allowlisted-current-workspace-snapshot",
    repository: "example/unit-test", runId: "unit-test-run", runAttempt: 1,
    workflowCommit: "b".repeat(40), sourceArchiveSha256: "c".repeat(64),
  };
  const schema = {
    status: "not_tested_no_pending_changes", historicalSchemaMigrationTested: false,
    pendingMigrations: [], appliedMigrations: [],
    beforeLedgerSha256: "d".repeat(64), afterLedgerSha256: "d".repeat(64),
    beforeSchemaSha256: "e".repeat(64), afterSchemaSha256: "e".repeat(64),
  };
  const restoration = {
    candidateOpened: true, conversionReportsApi: true,
    settingsApi: true, objectRoundTrip: true,
    integrityCheck: true, isolatedWorkspace: true, sourceBackupUnchanged: true,
    upgradeWorkspaceUnchanged: true, sessionSecret: true,
    conversionCount: 2, reportCount: 2, settingCount: 3, storageFileCount: 1,
    conversionIds: true, conversionReports: true, settings: true, storageFiles: true,
  };
  const upgrade = {
    schemaVersion: 1, status: "passed",
    fixtureKind: "retained-historical-package", historicalReleaseTested: true,
    baseline: {
      ...pin.baseline, provenance: pin.provenance,
      retention: {
        kind: pin.archive.kind, repository: pin.archive.repository,
        commit: pin.archive.commit, tree: pin.archive.tree,
        manifestSha256: pin.archive.manifestSha256,
      },
    },
    candidate: {
      version, revision, sha256: digest(bytes), sizeBytes: bytes.length,
      provenance: { ...provenance },
    },
    executableChanges: ["app/dist/index.cjs", "app/dist/worker.cjs", "VizShift.exe"],
    workspace: { disposable: true, synthetic: true },
    preservation: {
      conversionCount: 2, reportCount: 2, settingCount: 3,
      storageFileCount: 1, backupFileCount: 1,
      workspaceIdentity: true, conversionIds: true, conversionReports: true,
      settings: true, storageFiles: true, backupFiles: true, browserResume: true,
      userIdentity: true, settingsApi: true, objectRoundTrip: true,
    },
    schema: { ...schema },
    backupRestore: {
      schemaVersion: 1, status: "passed",
      objectRecovery: "separate-baseline-storage-snapshot",
      plain: {
        status: "passed", completedAt: "2026-09-25T03:40:00.000Z",
        ...restoration,
        sourceKind: "baseline-created-backup",
        sourceBackupSha256: "a".repeat(64), encryptedArtifactSha256: null,
        encryptionAuthenticated: false, wrongKeyRejected: false,
        schema: { ...schema },
      },
      encrypted: {
        status: "passed", completedAt: "2026-09-25T03:50:00.000Z",
        ...restoration,
        sourceKind: "candidate-encrypted-baseline-backup",
        sourceBackupSha256: "a".repeat(64), encryptedArtifactSha256: "b".repeat(64),
        encryptionAuthenticated: true, wrongKeyRejected: true,
        schema: { ...schema },
      },
    },
  };
  const inventory = options.inventory === undefined ? {
    schemaVersion: 1, revision, nodeVersion: "v22.16.0",
    packageLockSha256: digest("immutable-package-lock-test"),
    full: { "test-package": ["1.0.0"] },
    production: { "test-package": ["1.0.0"] },
  } : options.inventory;
  const inventoryBytes = inventory === null ? null : Buffer.from(JSON.stringify(inventory));
  const identity = {
    zipSha256: digest(bytes),
    packageLockSha256: inventory?.packageLockSha256 as string ?? digest("immutable-package-lock-test"),
    inventorySha256: inventoryBytes ? digest(inventoryBytes) : digest("missing-inventory"),
  };
  const manifest = {
    schemaVersion: 2, platform: "win32", arch: "x64", version,
    revision, nodeVersion: "22.16.0",
    fileName: `VizShift-${version}-windows-x64.zip`, sizeBytes: bytes.length,
    sha256: identity.zipSha256, signed: false, provenance,
    verification: { status: "passed", platform: "win32", completedAt: now, checks: [...WINDOWS_RELEASE_CHECKS], upgrade },
    securityAudit: {
      candidateZipSha256: identity.zipSha256, packageLockSha256: identity.packageLockSha256,
      inventorySha256: identity.inventorySha256, completedAt: now,
    },
    ...options.manifest,
  };
  const receiptInput = options.receipt === undefined ? {
    identity, status: "clean", attemptedAt: options.attemptedAt ?? now,
    checkedAt: options.attemptedAt ?? now,
    full: zeroCounts(), production: zeroCounts(), findings: [], failure: null,
  } : options.receipt;
  await writeFile(path.join(directory, "manifest.json"), JSON.stringify(manifest));
  if (path.basename(manifest.fileName) === manifest.fileName) {
    await writeFile(path.join(directory, manifest.fileName), bytes);
  }
  if (inventoryBytes) await writeFile(path.join(directory, "dependency-inventory.json"), inventoryBytes);
  let receipt: Record<string, unknown> | null = null;
  if (receiptInput) {
    const requestedTime = typeof receiptInput.attemptedAt === "string"
      ? receiptInput.attemptedAt : options.attemptedAt ?? now;
    const attempt = await createWindowsAttempt(directory, identity, Date.parse(requestedTime));
    receipt = {
      ...receiptInput, schemaVersion: 2, attemptId: attempt.attemptId,
      attemptedAt: attempt.attemptedAt,
    };
    await writeFile(path.join(directory, "dependency-advisory-check.json"), JSON.stringify(receipt));
  }
  return { directory, bytes, manifest, identity, receipt, inventory };
}