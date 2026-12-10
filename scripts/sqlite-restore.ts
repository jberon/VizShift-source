#!/usr/bin/env tsx
/**
 * Restore a local (sqlite) install from a backup produced by
 * scripts/sqlite-backup.ts (or any consistent sqlite snapshot).
 *
 * Destructive — replaces the live database. Safety rails, in order:
 *   1. Refuses to run without `--yes` (prints the exact plan instead).
 *   2. Integrity-checks the SOURCE backup first; a corrupt backup is
 *      never restored (exit 1).
 *   3. Takes a pre-restore safety snapshot of the CURRENT database into
 *      <dataDir>/backups/pre-restore-<ts>.db before overwriting, so even
 *      a mistaken restore is reversible.
 *   4. Deletes stale -wal/-shm sidecars after the copy — a leftover WAL
 *      would silently resurrect pre-restore state on next boot.
 *   5. Integrity-checks the restored target before reporting success.
 *
 * STOP THE APP SERVER FIRST. WAL readers are invisible to us, so this
 * cannot reliably detect a running server — restoring under a live
 * process risks that process overwriting the restored state.
 *
 * If `<backup>.session-secret` exists it is restored too (sessions
 * survive); otherwise existing sessions are invalidated on next boot if
 * the secret differs.
 *
 * Prints the restored database path on stdout. Exit codes:
 * 0 restored / 1 integrity or restore failure / 2 usage, config, or consent missing.
 */
