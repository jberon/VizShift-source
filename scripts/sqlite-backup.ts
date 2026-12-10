#!/usr/bin/env tsx
// SQLite backup & restore — the "survive mistakes" half of local installs.
//
// Backup (safe while the app is running):
//   npx tsx scripts/sqlite-backup.ts backup [dest-dir]
//   Uses better-sqlite3's ONLINE backup API (raw.backup()) via the same
//   rawSqliteHandle() seam the server uses, so a snapshot taken under
//   concurrent WAL writers is always a consistent, standalone database
//   file — the -wal/-shm sidecars are checkpointed INTO the copy, never
//   copied alongside it. The session-secret file rides along so restored
//   installs keep their sessions.
//
// Restore (stop the app first):
//   npx tsx scripts/sqlite-backup.ts restore <backup-dir-or-db-file> [--yes]
//   Integrity-checks the source, snapshots the current database to a
//   .pre-restore-<ts> safety copy (VACUUM INTO — WAL-inclusive), replaces
//   the live file, and DELETES any stale -wal/-shm sidecars (leaving old
//   sidecars beside a restored file silently corrupts it on next open).
//
// Legacy single-file mode (kept for scripts/sqlite-restore.ts and cron):
//   npx tsx scripts/sqlite-backup.ts [--out FILE]
//   With no subcommand, produces a single self-contained .db snapshot
//   (default <dataDir>/backups/vizshift-backup-<iso-ts>.db), copies the
//   session-secret to `<backup>.session-secret`, and prints the backup
//   path on **stdout** and nothing else (logs on stderr) so cron/scripts
//   can do: `BK=$(sqlite-backup) && cp "$BK" /mnt/nas/...`.
//
// Retention (Task #329): after a successful CLI backup into the DEFAULT
//   <dataDir>/backups root, prune to the newest N using the same
//   admin-configured "keep the last N" setting the in-app "Back up now"
//   uses (default 10 when unconfigured or the DB is unreadable). The
//   backup just created is never pruned. Pass --no-prune to opt out, e.g.
//   for operators who manage retention themselves. Custom destinations
//   (backup <dest-dir> / --out FILE) are NEVER pruned — they may hold
//   unrelated files the operator owns.
//
// All commands refuse to run unless the provider resolves to sqlite.
//
// Exit codes: 0 ok, 1 failure, 2 usage/config error (legacy mode).

import "../server/loadEnv"; // FIRST — honors .env; never overrides set env
import BetterSqlite3 from "better-sqlite3";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  rmSync,
  statSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { inspectBackupArtifact } from "./migration-recovery";
import { readSqliteDatabaseIdentity } from "./sqlite-migrate";
import {
  cleanupStaleSqliteRecoveryStaging,
  createPrivateSqliteRecoveryStaging,
  encryptSqliteBackup,
} from "./sqlite-encrypted-backup";

export const BACKUP_DB_FILENAME = "vizshift.db";
export const BACKUP_SECRET_FILENAME = "session-secret";
export const BACKUP_MANIFEST_FILENAME = "BACKUP_MANIFEST.txt";

/** Timestamp token for backup directory names: 20260805-142301 (local time,
 *  filesystem-safe, lexicographically sortable). */
