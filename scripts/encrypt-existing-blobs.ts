#!/usr/bin/env tsx
/**
 * Task #73 — Backfill: envelope-encrypt every existing on-disk blob.
 *
 * Walks the local storage adapter's uploads directory; for each blob
 * that lacks an `.env.json` sidecar (i.e. pre-Task-#73 unencrypted),
 * encrypts in place under a `.tmp` rename for atomicity, writes the
 * sidecar, swaps the temp into place, and emits an audit-log row of
 * action `blob_backfill_encrypted` per blob.
 *
 * Idempotent + resumable:
 *   - Already-encrypted blobs (sidecar present) are skipped.
 *   - On crash, partial `.tmp` files are detected and removed at the
 *     start of the next run.
 *   - `--limit=N` caps how many blobs the run touches (default
 *     unlimited) — operators can trickle through a large backlog.
 *   - `--dry-run` reports what would happen without touching disk.
 *
 * Usage:
 *   ENVELOPE_ENCRYPTION_ENABLED=true SESSION_SECRET=... \
 *     npx tsx scripts/encrypt-existing-blobs.ts [--limit=N] [--dry-run]
 *
 * The script does NOT enable the runtime encryption switch on its own
 * — operators set `ENVELOPE_ENCRYPTION_ENABLED=true` once the backfill
 * reports "0 unencrypted remaining" so new uploads also get encrypted.
 *
 * For S3-backed deployments use the S3 backfill path (TODO when the
 * S3 adapter is implemented; the helper functions here are reusable).
 */
import { promises as fsp } from "node:fs";
import path from "node:path";
import { encryptBuffer } from "../server/services/envelopeCrypto.js";
import { appendAuditLog } from "../server/audit/chain.js";

interface Args {
  limit: number | null;
  dryRun: boolean;
  storageDir: string;
}

function parseArgs(argv: string[]): Args {
  const out: Args = {
    limit: null,
    dryRun: false,
    storageDir:
      process.env.LOCAL_STORAGE_DIR ?? path.resolve(process.cwd(), "data/storage"),
  };
  for (const a of argv.slice(2)) {
    if (a === "--dry-run") out.dryRun = true;
    else if (a.startsWith("--limit=")) out.limit = parseInt(a.split("=")[1], 10);
    else if (a.startsWith("--storage-dir=")) out.storageDir = a.split("=")[1];
    else if (a === "--help" || a === "-h") {
      console.log("Usage: encrypt-existing-blobs.ts [--limit=N] [--dry-run] [--storage-dir=PATH]");
      process.exit(0);
    } else {
      console.error(`Unknown arg: ${a}`);
      process.exit(5);
    }
  }
  return out;
}

const UUID_RE = /^[a-f0-9-]{36}$/;

export interface BackfillResult {
  scanned: number;
  alreadyEncrypted: number;
  encrypted: number;
  skipped: { objectId: string; reason: string }[];
  remainingUnencrypted: number;
}

