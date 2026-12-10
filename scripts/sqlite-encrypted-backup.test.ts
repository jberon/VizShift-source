import BetterSqlite3 from "better-sqlite3";
import {
  chmodSync,
  copyFileSync,
  mkdtempSync,
  lstatSync,
  readFileSync,
  rmSync,
  symlinkSync,
  statSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decryptSqliteBackup,
  cleanupStaleSqliteRecoveryStaging,
  createPrivateSqliteRecoveryStaging,
  encryptSqliteBackup,
  readSqliteEncryptionKey,
} from "./sqlite-encrypted-backup";
import {
  ensureSqliteDatabaseIdentity,
  ensureSqliteLedger,
  readSqliteDatabaseIdentity,
} from "./sqlite-migrate";
import { inspectBackupArtifact } from "./migration-recovery";

let dir: string;
let source: string;
let keyFile: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sqlite-envelope-"));
  source = join(dir, "source.db");
  keyFile = join(dir, "key");
  writeFileSync(keyFile, Buffer.alloc(32, 7), { mode: 0o600 });
  const db = new BetterSqlite3(source);
  ensureSqliteLedger(db);
  ensureSqliteDatabaseIdentity(db);
  db.exec("CREATE TABLE example (value TEXT); INSERT INTO example VALUES ('secret')");
  db.close();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("authenticated SQLite backup envelope", () => {
  it("round-trips and returns proof only after identity and digest verification", async () => {
    const encrypted = join(dir, "backup.db.enc");
    const restored = join(dir, "restored.db");
    await encryptSqliteBackup({
      plaintextPath: source,
      outputPath: encrypted,
      keyFile,
      keyReference: "operator-key",
    });
    const result = await decryptSqliteBackup({
      encryptedPath: encrypted,
      outputPath: restored,
      keyFile,
      keyReference: "operator-key",
    });
    const db = new BetterSqlite3(restored, { readonly: true });
    expect(db.prepare("SELECT value FROM example").pluck().get()).toBe("secret");
    expect(readSqliteDatabaseIdentity(db)).toBe(result.header.databaseIdentity);
    db.close();
    expect(result.verifiedEncryption).toMatchObject({
      kind: "sqlite-aes-256-gcm-container",
      authenticated: true,
      databaseIdentity: result.header.databaseIdentity,
      containerCreatedAt: result.header.createdAt,
    });
    expect(result.encryptedArtifact).toEqual(inspectBackupArtifact(encrypted));
  });

  it("preserves authenticated snapshot time when an artifact is copied and touched", async () => {
    const oldCreatedAt = new Date("2024-01-01T00:00:00.000Z");
    const encrypted = join(dir, "old.db.enc");
    const copied = join(dir, "copied.db.enc");
    const restored = join(dir, "restored.db");
    await encryptSqliteBackup({
      plaintextPath: source,
      outputPath: encrypted,
      keyFile,
      keyReference: "operator-key",
      now: oldCreatedAt,
    });
    copyFileSync(encrypted, copied);
    const currentMtime = new Date();
    utimesSync(copied, currentMtime, currentMtime);
    const result = await decryptSqliteBackup({
      encryptedPath: copied,
      outputPath: restored,
      keyFile,
      keyReference: "operator-key",
    });
    expect(result.verifiedEncryption.containerCreatedAt).toBe(
      oldCreatedAt.toISOString(),
    );
    expect(result.encryptedArtifact.mtime).not.toBe(oldCreatedAt.toISOString());

    const recentCreatedAt = new Date(Date.now() - 60_000);
    const recent = join(dir, "recent.db.enc");
    const recentCopy = join(dir, "recent-copy.db.enc");
    await encryptSqliteBackup({
      plaintextPath: source,
      outputPath: recent,
      keyFile,
      keyReference: "operator-key",
      now: recentCreatedAt,
    });
    copyFileSync(recent, recentCopy);
    utimesSync(recentCopy, currentMtime, currentMtime);
    const recentResult = await decryptSqliteBackup({
      encryptedPath: recentCopy,
      outputPath: join(dir, "recent-restored.db"),
      keyFile,
      keyReference: "operator-key",
    });
    expect(recentResult.verifiedEncryption.containerCreatedAt).toBe(
      recentCreatedAt.toISOString(),
    );
  });

  it("rejects a wrong key, tampering, truncation, and symlink input without plaintext residue", async () => {
    const encrypted = join(dir, "backup.db.enc");
    await encryptSqliteBackup({
      plaintextPath: source,
      outputPath: encrypted,
      keyFile,
      keyReference: "operator-key",
    });
    const wrongKey = join(dir, "wrong-key");
    writeFileSync(wrongKey, Buffer.alloc(32, 8), { mode: 0o600 });
    const output = join(dir, "failed.db");
    await expect(decryptSqliteBackup({
      encryptedPath: encrypted, outputPath: output, keyFile: wrongKey,
      keyReference: "operator-key",
    })).rejects.toThrow();
    expect(() => readFileSync(output)).toThrow();

    const bytes = readFileSync(encrypted);
    bytes[Math.floor(bytes.length / 2)] ^= 1;
    writeFileSync(encrypted, bytes);
    await expect(decryptSqliteBackup({
      encryptedPath: encrypted, outputPath: output, keyFile,
      keyReference: "operator-key",
    })).rejects.toThrow();

    const abusiveHeader = readFileSync(encrypted);
    abusiveHeader.writeUInt32BE(0xffff_ffff, 9);
    writeFileSync(encrypted, abusiveHeader);
    await expect(decryptSqliteBackup({
      encryptedPath: encrypted, outputPath: output, keyFile,
      keyReference: "operator-key",
    })).rejects.toThrow(/header length/);

    truncateSync(encrypted, 10);
    await expect(decryptSqliteBackup({
      encryptedPath: encrypted, outputPath: output, keyFile,
      keyReference: "operator-key",
    })).rejects.toThrow(/truncated/);
    const link = join(dir, "linked.enc");
    symlinkSync(encrypted, link);
    await expect(decryptSqliteBackup({
      encryptedPath: link, outputPath: output, keyFile,
      keyReference: "operator-key",
    })).rejects.toThrow(/non-symlink/);
  });

  it("requires a tightly permissioned exact-length key", () => {
    chmodSync(keyFile, 0o644);
    if (process.platform !== "win32") {
      expect(() => readSqliteEncryptionKey(keyFile)).toThrow(/permissions/);
    }
    chmodSync(keyFile, 0o600);
    writeFileSync(keyFile, "short");
    expect(() => readSqliteEncryptionKey(keyFile)).toThrow(/32 raw bytes/);
    writeFileSync(keyFile, `${"ab".repeat(32)}\n`);
    expect(readSqliteEncryptionKey(keyFile)).toHaveLength(32);
  });

  it("uses private staging and cleans only old owned directories", () => {
    const owned = createPrivateSqliteRecoveryStaging(dir);
    expect(statSync(owned).mode & 0o777).toBe(0o700);
    const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    utimesSync(owned, old, old);
    const unrelated = join(dir, "unrelated");
    writeFileSync(unrelated, "keep");
    const target = join(dir, ".vizshift-sqlite-recovery-link");
    symlinkSync(unrelated, target);
    expect(cleanupStaleSqliteRecoveryStaging(dir)).toEqual([
      basename(owned),
    ]);
    expect(readFileSync(unrelated, "utf8")).toBe("keep");
    expect(() => lstatSync(target)).not.toThrow();
  });
});