import "../server/loadEnv";
import BetterSqlite3 from "better-sqlite3";
import {
  copyFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  renameSync,
  rmSync,
  openSync,
  fsyncSync,
  closeSync,
  realpathSync,
  statSync,
  linkSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { basename } from "node:path";
import { exit } from "node:process";
import { resolveDbProvider } from "../server/db/provider";
import { resolveDataDir } from "../server/db/dataDir";
import { resolveSqlitePath } from "../server/db.sqlite";
import { integrityCheck } from "./sqlite-backup";
import {
  RecoveryGateError,
  createRecoveryEvidence,
  evidenceDigest,
  readJsonFileStrict,
  validateRecoveryRequest,
  writeRecoveryEvidence,
  type RecoveryRequest,
  type BackupArtifactInspection,
  type VerifiedEncryption,
} from "./migration-recovery";
import { readSqliteDatabaseIdentity } from "./sqlite-migrate";
import {
  cleanupStaleSqliteRecoveryStaging,
  createPrivateSqliteRecoveryStaging,
  decryptSqliteBackup,
} from "./sqlite-encrypted-backup";

function die(msg: string, code: 1 | 2 = 2): never {
  console.error(`sqlite-restore: ${msg}`);
  exit(code);
}

/**
 * Endpoints must be regular files (or absent). Following a symlink here
 * would silently write the database — or read a backup — somewhere the
 * operator didn't point at, so links and special files are refused.
 */
function assertRegularFileOrAbsent(path: string, label: string): void {
  try {
    const st = lstatSync(path);
    if (st.isSymbolicLink() || !st.isFile()) {
      die(`${label} ${path} is a symlink or special file — refusing (use a regular file path)`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

export interface SqliteRestoreEvidenceOptions {
  requestPath: string;
  evidenceOutputPath: string;
  verifier: string;
  restoreEnvironment: string;
  encryptionKeyFile: string;
  encryptionKeyReference: string;
  validityHours: number;
}

function requiredAttestation(value: string | undefined, name: string): string {
  if (!value?.trim()) throw new RecoveryGateError("missing", `${name} is required in evidence mode`);
  return value;
}

export function resolveSqliteRestoreEvidenceOptions(
  flags: Partial<Record<"requestPath" | "evidenceOutputPath" | "verifier" | "restoreEnvironment" |
    "encryptionKeyFile" | "encryptionKeyReference" | "validityHours", string>>,
  env: NodeJS.ProcessEnv = process.env,
): SqliteRestoreEvidenceOptions | null {
  const requestPath = flags.requestPath ?? env.MIGRATION_RECOVERY_REQUEST;
  const evidenceOutputPath = flags.evidenceOutputPath ?? env.MIGRATION_RECOVERY_EVIDENCE_OUT;
  if (!requestPath && !evidenceOutputPath) return null;
  if (!requestPath || !evidenceOutputPath) {
    throw new RecoveryGateError("missing", "Recovery request and evidence output must be supplied together");
  }
  const validityText = flags.validityHours ?? env.MIGRATION_RECOVERY_EVIDENCE_VALIDITY_HOURS ?? "168";
  const validityHours = Number(validityText);
  if (!Number.isFinite(validityHours) || validityHours <= 0 || validityHours > 168) {
    throw new RecoveryGateError("invalid", "Evidence validity hours must be greater than 0 and no more than 168");
  }
  return {
    requestPath,
    evidenceOutputPath,
    verifier: requiredAttestation(flags.verifier ?? env.MIGRATION_RECOVERY_VERIFIER, "verifier"),
    restoreEnvironment: requiredAttestation(
      flags.restoreEnvironment ?? env.MIGRATION_RECOVERY_RESTORE_ENVIRONMENT,
      "restore environment",
    ),
    encryptionKeyFile: requiredAttestation(
      flags.encryptionKeyFile ?? env.MIGRATION_RECOVERY_ENCRYPTION_KEY_FILE,
      "encryption key file",
    ),
    encryptionKeyReference: requiredAttestation(
      flags.encryptionKeyReference ?? env.MIGRATION_RECOVERY_ENCRYPTION_KEY_REFERENCE,
      "encryption key reference",
    ),
    validityHours,
  };
}

export function createSqliteRestoreEvidence(input: {
  options: SqliteRestoreEvidenceOptions;
  request: RecoveryRequest;
  backupPath: string;
  restoredDbPath: string;
  startedAt: Date;
  completedAt: Date;
  verifiedEncryption: VerifiedEncryption;
  restoredBackupArtifact: BackupArtifactInspection;
}): { digest: string } {
  if (!input.backupPath.endsWith(".enc") ||
      input.verifiedEncryption.kind !== "sqlite-aes-256-gcm-container") {
    throw new RecoveryGateError(
      "invalid",
      "SQLite recovery evidence requires a verified encrypted backup container",
    );
  }
  const restored = new BetterSqlite3(input.restoredDbPath, { readonly: true, fileMustExist: true });
  let identity: string | null;
  try {
    identity = readSqliteDatabaseIdentity(restored);
  } finally {
    restored.close();
  }
  if (!identity) {
    throw new RecoveryGateError(
      "mismatch",
      "Restored SQLite database has no durable identity; run the migration runner and take a fresh backup",
    );
  }
  const evidence = createRecoveryEvidence({
    request: input.request,
    backupArtifactPath: input.backupPath,
    restoredTargetDatabaseId: identity,
    restoreEnvironment: input.options.restoreEnvironment,
    verifier: input.options.verifier,
    restoreStartedAt: input.startedAt.toISOString(),
    restoreCompletedAt: input.completedAt.toISOString(),
    restoreExpiresAt: new Date(
      input.completedAt.getTime() + input.options.validityHours * 3_600_000,
    ).toISOString(),
    measuredRestoreMs: Math.max(1, input.completedAt.getTime() - input.startedAt.getTime()),
    verifiedEncryption: input.verifiedEncryption,
    restoredBackupArtifact: input.restoredBackupArtifact,
  });
  writeRecoveryEvidence(input.options.evidenceOutputPath, evidence);
  return { digest: evidenceDigest(evidence) };
}

function parseArgs(): {
  from: string;
  target?: string;
  yes: boolean;
  evidence: SqliteRestoreEvidenceOptions | null;
} {
  const argv = process.argv.slice(2);
  let from: string | undefined;
  let target: string | undefined;
  let yes = false;
  const flags: Record<string, string> = {};
  const evidenceFlags: Record<string, keyof typeof flags> = {
    "--recovery-request": "requestPath",
    "--evidence-out": "evidenceOutputPath",
    "--verifier": "verifier",
    "--restore-environment": "restoreEnvironment",
    "--encryption-key-file": "encryptionKeyFile",
    "--encryption-key-reference": "encryptionKeyReference",
    "--evidence-validity-hours": "validityHours",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--from") from = argv[++i];
    else if (a === "--target" || a === "--disposable-target") target = argv[++i];
    else if (a === "--yes") yes = true;
    else if (a === "--help" || a === "-h") {
      console.log(
        "Usage: sqlite-restore --from BACKUP.db.enc --yes [--target NEW-FILE --recovery-request FILE --evidence-out FILE --verifier LABEL --restore-environment LABEL --encryption-key-file FILE --encryption-key-reference LABEL]",
      );
      exit(0);
    } else if (evidenceFlags[a]) {
      const value = argv[++i];
      if (!value) die(`${a} requires a value`);
      flags[evidenceFlags[a]] = value;
    } else die(`Unknown argument: ${a}`);
  }
  if (!from) die("--from BACKUP.db is required");
  return { from, target, yes, evidence: resolveSqliteRestoreEvidenceOptions(flags) };
}

function canonicalFuturePath(path: string): string {
  const absolute = resolve(path);
  let ancestor = dirname(absolute);
  const missing: string[] = [];
  while (true) {
    try {
      const st = lstatSync(ancestor);
      if (!st.isDirectory() && !st.isSymbolicLink()) {
        throw new RecoveryGateError("invalid", "Evidence target parent is not a directory");
      }
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = dirname(ancestor);
      if (parent === ancestor) throw error;
      missing.unshift(ancestor.slice(parent.length + 1));
      ancestor = parent;
    }
  }
  const realAncestor = realpathSync.native(ancestor);
  if (!statSync(realAncestor).isDirectory()) {
    throw new RecoveryGateError("invalid", "Evidence target parent is not a directory");
  }
  const canonicalParent = join(realAncestor, ...missing);
  return join(canonicalParent, absolute.slice(dirname(absolute).length + 1));
}

function sameCanonicalPath(left: string, right: string): boolean {
  const normalizedLeft = process.platform === "win32" ? left.toLowerCase() : left;
  const normalizedRight = process.platform === "win32" ? right.toLowerCase() : right;
  return normalizedLeft === normalizedRight;
}

export function resolveEvidenceRestoreTarget(
  explicitTarget: string | undefined,
): string {
  if (!explicitTarget?.trim()) {
    throw new RecoveryGateError(
      "missing",
      "Evidence mode requires --target NEW-FILE",
    );
  }
  const target = canonicalFuturePath(
    isAbsolute(explicitTarget.trim())
      ? explicitTarget.trim()
      : join(process.cwd(), explicitTarget.trim()),
  );
  try {
    lstatSync(target);
    throw new RecoveryGateError(
      "invalid",
      "Evidence target must be a new path that does not exist",
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const ambient = new Set<string>();
  const sqliteOverride = process.env.SQLITE_DB_PATH?.trim();
  if (sqliteOverride && sqliteOverride !== ":memory:") {
    ambient.add(canonicalFuturePath(
      isAbsolute(sqliteOverride) ? sqliteOverride : join(process.cwd(), sqliteOverride),
    ));
  }
  ambient.add(canonicalFuturePath(join(resolveDataDir(), "vizshift.db")));
  for (const live of ambient) {
    if (sameCanonicalPath(target, live)) {
      throw new RecoveryGateError(
        "invalid",
        "Evidence target resolves to an ambient live SQLite database path",
      );
    }
  }
  return target;
}

export function installSqliteEvidenceTarget(input: {
  stagedPath: string;
  targetPath: string;
  afterTargetValidation?: () => void;
}): void {
  try {
    lstatSync(input.targetPath);
    throw new RecoveryGateError(
      "invalid",
      "Evidence target must remain absent until atomic installation",
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  input.afterTargetValidation?.();
  try {
    // stagedPath lives in a random private directory under target's parent,
    // so this is same-filesystem and atomically fails rather than replacing.
    linkSync(input.stagedPath, input.targetPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new RecoveryGateError(
        "invalid",
        "Evidence target appeared before installation; nothing was replaced",
      );
    }
    throw error;
  }
}

async function main(): Promise<void> {
  let provider: string;
  try {
    provider = resolveDbProvider();
  } catch (err) {
    die((err as Error).message);
  }
  if (provider !== "sqlite") {
    die(`DB_PROVIDER=${provider} — this tool restores the embedded sqlite database only.`);
  }

  const args = parseArgs();
  let request: RecoveryRequest | null = null;
  if (args.evidence) {
    request = validateRecoveryRequest(readJsonFileStrict(args.evidence.requestPath));
    if (request.provider !== "sqlite") {
      throw new RecoveryGateError("mismatch", "Recovery request provider is not sqlite");
    }
  }
  const target = args.evidence
    ? resolveEvidenceRestoreTarget(args.target)
    : resolveSqlitePath();
  if (target === ":memory:") die("SQLITE_DB_PATH=:memory: — nothing durable to restore into.");
  if (!args.evidence) {
    cleanupStaleSqliteRecoveryStaging(dirname(target));
  }
  if (!existsSync(args.from)) die(`backup not found: ${args.from}`);
  assertRegularFileOrAbsent(args.from, "backup");
  assertRegularFileOrAbsent(`${args.from}.session-secret`, "bundled session-secret");
  assertRegularFileOrAbsent(target, "restore target");

  if (!args.yes) {
    console.error("sqlite-restore: DRY REFUSAL — pass --yes to execute this plan:");
    console.error(`  1. integrity_check ${args.from}`);
    console.error(args.evidence
      ? "  2. install into the explicit new disposable target"
      : `  2. safety snapshot of current db -> ${join(resolveDataDir(), "backups")}/pre-restore-<ts>.db`);
    console.error(`  3. REPLACE ${target} with the backup (stale -wal/-shm removed)`);
    console.error("  4. integrity_check the restored db");
    console.error("STOP THE APP SERVER FIRST — restore under a running server is unsafe.");
    exit(2);
  }
  const restoreStartedAt = new Date();
  let restoreSource = args.from;
  let plaintextTemp: string | null = null;
  let plaintextStagingDir: string | null = null;
  let verifiedEncryption: VerifiedEncryption | null = null;
  let restoredBackupArtifact: BackupArtifactInspection | null = null;
  try {
    if (args.evidence) {
      if (!args.from.endsWith(".enc")) {
        throw new RecoveryGateError("invalid", "Evidence mode requires an encrypted .enc backup");
      }
      plaintextStagingDir = createPrivateSqliteRecoveryStaging(dirname(target));
      plaintextTemp = join(plaintextStagingDir, "restored.db");
      const decrypted = await decryptSqliteBackup({
        encryptedPath: args.from,
        outputPath: plaintextTemp,
        keyFile: args.evidence.encryptionKeyFile,
        keyReference: args.evidence.encryptionKeyReference,
        expectedDatabaseIdentity: request!.targetDatabaseId,
      });
      verifiedEncryption = decrypted.verifiedEncryption;
      restoredBackupArtifact = decrypted.encryptedArtifact;
      restoreSource = plaintextTemp;
    }

  // 1. Never restore a corrupt backup. A file sqlite can't even open
  // (SQLITE_NOTADB) is the same verdict as a failed integrity_check.
  let src: { ok: boolean; detail: string };
  try {
    src = integrityCheck(restoreSource);
  } catch (err) {
    die(`backup is unreadable as a sqlite database (${(err as Error).message}) — refusing to restore it.`, 1);
  }
  if (!src.ok) die(`backup FAILED integrity_check (${src.detail}) — refusing to restore it.`, 1);
  console.error("sqlite-restore: backup integrity_check ok");

  if (args.evidence && request) {
    if (!verifiedEncryption || !restoredBackupArtifact || !plaintextTemp) {
      throw new RecoveryGateError("invalid", "Authenticated encryption proof is unavailable");
    }
    // Evidence mode is deliberately separate from ordinary destructive
    // restore. Validate and inspect only our random private staged copy, then
    // atomically install a hard link without ever opening or changing target.
    installSqliteEvidenceTarget({
      stagedPath: plaintextTemp,
      targetPath: target,
    });
    try {
      const dirFd = openSync(dirname(target), "r");
      try { fsyncSync(dirFd); } finally { closeSync(dirFd); }
    } catch {
      // Directory fsync is unsupported on some platforms — best effort.
    }
    const result = createSqliteRestoreEvidence({
      options: args.evidence,
      request,
      backupPath: args.from,
      restoredDbPath: plaintextTemp,
      startedAt: restoreStartedAt,
      completedAt: new Date(),
      verifiedEncryption,
      restoredBackupArtifact,
    });
    console.error(
      `sqlite-restore: evidence ${basename(args.evidence.evidenceOutputPath)} digest=${result.digest.slice(0, 12)}`,
    );
    console.log(target);
    return;
  }

  // 2. Safety snapshot of the current database (reversible mistakes).
  if (existsSync(target)) {
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const safety = join(resolveDataDir(), "backups", `pre-restore-${ts}.db`);
    mkdirSync(dirname(safety), { recursive: true });
    const live = new BetterSqlite3(target, { readonly: true, fileMustExist: true });
    try {
      await live.backup(safety);
    } finally {
      live.close();
    }
    console.error(`sqlite-restore: current db snapshotted to ${safety}`);
  }

  // 3. Crash-safe replacement. A direct copy over the live db would leave a
  // truncated half-database if this process died mid-copy. Instead:
  //   a. checkpoint the old db (folds its WAL in — no stale sidecars later),
  //   b. stage the backup NEXT TO the target (same filesystem),
  //   c. verify + fsync the staged copy,
  //   d. atomically rename it over the target,
  //   e. best-effort fsync of the directory entry.
  // Crash before (d): old db fully intact. Crash after (d): new db fully in
  // place. At no point does a half-written file sit at the live path.
  mkdirSync(dirname(target), { recursive: true, mode: args.evidence ? 0o700 : undefined });
  if (existsSync(target)) {
    try {
      const old = new BetterSqlite3(target, { fileMustExist: true });
      try {
        old.pragma("wal_checkpoint(TRUNCATE)");
      } finally {
        old.close();
      }
    } catch {
      // Old db too broken to checkpoint — that's often WHY we're restoring.
      // The safety snapshot above already captured whatever was readable.
    }
  }
  for (const sidecar of [`${target}-wal`, `${target}-shm`]) {
    rmSync(sidecar, { force: true }); // stale WAL would resurrect old state
  }

  const staging = `${target}.restore-staging`;
  rmSync(staging, { force: true }); // residue from a previously crashed run
  copyFileSync(restoreSource, staging);
  const staged = integrityCheck(staging);
  if (!staged.ok) {
    rmSync(staging, { force: true });
    die(`staged copy FAILED integrity_check (${staged.detail}) — target left untouched.`, 1);
  }
  const fd = openSync(staging, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(staging, target); // operator restore intentionally replaces live
  try {
    const dirFd = openSync(dirname(target), "r");
    try {
      fsyncSync(dirFd);
    } finally {
      closeSync(dirFd);
    }
  } catch {
    // Directory fsync is unsupported on some platforms (Windows) — best effort.
  }

  // Restore the bundled session secret when the backup carries one.
  const bundledSecret = `${args.from}.session-secret`;
  if (!args.evidence && existsSync(bundledSecret)) {
    const secretFile = join(resolveDataDir(), "session-secret");
    mkdirSync(dirname(secretFile), { recursive: true });
    copyFileSync(bundledSecret, secretFile);
    chmodSync(secretFile, 0o600);
    console.error("sqlite-restore: session-secret restored (sessions survive).");
  } else if (!args.evidence) {
    console.error(
      "sqlite-restore: no bundled session-secret — existing sessions reset on next boot if the secret differs.",
    );
  }

  // 4. Verify what we just installed before claiming success.
  const restored = integrityCheck(target);
  if (!restored.ok) {
    die(`restored db FAILED integrity_check (${restored.detail}) — do NOT boot on it.`, 1);
  }
  console.error("sqlite-restore: restored db integrity_check ok");
  console.log(target); // stdout: path only
  } finally {
    if (plaintextStagingDir) {
      rmSync(plaintextStagingDir, { recursive: true, force: true });
    }
  }
}

const invokedDirectly = process.argv[1]?.endsWith("sqlite-restore.ts");
if (invokedDirectly) {
  main().catch((err) => {
    console.error("sqlite-restore: unexpected error");
    console.error(err);
    exit(2);
  });
}