export async function backfillBlobs(args: Args, log: (s: string) => void = console.log): Promise<BackfillResult> {
  const uploadsDir = path.join(args.storageDir, "uploads");
  let entries: string[];
  try {
    entries = await fsp.readdir(uploadsDir);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      log(`uploads dir ${uploadsDir} does not exist — nothing to do.`);
      return { scanned: 0, alreadyEncrypted: 0, encrypted: 0, skipped: [], remainingUnencrypted: 0 };
    }
    throw err;
  }

  // Recovery sweep #1: an `.env.json.tmp` orphan whose matching
  // `.env.json` is missing means a prior run crashed AFTER the blob
  // rename but BEFORE the sidecar rename. The blob is already
  // ciphertext on disk; promoting the sidecar.tmp completes the
  // commit and returns the read path to "encrypted" semantics. The
  // runtime read path also self-heals this case but doing it here
  // avoids the per-read latency hit on N stranded blobs.
  for (const e of entries) {
    if (!e.endsWith(".env.json.tmp")) continue;
    const tmpPath = path.join(uploadsDir, e);
    const finalPath = tmpPath.slice(0, -".tmp".length);
    try {
      await fsp.access(finalPath);
      // Final exists alongside tmp → tmp is a duplicate; remove it.
      if (args.dryRun) log(`(dry-run) would unlink dup ${e}`);
      else {
        await fsp.unlink(tmpPath).catch(() => undefined);
        log(`removed dup sidecar.tmp ${e}`);
      }
    } catch {
      // Final missing → promote the tmp.
      if (args.dryRun) log(`(dry-run) would promote orphan sidecar ${e} → ${path.basename(finalPath)}`);
      else {
        await fsp.rename(tmpPath, finalPath).catch((err) => {
          log(`failed to promote ${e}: ${(err as Error).message}`);
        });
        log(`promoted orphan sidecar ${e}`);
      }
    }
  }

  // Recovery sweep #2: stale blob `.tmp` files from a prior crashed
  // run BEFORE either rename — safe to delete (no commit ever
  // happened; the original plaintext blob is still in place).
  const tmps = entries.filter((e) => e.endsWith(".tmp") && !e.endsWith(".env.json.tmp"));
  for (const t of tmps) {
    const p = path.join(uploadsDir, t);
    if (args.dryRun) log(`(dry-run) would unlink stale ${p}`);
    else {
      await fsp.unlink(p).catch(() => undefined);
      log(`removed stale temp file ${t}`);
    }
  }

  const blobs = entries.filter(
    (e) => UUID_RE.test(e) && !e.endsWith(".meta.json") && !e.endsWith(".env.json"),
  );

  const result: BackfillResult = {
    scanned: blobs.length,
    alreadyEncrypted: 0,
    encrypted: 0,
    skipped: [],
    remainingUnencrypted: 0,
  };

  for (const objectId of blobs) {
    if (args.limit !== null && result.encrypted >= args.limit) {
      result.remainingUnencrypted += 1;
      continue;
    }
    const blobPath = path.join(uploadsDir, objectId);
    const sidecarPath = `${blobPath}.env.json`;
    const tmpPath = `${blobPath}.tmp`;
    try {
      await fsp.access(sidecarPath);
      result.alreadyEncrypted += 1;
      continue;
    } catch {
      // No sidecar → unencrypted; proceed.
    }
    if (args.dryRun) {
      log(`(dry-run) would encrypt ${objectId}`);
      result.encrypted += 1;
      continue;
    }
    const tmpSidecarPath = `${sidecarPath}.tmp`;
    try {
      const plain = await fsp.readFile(blobPath);
      const { ciphertext, metadata } = await encryptBuffer(plain);
      // Atomic-commit order (matches LocalFilesystemAdapter.commitEncryptedBlob):
      //   1. write ciphertext to blob.tmp
      //   2. write sidecar to sidecar.tmp (NOT final) — original blob
      //      still plaintext; reader sees no final sidecar and serves
      //      the plaintext correctly
      //   3. rename blob.tmp → original blob (now ciphertext on disk;
      //      sidecar still .tmp; reader's auto-promote handles this
      //      window)
      //   4. rename sidecar.tmp → sidecar (commit point)
      // No crash window allows the reader to silently treat the
      // ciphertext blob as plaintext.
      await fsp.writeFile(tmpPath, ciphertext);
      await fsp.writeFile(tmpSidecarPath, JSON.stringify(metadata), "utf8");
      await fsp.rename(tmpPath, blobPath);
      await fsp.rename(tmpSidecarPath, sidecarPath);
      result.encrypted += 1;
      try {
        await appendAuditLog({
          action: "blob_backfill_encrypted",
          jobId: null,
          userId: null,
          username: "backfill:encrypt-existing-blobs",
          ipAddress: null,
          userAgent: null,
          details: JSON.stringify({
            objectId,
            kekProvider: metadata.kekProvider,
            kekVersion: metadata.kekVersion,
            plainSize: metadata.plainSize,
          }),
        });
      } catch (err) {
        log(`audit append failed for ${objectId}: ${(err as Error).message} (encryption succeeded)`);
      }
    } catch (err) {
      result.skipped.push({ objectId, reason: (err as Error).message });
      // Clean up both partial temps.
      await fsp.unlink(tmpPath).catch(() => undefined);
      await fsp.unlink(tmpSidecarPath).catch(() => undefined);
    }
  }
  result.remainingUnencrypted += result.skipped.length;
  return result;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv);
  const result = await backfillBlobs(args);
  console.log(JSON.stringify(result, null, 2));
  if (result.skipped.length > 0) process.exit(1);
}

if (process.argv[1] && process.argv[1].endsWith("encrypt-existing-blobs.ts")) {
  main().catch((err) => {
    console.error("backfill failed:", err);
    process.exit(1);
  });
}
