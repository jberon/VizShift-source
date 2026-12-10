import { createHash } from "node:crypto";
import { constants, type ReadStream } from "node:fs";
import { open } from "node:fs/promises";
import type { WindowsRelease } from "./windows";

/** Pin the verified inode through streaming; a path replacement is not evidence. */
export async function openVerifiedWindowsArchive(release: WindowsRelease): Promise<ReadStream> {
  if (!release.info.available || !release.filePath || !release.info.sizeBytes) {
    throw new Error("Windows download withheld");
  }
  const handle = await open(release.filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size !== release.info.sizeBytes) throw new Error("Archive replaced");
    const hash = createHash("sha256");
    const buffer = Buffer.alloc(128 * 1024);
    for (let offset = 0; offset < before.size;) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, before.size - offset), offset);
      if (bytesRead === 0) throw new Error("Archive truncated");
      hash.update(buffer.subarray(0, bytesRead));
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (hash.digest("hex") !== release.info.sha256 || before.size !== after.size
      || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
      throw new Error("Archive changed");
    }
    return handle.createReadStream({ start: 0, end: before.size - 1, autoClose: true });
  } catch (error) {
    await handle.close();
    throw error;
  }
}