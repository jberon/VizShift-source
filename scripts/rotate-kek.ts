#!/usr/bin/env tsx
/**
 * Task #73 — KEK rotation: re-wrap every DEK under the new KEK
 * version while leaving the actual blob ciphertext untouched.
 *
 * Walks the local storage adapter's uploads directory; for each blob
 * with an `.env.json` sidecar whose `kekVersion` ≠ the provider's
 * current version, unwraps the DEK under the old version, re-wraps
 * under the new version, rewrites the sidecar in place. The blob
 * file itself (which uses the per-blob DEK, not the KEK) is never
 * touched — that's the entire point of envelope encryption.
 *
 * The OLD KEK version MUST remain readable by the provider for the
 * 90-day grace window — the LocalKekProvider derives KEKs on demand
 * from the stable SESSION_SECRET so any version is reachable; the
 * Azure / Thales providers must keep the prior key version retained
 * (Azure: don't delete the key version; Thales: don't deactivate).
 *
 * Usage:
 *   KEK_LOCAL_VERSION=v2 SESSION_SECRET=... \
 *     npx tsx scripts/rotate-kek.ts [--limit=N] [--dry-run]
 *
 * Idempotent: re-running after success is a no-op (every sidecar
 * already at the current version is skipped).
 */
import { promises as fsp } from "node:fs";
import path from "node:path";
import {
  isEnvelopeMetadata,
  type EnvelopeMetadata,
} from "../server/services/envelopeCrypto.js";
import { getKekProvider } from "../server/services/kek/provider.js";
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
      console.log("Usage: rotate-kek.ts [--limit=N] [--dry-run] [--storage-dir=PATH]");
      process.exit(0);
    } else {
      console.error(`Unknown arg: ${a}`);
      process.exit(5);
    }
  }
  return out;
}

export interface RotationResult {
  scanned: number;
  alreadyCurrent: number;
  rotated: number;
  failed: { objectId: string; reason: string }[];
  newVersion: string;
}

export async function rotateAllDeks(args: Args, log: (s: string) => void = console.log): Promise<RotationResult> {
  const provider = getKekProvider();
  const newVersion = provider.currentVersion();
  const uploadsDir = path.join(args.storageDir, "uploads");

  try {
    await appendAuditLog({
      action: "kek_rotation_started",
      jobId: null,
      userId: null,
      username: "rotate-kek",
      ipAddress: null,
      userAgent: null,
      details: JSON.stringify({ newVersion, kekProvider: provider.name }),
    });
  } catch (err) {
    log(`audit append failed for kek_rotation_started: ${(err as Error).message}`);
  }

  let entries: string[];
  try {
    entries = await fsp.readdir(uploadsDir);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      log(`uploads dir ${uploadsDir} does not exist — nothing to rotate.`);
      return { scanned: 0, alreadyCurrent: 0, rotated: 0, failed: [], newVersion };
    }
    throw err;
  }

  const sidecars = entries.filter((e) => e.endsWith(".env.json"));
  const result: RotationResult = {
    scanned: sidecars.length,
    alreadyCurrent: 0,
    rotated: 0,
    failed: [],
    newVersion,
  };

  for (const fname of sidecars) {
    if (args.limit !== null && result.rotated >= args.limit) break;
    const sidecarPath = path.join(uploadsDir, fname);
    const objectId = fname.replace(/\.env\.json$/, "");
    try {
      const raw = await fsp.readFile(sidecarPath, "utf8");
      const meta = JSON.parse(raw);
      if (!isEnvelopeMetadata(meta)) {
        result.failed.push({ objectId, reason: "sidecar shape check failed" });
        continue;
      }
      if (meta.kekVersion === newVersion && meta.kekProvider === provider.name) {
        result.alreadyCurrent += 1;
        continue;
      }
      if (args.dryRun) {
        log(`(dry-run) would rotate ${objectId} from ${meta.kekVersion} → ${newVersion}`);
        result.rotated += 1;
        continue;
      }
      const dek = await provider.unwrap({
        wrappedDek: meta.wrappedDek,
        kekVersion: meta.kekVersion,
      });
      const wrapped = await provider.wrap(dek);
      dek.fill(0);
      const updated: EnvelopeMetadata = {
        ...meta,
        wrappedDek: wrapped.wrappedDek,
        kekProvider: wrapped.kekProvider,
        kekVersion: wrapped.kekVersion,
      };
      // Atomic swap via tmp + rename.
      const tmp = `${sidecarPath}.tmp`;
      await fsp.writeFile(tmp, JSON.stringify(updated), "utf8");
      await fsp.rename(tmp, sidecarPath);
      result.rotated += 1;
      if (result.rotated % 100 === 0) {
        try {
          await appendAuditLog({
            action: "kek_rotation_progress",
            jobId: null,
            userId: null,
            username: "rotate-kek",
            ipAddress: null,
            userAgent: null,
            details: JSON.stringify({ rotated: result.rotated, newVersion }),
          });
        } catch {
          /* progress audit is best-effort */
        }
      }
    } catch (err) {
      result.failed.push({ objectId, reason: (err as Error).message });
    }
  }

  try {
    await appendAuditLog({
      action: result.failed.length > 0 ? "kek_rotation_failed" : "kek_rotation_completed",
      jobId: null,
      userId: null,
      username: "rotate-kek",
      ipAddress: null,
      userAgent: null,
      details: JSON.stringify({
        newVersion,
        kekProvider: provider.name,
        rotated: result.rotated,
        alreadyCurrent: result.alreadyCurrent,
        failed: result.failed.length,
      }),
    });
  } catch (err) {
    log(`audit append failed for kek_rotation completion: ${(err as Error).message}`);
  }

  return result;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv);
  const result = await rotateAllDeks(args);
  console.log(JSON.stringify(result, null, 2));
  if (result.failed.length > 0) process.exit(1);
}

if (process.argv[1] && process.argv[1].endsWith("rotate-kek.ts")) {
  main().catch((err) => {
    console.error("rotation failed:", err);
    process.exit(1);
  });
}
