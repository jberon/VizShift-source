import type { WindowsDownloadInfo } from "@shared/windowsRelease";
import { inspectWindowsArtifact } from "./windowsArtifact";
import { getWindowsSecurity } from "./windowsSecurity";

export interface WindowsRelease {
  info: WindowsDownloadInfo;
  /** Internal only: never return a server path in download metadata. */
  filePath: string | null;
}

/**
 * Only an operator-installed, Windows-verified ZIP with fresh, clean advisory
 * evidence for that exact ZIP + lockfile + inventory can be downloaded.
 * No workspace audit fallback, remote redirect, auto-build, or auto-publish.
 */
export async function inspectWindowsRelease(directory?: string): Promise<WindowsRelease> {
  const artifact = await inspectWindowsArtifact(directory);
  const security = await getWindowsSecurity(artifact);
  const available = artifact.info.available && security.status === "clean";
  return {
    info: {
      ...artifact.info, security, available,
      unavailableReason: artifact.info.unavailableReason ?? (available ? null : "security"),
    },
    filePath: available ? artifact.filePath : null,
  };
}