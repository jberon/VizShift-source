import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  createReadStream,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { z } from "zod";
import {
  canonicalJson,
  type BackupArtifactInspection,
  type VerifiedEncryption,
} from "./migration-recovery";
import { readSqliteDatabaseIdentity } from "./sqlite-migrate";

const MAGIC = Buffer.from("VZSQLENC", "ascii");
const VERSION = 1;
const PREFIX_BYTES = MAGIC.length + 1 + 4;
const TAG_BYTES = 16;
const MAX_HEADER_BYTES = 16_384;
export const SQLITE_RECOVERY_STAGING_PREFIX = ".vizshift-sqlite-recovery-";
const STALE_STAGING_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const HEADER_SCHEMA = z.object({
  algorithm: z.literal("aes-256-gcm"),
  iv: z.string().regex(/^[0-9a-f]{24}$/),
  plaintextSha256: z.string().regex(/^[0-9a-f]{64}$/),
  databaseIdentity: z.string().regex(/^sqlite:[0-9a-f-]{36}$/),
  createdAt: z.string().datetime({ offset: true }),
  keyReference: z.string().min(1).max(256).regex(/^[^\u0000-\u001f\u007f]+$/),
}).strict();

export interface SqliteEnvelopeHeader extends z.infer<typeof HEADER_SCHEMA> {}

export function createPrivateSqliteRecoveryStaging(root: string): string {
  mkdirSync(root, { recursive: true });
  const directory = mkdtempSync(join(root, SQLITE_RECOVERY_STAGING_PREFIX));
  chmodSync(directory, 0o700);
  return directory;
}

