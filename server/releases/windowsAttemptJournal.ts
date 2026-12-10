import { constants } from "node:fs";
import { lstat, mkdir, open, opendir, unlink } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import type { WindowsPackageIdentity } from "@shared/windowsRelease";

export const WINDOWS_ATTEMPT_DIRECTORY = "dependency-advisory-attempts";
export const WINDOWS_ATTEMPT_SCAN_LIMIT = 256;
const RETAIN = 64;
export const windowsAttemptIdPattern = /^\d{13}-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}-[a-f0-9]{64}$/;
export interface WindowsAttempt { attemptId: string; attemptedAt: string }

function fingerprint(identity: WindowsPackageIdentity): string {
  const values = [identity.zipSha256, identity.packageLockSha256, identity.inventorySha256];
  if (values.some((value) => !/^[a-f0-9]{64}$/.test(value))) throw new Error("Invalid attempt identity");
  return createHash("sha256").update(values.join(":")).digest("hex");
}

async function directoryStat(directory: string) {
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Invalid attempt directory");
  return stat;
}

async function scan(directory: string): Promise<string[]> {
  const before = await directoryStat(directory);
  const names: string[] = [];
  const entries = await opendir(directory);
  for await (const entry of entries) {
    if (names.length >= WINDOWS_ATTEMPT_SCAN_LIMIT || !windowsAttemptIdPattern.test(entry.name)) {
      throw new Error("Invalid attempt journal");
    }
    const stat = await lstat(path.join(directory, entry.name));
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== 0 || stat.nlink !== 1) {
      throw new Error("Invalid attempt marker");
    }
    names.push(entry.name);
  }
  const after = await directoryStat(directory);
  if (before.ino !== after.ino || before.dev !== after.dev) throw new Error("Attempt directory changed");
  return names.sort();
}

export async function readLatestWindowsAttempt(directory: string, identity: WindowsPackageIdentity): Promise<WindowsAttempt | null> {
  const suffix = `-${fingerprint(identity)}`;
  let names: string[];
  try {
    names = await scan(path.join(directory, WINDOWS_ATTEMPT_DIRECTORY));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const attemptId = names.filter((name) => name.endsWith(suffix)).at(-1);
  return attemptId ? { attemptId, attemptedAt: new Date(Number(attemptId.slice(0, 13))).toISOString() } : null;
}

async function syncDirectory(directory: string, platform: NodeJS.Platform): Promise<void> {
  const before = await directoryStat(directory);
  // Node cannot portably open/fsync directory handles on Windows (EPERM/EISDIR).
  // The immutable marker's FileHandle.sync / FlushFileBuffers remains mandatory.
  // Other platforms must surface directory IO errors, never silently skip them.
  if (platform === "win32") return;
  const handle = await open(directory, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await handle.stat();
    if (stat.ino !== before.ino || stat.dev !== before.dev) throw new Error("Attempt directory changed");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Immutable, empty, exclusive markers invalidate old receipts before any receipt IO.
 * Failed syncs deliberately leave their marker behind. Never roll back an attempt.
 */
export async function createWindowsAttempt(
  directory: string, identity: WindowsPackageIdentity, timestampMs: number,
  // Explicit test seam; production callers always use the actual host platform.
  platform: NodeJS.Platform = process.platform,
): Promise<WindowsAttempt> {
  try {
    if (!Number.isSafeInteger(timestampMs) || timestampMs < 0 || timestampMs > 9_999_999_999_999) {
      throw new Error("Invalid attempt timestamp");
    }
    await directoryStat(directory);
    const journal = path.join(directory, WINDOWS_ATTEMPT_DIRECTORY);
    await mkdir(journal, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    const previous = await scan(journal);
    if (previous.length >= WINDOWS_ATTEMPT_SCAN_LIMIT) throw new Error("Attempt journal full");
    const attemptId = `${String(timestampMs).padStart(13, "0")}-${randomUUID()}-${fingerprint(identity)}`;
    const handle = await open(path.join(journal, attemptId), "wx", 0o600);
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    await syncDirectory(journal, platform);
    await syncDirectory(directory, platform);
    // Only paths observed before creation and strictly older than our marker.
    // Concurrent newer markers are never removed, even if this worker is delayed.
    const older = previous.filter((name) => name < attemptId);
    for (const name of older.slice(0, Math.max(0, older.length - (RETAIN - 1)))) {
      await unlink(path.join(journal, name)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    return { attemptId, attemptedAt: new Date(timestampMs).toISOString() };
  } catch {
    throw new Error("The package advisory attempt could not be durably initialized. No registry check was started; check release storage permissions and capacity.");
  }
}