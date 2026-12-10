import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import type { WindowsDownloadInfo } from "@shared/windowsRelease";
import { readReleaseFile } from "./windowsReleaseFiles";
import { releaseSchema, hasWindowsEvidence, type WindowsReleaseManifest } from "./windowsEvidence";

export interface WindowsArtifact {
  info: Omit<WindowsDownloadInfo, "security">;
  /** Internal only. Never serialize this object to a client. */
  filePath: string | null;
  directory: string | null;
  manifest: WindowsReleaseManifest | null;
}

export const windowsReleaseDirectory = () => path.resolve(process.cwd(), "releases/windows");

function unavailable(reason: WindowsDownloadInfo["unavailableReason"]): WindowsArtifact {
  return {
    info: {
      available: false, version: null, fileName: null, sha256: null,
      sizeBytes: null, signed: false, verifiedOnWindows: false,
      unavailableReason: reason,
    },
    filePath: null, directory: null, manifest: null,
  };
}

async function digest(file: string, size: number): Promise<string> {
  const hash = createHash("sha256");
  // Bound the read even if an operator replaces/grows the archive mid-check.
  for await (const chunk of createReadStream(file, { start: 0, end: size - 1 })) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * Structural/Windows evidence only. Download callers must also check the
 * current advisory verdict via inspectWindowsRelease, never this helper.
 */
export async function inspectWindowsArtifact(
  directory = windowsReleaseDirectory(),
): Promise<WindowsArtifact> {
  try {
    const rootStat = await lstat(directory);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return unavailable("invalid");
    const parsed = releaseSchema.safeParse(JSON.parse(
      (await readReleaseFile(path.join(directory, "manifest.json"), 64 * 1024)).toString("utf8"),
    ));
    if (!parsed.success) return unavailable("invalid");
    const manifest = parsed.data;
    if (!hasWindowsEvidence(manifest)) return unavailable("unverified");

    const root = await realpath(directory);
    const filePath = path.join(root, manifest.fileName);
    const before = await lstat(filePath);
    if (!before.isFile() || before.isSymbolicLink() || before.size !== manifest.sizeBytes) {
      return unavailable("invalid");
    }
    if (path.dirname(await realpath(filePath)) !== root) return unavailable("invalid");
    if ((await digest(filePath, before.size)) !== manifest.sha256.toLowerCase()) return unavailable("invalid");
    const after = await lstat(filePath);
    if (after.ino !== before.ino || after.size !== before.size
      || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) {
      return unavailable("invalid");
    }
    return {
      filePath, directory: root, manifest,
      info: {
        available: true, version: manifest.version, fileName: manifest.fileName,
        sha256: manifest.sha256.toLowerCase(), sizeBytes: manifest.sizeBytes,
        signed: false, verifiedOnWindows: true, unavailableReason: null,
      },
    };
  } catch (error) {
    return unavailable((error as NodeJS.ErrnoException).code === "ENOENT" ? "not_built" : "invalid");
  }
}