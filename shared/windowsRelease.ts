/** Release evidence is about an actual Windows run, not a Linux source check. */
export const WINDOWS_RELEASE_CHECKS = [
  "securityAudit",
  "freshLaunch",
  "repeatLaunch",
  "pathsWithSpaces",
  "portConflict",
  "interruptedLaunch",
  "sampleConversion",
  "browserJourney",
  "packageReplacement",
  "offlineCarryOver",
  "historicalUpgrade",
  // Retained backup hashes are not evidence of an actual restore.
  "backupRestore",
  // Real packaged owned-worker exit. Active-drain lifetime is covered by
  // deterministic backend tests, not a Windows long-conversion claim.
  "ownedWorkerExit",
] as const;

/** The daily scheduler has a day's grace, but old evidence never stays green. */
export const WINDOWS_SECURITY_MAX_AGE_MS = 48 * 60 * 60 * 1000;
export interface WindowsDownloadInfo {
  available: boolean;
  version: string | null;
  fileName: string | null;
  sha256: string | null;
  sizeBytes: number | null;
  signed: false;
  verifiedOnWindows: boolean;
  unavailableReason: "not_built" | "unverified" | "invalid" | "security" | null;
  security: WindowsSecurityInfo;
}

export const WINDOWS_SECURITY_MIN_INTERVAL_MS = 15 * 60 * 1000;

export interface WindowsPackageIdentity {
  zipSha256: string;
  packageLockSha256: string;
  inventorySha256: string;
}

export interface WindowsSecurityInfo {
  status: "unavailable" | "not_checked" | "clean" | "affected" | "failed" | "stale";
  policy: typeof WINDOWS_SECURITY_POLICY;
  identity: WindowsPackageIdentity | null;
  /** Only a successful registry response for BOTH inventories earns checkedAt. */
  checkedAt: string | null;
  attemptedAt: string | null;
  expiresAt: string | null;
  nextCheckAllowedAt: string | null;
  full: WindowsSecurityCounts | null;
  production: WindowsSecurityCounts | null;
  /** Bounded, public advisory metadata; never the private inventory or raw errors. */
  findings: WindowsSecurityFinding[];
  message: string;
}

export const WINDOWS_SECURITY_POLICY = "withhold-unless-fresh-and-clean" as const;

export const WINDOWS_SECURITY_REFRESH_PATH = "/api/download/windows/security-audit";

export type WindowsSecuritySeverity = "info" | "low" | "moderate" | "high" | "critical";

export type WindowsSecurityCounts = Record<WindowsSecuritySeverity | "total", number>;

export interface WindowsSecurityFinding {
  packageName: string;
  advisoryId: string;
  severity: WindowsSecuritySeverity;
  url: string | null;
  scope: "full" | "production";
}
