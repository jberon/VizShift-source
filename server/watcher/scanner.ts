/**
 * Filesystem scanner — pure async fs reads, no DB, no HTTP. Easy to test.
 */
import { readdir, stat } from "fs/promises";
import { join } from "path";

export type CandidateFile = {
  folderPath: string;
  filePath: string;
  fileName: string;
  sizeBytes: number;
  mtimeMs: number;
};

/**
 * Recursively scan `folderPath` for files matching one of `extensions`
 * (lowercased, without leading dot). Files modified within `minAgeMs`
 * are skipped — they may still be writing.
 *
 * Symlinks are followed by `stat` (vs `lstat`); on a Windows SMB share
 * symlink loops are rare. If they appear in the wild we'll add a
 * `seenInodes` guard.
 */
export async function scanFolder(
  folderPath: string,
  extensions: string[],
  minAgeMs: number,
  now: number = Date.now(),
): Promise<CandidateFile[]> {
  const out: CandidateFile[] = [];
  await walk(folderPath, folderPath, extensions, minAgeMs, now, out);
  return out;
}

async function walk(
  rootFolder: string,
  dir: string,
  extensions: string[],
  minAgeMs: number,
  now: number,
  out: CandidateFile[],
): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return; // unreachable folder, missing share — skip silently, the loop logs at higher level
  }
  for (const name of entries) {
    const full = join(dir, name);
    let st;
    try {
      st = await stat(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      await walk(rootFolder, full, extensions, minAgeMs, now, out);
      continue;
    }
    if (!st.isFile()) continue;
    const dotIdx = name.lastIndexOf(".");
    const ext = dotIdx >= 0 ? name.slice(dotIdx + 1).toLowerCase() : "";
    if (!extensions.includes(ext)) continue;
    if (now - st.mtimeMs < minAgeMs) continue;
    out.push({
      folderPath: rootFolder,
      filePath: full,
      fileName: name,
      sizeBytes: st.size,
      mtimeMs: st.mtimeMs,
    });
  }
}
