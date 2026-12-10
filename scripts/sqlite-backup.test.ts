// Hermetic tests for the SQLite backup/restore helpers — real better-sqlite3
// against temp files (no server, no singleton). The CLI wiring (provider
// refusal, --yes guard) is covered by ephemeral runs; these pin the core
// invariants: online-consistent snapshots, integrity gating, sidecar hygiene,
// session-secret round-trip, and safety copies.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import BetterSqlite3 from "better-sqlite3";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BACKUP_DB_FILENAME,
  BACKUP_MANIFEST_FILENAME,
  BACKUP_SECRET_FILENAME,
  backupTimestamp,
  createSqliteBackup,
  restoreSqliteBackup,
  sqliteIntegrityCheck,
} from "./sqlite-backup";
import { ensureSqliteDatabaseIdentity, ensureSqliteLedger } from "./sqlite-migrate";

let dir: string;
let dbPath: string;
let raw: BetterSqlite3.Database;
const silent = () => {};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "qs-backup-test-"));
  dbPath = join(dir, "live.db");
  raw = new BetterSqlite3(dbPath);
  raw.pragma("journal_mode = WAL");
  raw.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
  raw.prepare("INSERT INTO t (v) VALUES (?)").run("original");
});

afterEach(() => {
  raw.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("backupTimestamp", () => {
  it("is filesystem-safe and sortable", () => {
    expect(backupTimestamp(new Date(2026, 7, 5, 9, 3, 1))).toBe("20260805-090301");
  });
});

describe("sqliteIntegrityCheck", () => {
  it("passes on a healthy database", () => {
    expect(sqliteIntegrityCheck(dbPath).ok).toBe(true);
  });

  it("fails on garbage and on missing files without throwing", () => {
    const junk = join(dir, "junk.db");
    writeFileSync(junk, "this is not a sqlite file at all, padded ".repeat(20));
    expect(sqliteIntegrityCheck(junk).ok).toBe(false);
    expect(sqliteIntegrityCheck(join(dir, "nope.db")).ok).toBe(false);
  });
});

describe("createSqliteBackup", () => {
  it("produces a consistent standalone snapshot with manifest, no sidecars", async () => {
    // Leave uncheckpointed WAL frames pending so the online API must fold them in.
    raw.prepare("INSERT INTO t (v) VALUES (?)").run("in-wal");
    const res = await createSqliteBackup({
      raw,
      destRoot: join(dir, "backups"),
      now: new Date(2026, 7, 5, 12, 0, 0),
      log: silent,
    });
    expect(res.backupDir).toContain("vizshift-backup-20260805-120000");
    const names = readdirSync(res.backupDir).sort();
    expect(names).toEqual([BACKUP_MANIFEST_FILENAME, BACKUP_DB_FILENAME].sort());
    // Snapshot is standalone and contains the WAL row.
    const copy = new BetterSqlite3(res.dbFile, { readonly: true });
    const rows = copy.prepare("SELECT v FROM t ORDER BY id").all() as { v: string }[];
    copy.close();
    expect(rows.map((r) => r.v)).toEqual(["original", "in-wal"]);
    expect(res.includedSessionSecret).toBe(false);
    const manifest = JSON.parse(
      readFileSync(join(res.backupDir, BACKUP_MANIFEST_FILENAME), "utf8"),
    );
    expect(manifest).toMatchObject({
      schemaVersion: 3,
      provider: "sqlite",
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      bytes: statSync(res.dbFile).size,
      integrity: { outcome: "passed", detail: "ok" },
      encryption: null,
      artifactMtime: expect.any(String),
      authenticatedSnapshotCreatedAt: null,
      recoveryEvidenceEligible: false,
      databaseIdentity: null,
    });
  });

  it("records the durable database identity when present", async () => {
    ensureSqliteLedger(raw);
    const identity = ensureSqliteDatabaseIdentity(raw);
    const res = await createSqliteBackup({
      raw,
      destRoot: join(dir, "backups"),
      log: silent,
    });
    expect(res.manifest.databaseIdentity).toBe(identity);
  });

  it("emits only the encrypted recovery artifact when encryption is requested", async () => {
    ensureSqliteLedger(raw);
    const identity = ensureSqliteDatabaseIdentity(raw);
    const keyFile = join(dir, "backup-key");
    writeFileSync(keyFile, Buffer.alloc(32, 4), { mode: 0o600 });
    const res = await createSqliteBackup({
      raw,
      destRoot: join(dir, "backups"),
      encryptionKeyFile: keyFile,
      encryptionKeyReference: "operator-key",
      log: silent,
    });
    expect(res.dbFile).toMatch(/\.enc$/);
    expect(readdirSync(res.backupDir)).not.toContain(BACKUP_DB_FILENAME);
    expect(res.manifest).toMatchObject({
      schemaVersion: 3,
      databaseIdentity: identity,
      recoveryEvidenceEligible: true,
      encryption: {
        kind: "sqlite-aes-256-gcm-container",
        authenticated: true,
        keyReference: "operator-key",
        containerCreatedAt: expect.any(String),
      },
      artifactMtime: expect.any(String),
      authenticatedSnapshotCreatedAt: expect.any(String),
    });
    expect(res.manifest.authenticatedSnapshotCreatedAt).toBe(
      res.manifest.encryption?.containerCreatedAt,
    );
  });

  it("removes private plaintext staging and final backup set on encryption failure", async () => {
    ensureSqliteLedger(raw);
    ensureSqliteDatabaseIdentity(raw);
    const keyFile = join(dir, "bad-key");
    writeFileSync(keyFile, "short", { mode: 0o600 });
    const root = join(dir, "backups");
    await expect(createSqliteBackup({
      raw,
      destRoot: root,
      encryptionKeyFile: keyFile,
      encryptionKeyReference: "operator-key",
      log: silent,
    })).rejects.toThrow();
    expect(readdirSync(root)).toEqual([]);
  });

  it("includes the session-secret file with 0600 perms when present", async () => {
    const secretPath = join(dir, "session-secret");
    writeFileSync(secretPath, "s".repeat(64) + "\n", { mode: 0o600 });
    const res = await createSqliteBackup({
      raw,
      destRoot: join(dir, "backups"),
      sessionSecretPath: secretPath,
      log: silent,
    });
    const copied = join(res.backupDir, BACKUP_SECRET_FILENAME);
    expect(readFileSync(copied, "utf8")).toBe("s".repeat(64) + "\n");
    expect(statSync(copied).mode & 0o777).toBe(0o600);
    expect(res.includedSessionSecret).toBe(true);
    expect(readFileSync(join(res.backupDir, BACKUP_MANIFEST_FILENAME), "utf8")).toContain(
      BACKUP_SECRET_FILENAME,
    );
  });
});

describe("restoreSqliteBackup", () => {
  it("restores from a backup dir, keeps a WAL-inclusive safety copy, removes stale sidecars", async () => {
    const backup = await createSqliteBackup({
      raw,
      destRoot: join(dir, "backups"),
      log: silent,
    });
    // Mutate the live DB after the backup so the new row lives ONLY in the
    // -wal sidecar (autocheckpoint off, no checkpoint), then simulate a
    // server that was killed without checkpointing by snapshotting the
    // db + wal FILES as they sit on disk. A naive file copy of the .db
    // alone would silently miss the WAL-only row.
    raw.pragma("wal_autocheckpoint = 0");
    raw.prepare("INSERT INTO t (v) VALUES (?)").run("after-backup-in-wal-only");
    expect(existsSync(`${dbPath}-wal`)).toBe(true);
    const crashedPath = join(dir, "crashed.db");
    copyFileSync(dbPath, crashedPath);
    copyFileSync(`${dbPath}-wal`, `${crashedPath}-wal`);

    const res = restoreSqliteBackup({
      source: backup.backupDir,
      dbPath: crashedPath,
      now: new Date(2026, 7, 6, 8, 0, 0),
      log: silent,
    });
    expect(res.safetyCopy).toBe(`${crashedPath}.pre-restore-20260806-080000`);
    expect(existsSync(res.safetyCopy!)).toBe(true);
    expect(existsSync(`${crashedPath}-wal`)).toBe(false);
    expect(existsSync(`${crashedPath}-shm`)).toBe(false);

    // The safety copy must contain the uncheckpointed WAL row — this is the
    // "rollback after a mistaken restore loses nothing" guarantee.
    const safety = new BetterSqlite3(res.safetyCopy!, { readonly: true });
    const safetyRows = safety.prepare("SELECT v FROM t ORDER BY id").all() as { v: string }[];
    safety.close();
    expect(safetyRows.map((r) => r.v)).toEqual(["original", "after-backup-in-wal-only"]);

    const restored = new BetterSqlite3(crashedPath, { readonly: true });
    const rows = restored.prepare("SELECT v FROM t ORDER BY id").all() as { v: string }[];
    restored.close();
    expect(rows.map((r) => r.v)).toEqual(["original"]); // pre-backup state
  });

  it("restores the session-secret when the backup dir includes one", async () => {
    const secretSrc = join(dir, "session-secret");
    writeFileSync(secretSrc, "old-secret-".padEnd(64, "x") + "\n", { mode: 0o600 });
    const backup = await createSqliteBackup({
      raw,
      destRoot: join(dir, "backups"),
      sessionSecretPath: secretSrc,
      log: silent,
    });
    writeFileSync(secretSrc, "NEWER-secret-".padEnd(64, "y") + "\n", { mode: 0o600 });

    const res = restoreSqliteBackup({
      source: backup.backupDir,
      dbPath,
      sessionSecretPath: secretSrc,
      log: silent,
    });
    expect(res.restoredSessionSecret).toBe(true);
    expect(readFileSync(secretSrc, "utf8")).toBe("old-secret-".padEnd(64, "x") + "\n");
    expect(statSync(secretSrc).mode & 0o777).toBe(0o600);
  });

  it("refuses to restore a corrupt backup and leaves the live db untouched", () => {
    const junk = join(dir, "corrupt.db");
    writeFileSync(junk, "definitely not sqlite ".repeat(30));
    expect(() => restoreSqliteBackup({ source: junk, dbPath, log: silent })).toThrow(
      /integrity_check/,
    );
    // Live DB untouched.
    expect(sqliteIntegrityCheck(dbPath).ok).toBe(true);
  });

  it("errors clearly when the backup dir has no database file", () => {
    const empty = join(dir, "empty-backup");
    rmSync(empty, { recursive: true, force: true });
    writeFileSync(join(dir, "unrelated.txt"), "x");
    expect(() =>
      restoreSqliteBackup({ source: join(dir, "unrelated.txt"), dbPath, log: silent }),
    ).not.toThrow(/no such/); // it's a file source — integrity check catches it
    // Directory without vizshift.db:
    const bare = mkdtempSync(join(dir, "bare-"));
    expect(() => restoreSqliteBackup({ source: bare, dbPath, log: silent })).toThrow(
      new RegExp(BACKUP_DB_FILENAME),
    );
  });
});