export function backupTimestamp(d: Date = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return (
    `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` +
    `-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  );
}

/** Runs PRAGMA integrity_check against a database file opened READ-ONLY on
 *  its own connection (never disturbs a live server). */
export function sqliteIntegrityCheck(dbPath: string): {
  ok: boolean;
  detail: string;
} {
  let conn: BetterSqlite3.Database | null = null;
  try {
    conn = new BetterSqlite3(dbPath, { readonly: true, fileMustExist: true });
    const rows = conn.pragma("integrity_check") as { integrity_check: string }[];
    const messages = rows.map((r) => r.integrity_check);
    const ok = messages.length === 1 && messages[0] === "ok";
    return {
      ok,
      detail: ok
        ? "ok"
        : messages.slice(0, 3).join("; ") + (messages.length > 3 ? "; …" : ""),
    };
  } catch (err) {
    return {
      ok: false,
      detail: `could not open for integrity check: ${err instanceof Error ? err.message : err}`,
    };
  } finally {
    conn?.close();
  }
}

/** PRAGMA integrity_check on a db file, opened read-only.
 *  Compat alias used by scripts/sqlite-restore.ts and scripts/doctor.ts. */
export const integrityCheck = sqliteIntegrityCheck;

export interface BackupOptions {
  /** Open handle on the LIVE database (rawSqliteHandle() from the server
   *  seam, or any better-sqlite3 connection on the same file). */
  raw: BetterSqlite3.Database;
  /** Directory the timestamped backup folder is created inside. */
  destRoot: string;
  /** Path of the session-secret file to include (skipped if absent). */
  sessionSecretPath?: string;
  now?: Date;
  log?: (line: string) => void;
  encryptionKeyFile?: string;
  encryptionKeyReference?: string;
}

export interface BackupResult {
  backupDir: string;
  dbFile: string;
  includedSessionSecret: boolean;
  manifest: SqliteBackupManifest;
}

export interface SqliteBackupManifest {
  schemaVersion: 3;
  provider: "sqlite";
  databaseFile: string;
  sha256: string;
  bytes: number;
  /** Legacy artifact timestamp; retained for manifest v3 compatibility. */
  createdAt: string;
  artifactMtime: string;
  authenticatedSnapshotCreatedAt: string | null;
  databaseIdentity: string | null;
  integrity: { outcome: "passed"; detail: "ok" };
  plaintextSha256: string;
  encryption: null | {
    kind: "sqlite-aes-256-gcm-container";
    containerVersion: 1;
    authenticated: true;
    method: "aes-256-gcm";
    keyReference: string;
    containerCreatedAt: string;
  };
  recoveryEvidenceEligible: boolean;
  includedSessionSecret: boolean;
  sessionSecretFile: string | null;
}

export async function createSqliteBackup(
  opts: BackupOptions,
): Promise<BackupResult> {
  const log = opts.log ?? ((l: string) => console.log(l));
  mkdirSync(opts.destRoot, { recursive: true });
  cleanupStaleSqliteRecoveryStaging(opts.destRoot, opts.now);
  const stagingDir = createPrivateSqliteRecoveryStaging(opts.destRoot);
  try {
  const backupDir = join(
    opts.destRoot,
    `vizshift-backup-${backupTimestamp(opts.now)}`,
  );
  mkdirSync(backupDir, { recursive: true });
  const dbFile = join(backupDir, BACKUP_DB_FILENAME);
  const stagingDbFile = join(stagingDir, BACKUP_DB_FILENAME);

  log("Backing up database (online, WAL-safe)");
  await opts.raw.backup(stagingDbFile);

  // Trust nothing: verify the copy before declaring victory.
  const integrity = sqliteIntegrityCheck(stagingDbFile);
  // The copy inherits WAL mode, so writing/opening it can leave empty
  // transient sidecars beside it. The snapshot itself is complete and
  // standalone — remove them so a backup folder is exactly what the
  // manifest says.
  for (const suffix of ["-wal", "-shm"]) {
    rmSync(`${stagingDbFile}${suffix}`, { force: true });
  }
  if (!integrity.ok) {
    rmSync(backupDir, { recursive: true, force: true });
    throw new Error(
      `backup copy failed integrity_check (${integrity.detail}) — backup deleted; ` +
        "run integrity_check on the live database (npx tsx scripts/doctor.ts)",
    );
  }
  log("  integrity_check: ok");

  const plaintextArtifact = inspectBackupArtifact(stagingDbFile);
  let databaseIdentity: string | null = null;
  const backupDb = new BetterSqlite3(stagingDbFile, { readonly: true, fileMustExist: true });
  try {
    try {
      databaseIdentity = readSqliteDatabaseIdentity(backupDb);
    } catch (error) {
      if (!/no such table/i.test(error instanceof Error ? error.message : String(error))) throw error;
    }
  } finally {
    backupDb.close();
  }
  for (const suffix of ["-wal", "-shm"]) {
    rmSync(`${stagingDbFile}${suffix}`, { force: true });
  }
  if (!!opts.encryptionKeyFile !== !!opts.encryptionKeyReference) {
    rmSync(backupDir, { recursive: true, force: true });
    throw new Error("Encryption key file and key reference must be supplied together");
  }
  let finalDbFile = dbFile;
  let encryption: SqliteBackupManifest["encryption"] = null;
  let containerCreatedAt: string | null = null;
  if (opts.encryptionKeyFile && opts.encryptionKeyReference) {
    finalDbFile = `${dbFile}.enc`;
    try {
      const encrypted = await encryptSqliteBackup({
        plaintextPath: stagingDbFile,
        outputPath: finalDbFile,
        keyFile: opts.encryptionKeyFile,
        keyReference: opts.encryptionKeyReference,
        now: opts.now,
      });
      containerCreatedAt = encrypted.header.createdAt;
    } catch (error) {
      rmSync(backupDir, { recursive: true, force: true });
      throw error;
    }
    encryption = {
      kind: "sqlite-aes-256-gcm-container",
      containerVersion: 1,
      authenticated: true,
      method: "aes-256-gcm",
      keyReference: opts.encryptionKeyReference,
      containerCreatedAt,
    };
  } else {
    renameSync(stagingDbFile, dbFile);
  }
  const artifact = inspectBackupArtifact(finalDbFile);

  let includedSessionSecret = false;
  if (opts.sessionSecretPath && existsSync(opts.sessionSecretPath)) {
    const dest = join(backupDir, BACKUP_SECRET_FILENAME);
    copyFileSync(opts.sessionSecretPath, dest);
    chmodSync(dest, 0o600); // copyFileSync inherits umask, not source mode
    includedSessionSecret = true;
    log("  included session-secret (sessions survive a restore)");
  }

  const manifest: SqliteBackupManifest = {
    schemaVersion: 3,
    provider: "sqlite",
    databaseFile: basename(finalDbFile),
    sha256: artifact.sha256,
    bytes: artifact.bytes,
    createdAt: artifact.mtime,
    artifactMtime: artifact.mtime,
    authenticatedSnapshotCreatedAt: encryption?.containerCreatedAt ?? null,
    databaseIdentity,
    integrity: { outcome: "passed", detail: "ok" },
    plaintextSha256: plaintextArtifact.sha256,
    encryption,
    recoveryEvidenceEligible: encryption !== null,
    includedSessionSecret,
    sessionSecretFile: includedSessionSecret ? BACKUP_SECRET_FILENAME : null,
  };
  writeFileSync(
    join(backupDir, BACKUP_MANIFEST_FILENAME),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  log(`Backup complete: ${backupDir}`);
  return { backupDir, dbFile: finalDbFile, includedSessionSecret, manifest };
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

export interface RestoreOptions {
  /** Backup directory (containing vizshift.db) or a bare .db file. */
  source: string;
  /** Live database path to restore over. */
  dbPath: string;
  /** Live session-secret path to restore (only when the backup has one). */
  sessionSecretPath?: string;
  now?: Date;
  log?: (line: string) => void;
}

export interface RestoreResult {
  restoredDb: boolean;
  restoredSessionSecret: boolean;
  safetyCopy: string | null;
}

export function restoreSqliteBackup(opts: RestoreOptions): RestoreResult {
  const log = opts.log ?? ((l: string) => console.log(l));
  const src = resolve(opts.source);
  const srcIsDir = existsSync(src) && statSync(src).isDirectory();
  const srcDb = srcIsDir ? join(src, BACKUP_DB_FILENAME) : src;
  if (!existsSync(srcDb)) {
    throw new Error(
      srcIsDir
        ? `backup directory has no ${BACKUP_DB_FILENAME}: ${src}`
        : `backup file not found: ${srcDb}`,
    );
  }

  const integrity = sqliteIntegrityCheck(srcDb);
  if (!integrity.ok) {
    throw new Error(
      `refusing to restore: backup failed integrity_check (${integrity.detail})`,
    );
  }
  log(`Backup verified (integrity_check: ok): ${srcDb}`);

  // Safety net: never destroy the current database without a snapshot.
  // A raw file copy would MISS transactions still sitting in the -wal
  // sidecar (which we delete below), so the safety copy is taken with
  // VACUUM INTO — a synchronous, WAL-inclusive, standalone snapshot.
  let safetyCopy: string | null = null;
  if (existsSync(opts.dbPath)) {
    safetyCopy = `${opts.dbPath}.pre-restore-${backupTimestamp(opts.now)}`;
    const live = new BetterSqlite3(opts.dbPath);
    try {
      live.prepare("VACUUM INTO ?").run(safetyCopy);
    } finally {
      live.close();
    }
    const check = sqliteIntegrityCheck(safetyCopy);
    if (!check.ok) {
      throw new Error(
        `pre-restore safety copy failed integrity_check (${check.detail}) — aborting restore`,
      );
    }
    log(`Current database saved to ${basename(safetyCopy)} (WAL-inclusive snapshot)`);
  }

  // On Windows, a running server holds the database file open with a
  // mandatory lock — the copy fails with EBUSY/EPERM instead of silently
  // corrupting anything. Translate that into an actionable message rather
  // than a bare errno (POSIX systems would allow the overwrite, which is
  // exactly why the docs say to stop the app everywhere).
  try {
    copyFileSync(srcDb, opts.dbPath);
    // Stale WAL/SHM sidecars from the PREVIOUS database must not be applied
    // to the restored file — SQLite would replay unrelated frames into it.
    for (const suffix of ["-wal", "-shm"]) {
      rmSync(`${opts.dbPath}${suffix}`, { force: true });
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EBUSY" || code === "EPERM" || code === "EACCES") {
      throw new Error(
        `could not replace ${opts.dbPath} (${code}) — the database file is ` +
          "locked, most likely because the VizShift server or worker is " +
          "still running. Stop it, then re-run the restore. " +
          (safetyCopy
            ? `Your pre-restore safety copy is at ${safetyCopy}.`
            : "Nothing was modified."),
      );
    }
    throw err;
  }
  log(`Database restored → ${opts.dbPath} (stale -wal/-shm sidecars removed)`);

  let restoredSessionSecret = false;
  if (srcIsDir && opts.sessionSecretPath) {
    const srcSecret = join(src, BACKUP_SECRET_FILENAME);
    if (existsSync(srcSecret)) {
      copyFileSync(srcSecret, opts.sessionSecretPath);
      chmodSync(opts.sessionSecretPath, 0o600);
      restoredSessionSecret = true;
      log("Session secret restored (existing sessions stay valid).");
    }
  }
  return { restoredDb: true, restoredSessionSecret, safetyCopy };
}

// ---------------------------------------------------------------------------
// Retention pruning after a successful CLI backup (Task #329)
// ---------------------------------------------------------------------------

/**
 * Prunes `destRoot` to the newest N backups after a successful CLI backup,
 * reusing the traversal-safe pruneLocalBackups the in-app route uses.
 *
 *  - keepLast comes from the same admin-configured setting the in-app
 *    "Back up now" reads; falls back to the DEFAULT when the setting is
 *    unconfigured or the database read fails (cron must not care).
 *  - `protectName` (the backup just created) is never pruned.
 *  - Prune failures are logged, never thrown — a prune hiccup must not
 *    fail a backup that already succeeded (exit stays 0).
 *
 * Exported for tests.
 */
export async function pruneAfterCliBackup(
  destRoot: string,
  protectName: string,
  log: (line: string) => void = (l) => console.error(l),
): Promise<{ pruned: string[]; errors: string[] }> {
  const none = { pruned: [] as string[], errors: [] as string[] };
  try {
    // localBackupFs is filesystem-only — the route module would pull in the
    // whole server bootstrap (express, schedulers) via its middleware chain.
    const { pruneLocalBackups } = await import(
      "../server/services/localBackupFs"
    );
    const {
      loadBackupRetentionMeta,
      BACKUP_RETENTION_DEFAULT_KEEP_LAST,
    } = await import("../server/services/backupRetentionSettings");

    let keepLast = BACKUP_RETENTION_DEFAULT_KEEP_LAST;
    let source = "default";
    try {
      const meta = await loadBackupRetentionMeta();
      keepLast = meta.keepLast;
      source = meta.configured ? "admin-configured" : "default";
    } catch (err) {
      log(
        `sqlite-backup: could not read retention setting (${err instanceof Error ? err.message : err}) — using default keepLast=${keepLast}`,
      );
    }

    const result = pruneLocalBackups(destRoot, keepLast, protectName);
    if (result.pruned.length > 0) {
      log(
        `sqlite-backup: retention (${source} keepLast=${keepLast}) pruned ${result.pruned.length} old backup(s): ${result.pruned.join(", ")}`,
      );
    }
    for (const e of result.errors) {
      log(`sqlite-backup: prune failed for ${e} (backup itself succeeded)`);
    }
    return result;
  } catch (err) {
    // Never let pruning problems fail the backup that just succeeded.
    log(
      `sqlite-backup: retention pruning skipped (${err instanceof Error ? err.message : err})`,
    );
    return none;
  }
}

/** True when `dir` is the default managed backups root (<dataDir>/backups).
 *  Custom dest-dirs / --out paths are never pruned. */
function isDefaultBackupsRoot(dir: string, dataDir: string): boolean {
  return resolve(dir) === resolve(join(dataDir, "backups"));
}

// ---------------------------------------------------------------------------
// Legacy single-file CLI mode (no subcommand) — kept because
// scripts/sqlite-restore.ts, cron recipes, and the backup/restore
// integration test consume its stdout-path contract.
// ---------------------------------------------------------------------------

function die(msg: string): never {
  console.error(`sqlite-backup: ${msg}`);
  process.exit(2);
}

async function legacyFileBackupMain(argv: string[]): Promise<void> {
  const args: { out?: string; noPrune?: boolean } = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") args.out = argv[++i];
    else if (a === "--no-prune") args.noPrune = true;
    else if (a === "--help" || a === "-h") {
      console.log(
        "Usage: sqlite-backup [--out FILE] [--no-prune] | backup [dest-dir] [--no-prune] | restore <src> --yes\n" +
          "See the header of scripts/sqlite-backup.ts.",
      );
      process.exit(0);
    } else die(`Unknown argument: ${a}`);
  }

  const { resolveSqlitePath } = await import("../server/db.sqlite");
  const { resolveDataDir } = await import("../server/db/dataDir");
  const src = resolveSqlitePath();
  if (src === ":memory:") die("SQLITE_DB_PATH=:memory: — nothing durable to back up.");
  if (!existsSync(src)) {
    die(`database not found at ${src} — has the app booted at least once?`);
  }

  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = args.out ?? join(resolveDataDir(), "backups", `vizshift-backup-${ts}.db`);
  // Refuse symlinked/special-file destinations: following a link would land
  // the database (and the bundled session secret) somewhere the operator
  // didn't point at.
  for (const [p, label] of [
    [dest, "destination"],
    [`${dest}.session-secret`, "secret destination"],
  ] as const) {
    try {
      const st = lstatSync(p);
      if (st.isSymbolicLink() || !st.isFile()) {
        die(`${label} ${p} is a symlink or special file — refusing (use a regular file path)`);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  mkdirSync(dirname(dest), { recursive: true });

  // Online snapshot — consistent even mid-write thanks to the backup API.
  const live = new BetterSqlite3(src, { readonly: true, fileMustExist: true });
  try {
    await live.backup(dest);
  } finally {
    live.close();
  }
  // The copy inherits WAL mode; drop transient sidecars left by the check.
  for (const suffix of ["-wal", "-shm"]) {
    rmSync(`${dest}${suffix}`, { force: true });
  }

  const integrity = sqliteIntegrityCheck(dest);
  if (!integrity.ok) {
    console.error(`sqlite-backup: backup FAILED integrity_check: ${integrity.detail}`);
    console.error(`sqlite-backup: NOT safe to use. File left for forensics at: ${dest}`);
    process.exit(1);
  }
  console.error(`sqlite-backup: integrity_check ok (${dest})`);

  // Keep sessions across a restore: copy the auto-minted secret if present.
  const secretFile = join(resolveDataDir(), BACKUP_SECRET_FILENAME);
  if (existsSync(secretFile)) {
    copyFileSync(secretFile, `${dest}.session-secret`);
    chmodSync(`${dest}.session-secret`, 0o600);
    console.error(
      "sqlite-backup: bundled session-secret alongside the backup (owner-only where the OS enforces modes).",
    );
  }

  // Retention: prune the managed backups root after a successful backup.
  // Custom --out destinations are never pruned (see header).
  if (!args.noPrune && isDefaultBackupsRoot(dirname(dest), resolveDataDir())) {
    await pruneAfterCliBackup(dirname(dest), basename(dest));
  }

  console.log(dest); // stdout: path only
}

async function main(): Promise<void> {
  const optionValue = (name: string): string | undefined => {
    const index = process.argv.indexOf(name);
    return index < 0 ? undefined : process.argv[index + 1];
  };
  const encryptionKeyFile = optionValue("--encryption-key-file");
  const encryptionKeyReference = optionValue("--encryption-key-reference");
  const positional = process.argv
    .slice(2)
    .filter((a, index, all) =>
      a !== "--yes" && a !== "--no-prune" &&
      a !== "--encryption-key-file" && a !== "--encryption-key-reference" &&
      all[index - 1] !== "--encryption-key-file" &&
      all[index - 1] !== "--encryption-key-reference");
  const [cmd, arg] = positional;
  const yes = process.argv.includes("--yes");
  const noPrune = process.argv.includes("--no-prune");

  const { resolveDbProvider } = await import("../server/db/provider");
  if (resolveDbProvider() !== "sqlite") {
    console.error(
      "This tool manages the embedded SQLite database only. This install runs " +
        "DB_PROVIDER=mssql — use scripts/backup-db.sh / your SQL Server backup process.",
    );
    process.exit(1);
  }

  if (cmd !== "backup" && cmd !== "restore") {
    // Legacy single-file mode: no args, --out FILE, or --help.
    await legacyFileBackupMain(process.argv.slice(2));
    return;
  }

  const { resolveSqlitePath, rawSqliteHandle } = await import("../server/db.sqlite");
  const { resolveDataDir } = await import("../server/db/dataDir");
  const dbPath = resolveSqlitePath();
  const sessionSecretPath = join(resolveDataDir(), BACKUP_SECRET_FILENAME);

  if (cmd === "backup") {
    if (!existsSync(dbPath)) {
      console.error(`No database to back up yet (${dbPath} does not exist).`);
      process.exit(1);
    }
    const destRoot = arg
      ? resolve(arg)
      : join(resolveDataDir(), "backups");
    const result = await createSqliteBackup({
      raw: rawSqliteHandle(),
      destRoot,
      sessionSecretPath,
      encryptionKeyFile,
      encryptionKeyReference,
    });
    // Retention: prune the managed backups root after a successful backup.
    // Operator-chosen dest-dirs are never pruned (see header).
    if (!noPrune && isDefaultBackupsRoot(destRoot, resolveDataDir())) {
      await pruneAfterCliBackup(
        destRoot,
        basename(result.backupDir),
        (l) => console.log(l),
      );
    }
    return;
  }

  // cmd === "restore"
  if (!arg) {
    console.error(
      "Usage: npx tsx scripts/sqlite-backup.ts restore <backup-dir-or-db-file> [--yes]",
    );
    process.exit(1);
  }
  if (!yes) {
    console.error(
      "Restore REPLACES the current database. Stop the VizShift server and any\n" +
        "worker first (a running process would keep writing to the old file), then\n" +
        "re-run with --yes:\n" +
        `  npm run db:restore -- "${arg}" --yes`,
    );
    process.exit(1);
  }
  restoreSqliteBackup({ source: arg, dbPath, sessionSecretPath });
  console.log("Restore complete. Start VizShift normally.");
}

const isMain = process.argv[1] && process.argv[1].endsWith("sqlite-backup.ts");
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