/** Removes only old, real directories minted by this module. */
export function cleanupStaleSqliteRecoveryStaging(
  root: string,
  now: Date = new Date(),
): string[] {
  let names: string[];
  try { names = readdirSync(root); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const removed: string[] = [];
  for (const name of names) {
    if (!name.startsWith(SQLITE_RECOVERY_STAGING_PREFIX)) continue;
    const path = join(root, name);
    const st = lstatSync(path);
    if (st.isSymbolicLink() || !st.isDirectory()) continue;
    if (now.getTime() - st.mtimeMs < STALE_STAGING_TTL_MS) continue;
    rmSync(path, { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

function regular(path: string, label: string) {
  const st = lstatSync(path);
  if (st.isSymbolicLink() || !st.isFile()) throw new Error(`${label} must be a regular non-symlink file`);
  return st;
}

export function readSqliteEncryptionKey(path: string): Buffer {
  regular(path, "Encryption key");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error("Encryption key must be a regular file");
    if (process.platform !== "win32" && (st.mode & 0o077) !== 0) {
      throw new Error("Encryption key file permissions must deny group and other access");
    }
    const raw = readFileSync(fd);
    if (raw.length === 32) return Buffer.from(raw);
    const text = raw.toString("ascii");
    const match = /^([0-9a-fA-F]{64})(?:\r?\n)?$/.exec(text);
    if (match) {
      return Buffer.from(match[1], "hex");
    }
    throw new Error("Encryption key file must contain exactly 32 raw bytes or 64 hex characters");
  } finally {
    closeSync(fd);
  }
}

async function fileDigest(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

function destinationTemp(path: string): { fd: number; temporary: string } {
  try {
    const st = lstatSync(path);
    if (st.isSymbolicLink() || !st.isFile()) throw new Error("Destination must be a regular non-symlink file");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const temporary = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
  return { fd: openSync(temporary, "wx", 0o600), temporary };
}

export async function encryptSqliteBackup(input: {
  plaintextPath: string;
  outputPath: string;
  keyFile: string;
  keyReference: string;
  now?: Date;
}): Promise<{ header: SqliteEnvelopeHeader; encryptedPath: string }> {
  regular(input.plaintextPath, "Plaintext backup");
  const db = new BetterSqlite3(input.plaintextPath, { readonly: true, fileMustExist: true });
  let databaseIdentity: string | null;
  try { databaseIdentity = readSqliteDatabaseIdentity(db); } finally { db.close(); }
  if (!databaseIdentity) throw new Error("SQLite backup has no durable database identity");
  const key = readSqliteEncryptionKey(input.keyFile);
  const header = HEADER_SCHEMA.parse({
    algorithm: "aes-256-gcm",
    iv: randomBytes(12).toString("hex"),
    plaintextSha256: await fileDigest(input.plaintextPath),
    databaseIdentity,
    createdAt: (input.now ?? new Date()).toISOString(),
    keyReference: input.keyReference,
  });
  const encoded = Buffer.from(canonicalJson(header), "utf8");
  if (encoded.length > MAX_HEADER_BYTES) throw new Error("Encrypted backup header is too large");
  const prefix = Buffer.alloc(PREFIX_BYTES);
  MAGIC.copy(prefix);
  prefix[MAGIC.length] = VERSION;
  prefix.writeUInt32BE(encoded.length, MAGIC.length + 1);
  const { fd, temporary } = destinationTemp(input.outputPath);
  try {
    writeSync(fd, prefix);
    writeSync(fd, encoded);
    const cipher = createCipheriv("aes-256-gcm", key, Buffer.from(header.iv, "hex"));
    cipher.setAAD(Buffer.concat([prefix, encoded]));
    for await (const chunk of createReadStream(input.plaintextPath)) {
      const encrypted = cipher.update(chunk as Buffer);
      if (encrypted.length) writeSync(fd, encrypted);
    }
    const final = cipher.final();
    if (final.length) writeSync(fd, final);
    writeSync(fd, cipher.getAuthTag());
    fsyncSync(fd);
    closeSync(fd);
    renameSync(temporary, input.outputPath);
    chmodSync(input.outputPath, 0o600);
    return { header, encryptedPath: input.outputPath };
  } catch (error) {
    try { closeSync(fd); } catch { /* already closed */ }
    try { unlinkSync(temporary); } catch { /* absent */ }
    throw error;
  } finally {
    key.fill(0);
  }
}

function readExactly(fd: number, buffer: Buffer, position: number): void {
  let offset = 0;
  while (offset < buffer.length) {
    const n = readSync(fd, buffer, offset, buffer.length - offset, position + offset);
    if (!n) throw new Error("Encrypted backup is truncated");
    offset += n;
  }
}

export async function decryptSqliteBackup(input: {
  encryptedPath: string;
  outputPath: string;
  keyFile: string;
  keyReference: string;
  expectedDatabaseIdentity?: string;
}): Promise<{
  header: SqliteEnvelopeHeader;
  verifiedEncryption: VerifiedEncryption;
  encryptedArtifact: BackupArtifactInspection;
}> {
  regular(input.encryptedPath, "Encrypted backup");
  const inFd = openSync(input.encryptedPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  const source = fstatSync(inFd);
  if (!source.isFile()) {
    closeSync(inFd);
    throw new Error("Encrypted backup descriptor is not a regular file");
  }
  if (source.size < PREFIX_BYTES + TAG_BYTES) {
    closeSync(inFd);
    throw new Error("Encrypted backup is truncated");
  }
  const envelopeHash = createHash("sha256");
  const hashBuffer = Buffer.allocUnsafe(1024 * 1024);
  let hashPosition = 0;
  while (hashPosition < source.size) {
    const n = readSync(
      inFd,
      hashBuffer,
      0,
      Math.min(hashBuffer.length, source.size - hashPosition),
      hashPosition,
    );
    if (!n) {
      closeSync(inFd);
      throw new Error("Encrypted backup changed or was truncated while reading");
    }
    envelopeHash.update(hashBuffer.subarray(0, n));
    hashPosition += n;
  }
  const encryptedArtifact: BackupArtifactInspection = {
    artifactFilename: basename(input.encryptedPath),
    sha256: envelopeHash.digest("hex"),
    bytes: source.size,
    mtime: source.mtime.toISOString(),
  };
  const { fd: outFd, temporary } = destinationTemp(input.outputPath);
  const key = readSqliteEncryptionKey(input.keyFile);
  let installedOutput = false;
  try {
    const prefix = Buffer.alloc(PREFIX_BYTES);
    readExactly(inFd, prefix, 0);
    if (!prefix.subarray(0, MAGIC.length).equals(MAGIC) || prefix[MAGIC.length] !== VERSION) {
      throw new Error("Encrypted backup magic or version is invalid");
    }
    const headerLength = prefix.readUInt32BE(MAGIC.length + 1);
    if (headerLength < 2 || headerLength > MAX_HEADER_BYTES ||
        PREFIX_BYTES + headerLength + TAG_BYTES > source.size) {
      throw new Error("Encrypted backup header length is invalid");
    }
    const encoded = Buffer.alloc(headerLength);
    readExactly(inFd, encoded, PREFIX_BYTES);
    let json: unknown;
    try { json = JSON.parse(encoded.toString("utf8")); } catch { throw new Error("Encrypted backup header JSON is invalid"); }
    const header = HEADER_SCHEMA.parse(json);
    if (canonicalJson(header) !== encoded.toString("utf8")) throw new Error("Encrypted backup header is not canonical");
    if (header.keyReference !== input.keyReference) throw new Error("Encryption key reference does not match");
    if (input.expectedDatabaseIdentity && header.databaseIdentity !== input.expectedDatabaseIdentity) {
      throw new Error("Encrypted backup database identity does not match");
    }
    const tag = Buffer.alloc(TAG_BYTES);
    readExactly(inFd, tag, source.size - TAG_BYTES);
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(header.iv, "hex"));
    decipher.setAAD(Buffer.concat([prefix, encoded]));
    decipher.setAuthTag(tag);
    const hash = createHash("sha256");
    let position = PREFIX_BYTES + headerLength;
    let remaining = source.size - TAG_BYTES - position;
    const buffer = Buffer.allocUnsafe(Math.min(1024 * 1024, Math.max(1, remaining)));
    while (remaining > 0) {
      const n = readSync(inFd, buffer, 0, Math.min(buffer.length, remaining), position);
      if (!n) throw new Error("Encrypted backup is truncated");
      position += n; remaining -= n;
      const plain = decipher.update(buffer.subarray(0, n));
      hash.update(plain); writeSync(outFd, plain);
    }
    const final = decipher.final();
    hash.update(final); if (final.length) writeSync(outFd, final);
    if (hash.digest("hex") !== header.plaintextSha256) throw new Error("Plaintext digest does not match authenticated header");
    fsyncSync(outFd);
    closeSync(outFd);
    renameSync(temporary, input.outputPath);
    installedOutput = true;
    chmodSync(input.outputPath, 0o600);
    const restored = new BetterSqlite3(input.outputPath, { readonly: true, fileMustExist: true });
    let identity: string | null;
    try { identity = readSqliteDatabaseIdentity(restored); } finally { restored.close(); }
    if (identity !== header.databaseIdentity) {
      throw new Error("Decrypted database identity does not match authenticated header");
    }
    return {
      header,
      verifiedEncryption: {
        kind: "sqlite-aes-256-gcm-container",
        containerVersion: 1,
        authenticated: true,
        keyReference: header.keyReference,
        plaintextSha256: header.plaintextSha256,
        databaseIdentity: header.databaseIdentity,
        containerCreatedAt: header.createdAt,
      },
      encryptedArtifact,
    };
  } catch (error) {
    try { closeSync(outFd); } catch { /* already closed */ }
    try { unlinkSync(temporary); } catch { /* absent */ }
    if (installedOutput) {
      try { unlinkSync(input.outputPath); } catch { /* absent */ }
    }
    throw error;
  } finally {
    closeSync(inFd);
    key.fill(0);
  }
}