import path from "node:path";
import { z } from "zod";
import {
  WINDOWS_SECURITY_MAX_AGE_MS, WINDOWS_SECURITY_MIN_INTERVAL_MS, WINDOWS_SECURITY_POLICY,
  type WindowsPackageIdentity, type WindowsSecurityInfo,
} from "@shared/windowsRelease";
import { inspectWindowsArtifact, windowsReleaseDirectory, type WindowsArtifact } from "./windowsArtifact";
import { readWindowsInventory, packageNameSchema, type BoundWindowsInventory } from "./windowsInventory";
import { auditWindowsInventory } from "./windowsAdvisories";
import { readReleaseFile, writeReleaseResult } from "./windowsReleaseFiles";
import { createWindowsAttempt, readLatestWindowsAttempt, windowsAttemptIdPattern, type WindowsAttempt } from "./windowsAttemptJournal";

export const WINDOWS_SECURITY_RESULT_FILE = "dependency-advisory-check.json";
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const identitySchema = z.object({ zipSha256: hash, packageLockSha256: hash, inventorySha256: hash }).strict();
const count = z.number().int().min(0).max(10_000);
const countsSchema = z.object({
  info: count, low: count, moderate: count, high: count, critical: count, total: count,
}).strict().refine((c) => c.total === c.info + c.low + c.moderate + c.high + c.critical);
const receiptSchema = z.object({
  schemaVersion: z.literal(2),
  attemptId: z.string().regex(windowsAttemptIdPattern),
  identity: identitySchema,
  status: z.enum(["clean", "affected", "failed"]),
  attemptedAt: z.string().datetime(),
  checkedAt: z.string().datetime().nullable(),
  full: countsSchema.nullable(),
  production: countsSchema.nullable(),
  findings: z.array(z.object({
    packageName: packageNameSchema, advisoryId: z.string().regex(/^\d+$/).max(20),
    severity: z.enum(["info", "low", "moderate", "high", "critical"]),
    url: z.string().max(1000).regex(/^https:\/\/(?:github\.com\/advisories\/GHSA-[a-z0-9-]+|(?:www\.)?npmjs\.com\/advisories\/\d+)$/).nullable(),
    scope: z.enum(["full", "production"]),
  }).strict()).max(40),
  failure: z.enum(["incomplete", "registry", "storage"]).nullable(),
}).strict().superRefine((r, ctx) => {
  const total = (r.full?.total ?? 0) + (r.production?.total ?? 0);
  const invalid = r.status === "failed"
    ? r.checkedAt !== null || r.failure === null || r.full !== null || r.production !== null || r.findings.length !== 0
    : r.checkedAt === null || !r.full || !r.production || r.failure !== null
      || Date.parse(r.checkedAt) < Date.parse(r.attemptedAt)
      || (r.status === "clean" ? total !== 0 || r.findings.length !== 0 : total === 0 || r.findings.length === 0);
  if (invalid) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Inconsistent advisory receipt" });
});
type Receipt = z.infer<typeof receiptSchema>;

const sameIdentity = (a: WindowsPackageIdentity, b: WindowsPackageIdentity) =>
  a.zipSha256 === b.zipSha256 && a.packageLockSha256 === b.packageLockSha256 && a.inventorySha256 === b.inventorySha256;

function emptyInfo(status: WindowsSecurityInfo["status"], message: string, identity: WindowsPackageIdentity | null = null): WindowsSecurityInfo {
  return {
    status, message, identity, policy: WINDOWS_SECURITY_POLICY,
    checkedAt: null, attemptedAt: null, expiresAt: null, nextCheckAllowedAt: null,
    full: null, production: null, findings: [],
  };
}

function infoFromReceipt(r: Receipt, now: number): WindowsSecurityInfo {
  const checkedAt = r.checkedAt === null ? null : Date.parse(r.checkedAt);
  const stale = checkedAt !== null && now - checkedAt >= WINDOWS_SECURITY_MAX_AGE_MS;
  const status = r.status === "failed" ? "failed" : stale ? "stale" : r.status;
  const message = status === "failed"
    ? r.failure === "incomplete"
      ? "The last package advisory check did not complete. Downloads are withheld until a fresh check succeeds."
      : r.failure === "storage"
        ? "The package advisory result could not be saved. Downloads are withheld."
        : "The npm advisory registry could not be checked reliably. Downloads are withheld; an older clean result is not reused."
    : status === "stale"
      ? "The package advisory result is at least 48 hours old. Downloads are withheld until a fresh check succeeds."
      : status === "affected"
        ? `npm reports ${r.full!.total} full-inventory and ${r.production!.total} installed-runtime advisories. Downloads are withheld; a reviewed replacement build is required.`
        : "No npm advisories reported for this exact package's full locked and installed Windows runtime inventories.";
  return {
    status, message, policy: WINDOWS_SECURITY_POLICY, identity: r.identity,
    checkedAt: r.checkedAt, attemptedAt: r.attemptedAt,
    expiresAt: checkedAt === null ? null : new Date(checkedAt + WINDOWS_SECURITY_MAX_AGE_MS).toISOString(),
    nextCheckAllowedAt: new Date(Date.parse(r.attemptedAt) + WINDOWS_SECURITY_MIN_INTERVAL_MS).toISOString(),
    full: r.full, production: r.production, findings: r.findings,
  };
}

interface SecurityDeps {
  now?: () => number;
  fetcher?: typeof fetch;
  /** Shorter deterministic timeout in tests; production always uses 30 seconds. */
  timeoutMs?: number;
}

/** Separate from readiness's server-tree cache. Only this artifact's receipts count. */
export function createWindowsSecurityService(deps: SecurityDeps = {}) {
  const now = deps.now ?? Date.now;
  const inFlight = new Map<string, Promise<WindowsSecurityInfo>>();

  async function inspect(artifact: WindowsArtifact): Promise<{ info: WindowsSecurityInfo; bound: BoundWindowsInventory | null }> {
    if (!artifact.info.available) {
      return { bound: null, info: emptyInfo("unavailable", "No Windows-verified package is installed for an advisory check.") };
    }
    let bound: BoundWindowsInventory;
    try {
      bound = await readWindowsInventory(artifact);
    } catch {
      return {
        bound: null,
        info: emptyInfo("failed", "The Windows-verified dependency inventory is missing or does not match this ZIP. Install its matching private build evidence; downloads are withheld."),
      };
    }
    let attempt: WindowsAttempt | null = null;
    try {
      attempt = await readLatestWindowsAttempt(artifact.directory!, bound.identity);
      if (!attempt) return { bound, info: emptyInfo("not_checked", "This ZIP has no matching advisory attempt journal. Downloads are withheld until it is checked.", bound.identity) };
      if (Date.parse(attempt.attemptedAt) > now()) throw new Error("Future attempt timestamp");
      const bytes = await readReleaseFile(path.join(artifact.directory!, WINDOWS_SECURITY_RESULT_FILE), 64 * 1024);
      const receipt = receiptSchema.parse(JSON.parse(bytes.toString("utf8")));
      if (!sameIdentity(receipt.identity, bound.identity)) {
        throw new Error("Receipt identity does not match the current attempt");
      }
      if (receipt.attemptId !== attempt.attemptId || receipt.attemptedAt !== attempt.attemptedAt) {
        throw new Error("Superseded advisory receipt");
      }
      if (Date.parse(receipt.attemptedAt) > now() || (receipt.checkedAt && Date.parse(receipt.checkedAt) > now())) {
        throw new Error("Future audit timestamp");
      }
      const latest = await readLatestWindowsAttempt(artifact.directory!, bound.identity);
      if (latest?.attemptId !== attempt.attemptId) {
        attempt = latest;
        throw new Error("Attempt changed");
      }
      return { bound, info: infoFromReceipt(receipt, now()) };
    } catch (error) {
      return {
        bound,
        info: attempt ? infoFromReceipt({
          schemaVersion: 2, identity: bound.identity, ...attempt, status: "failed", checkedAt: null,
          full: null, production: null, findings: [], failure: "incomplete",
        }, now()) : (error as NodeJS.ErrnoException).code === "ENOENT"
          ? emptyInfo("not_checked", "This ZIP has not had a current advisory check. Downloads are withheld until it is checked.", bound.identity)
          : emptyInfo("failed", "The saved package advisory result is invalid. Downloads are withheld until a fresh check succeeds.", bound.identity),
      };
    }
  }

  async function persist(artifact: WindowsArtifact, receipt: Receipt): Promise<boolean> {
    try {
      const latest = await readLatestWindowsAttempt(artifact.directory!, receipt.identity);
      if (latest?.attemptId !== receipt.attemptId) return false;
      await writeReleaseResult(path.join(artifact.directory!, WINDOWS_SECURITY_RESULT_FILE), receipt);
      return true;
    } catch {
      return false;
    }
  }

  async function run(directory: string): Promise<WindowsSecurityInfo> {
    const artifact = await inspectWindowsArtifact(directory);
    const { info, bound } = await inspect(artifact);
    if (!bound) return info;
    if (info.nextCheckAllowedAt && Date.parse(info.nextCheckAllowedAt) > now()) return info;
    // Tests may exercise the real readiness graph; never make network requests
    // or modify installed release evidence without an explicitly injected fetch.
    if (process.env.VITEST && !deps.fetcher) {
      return emptyInfo("not_checked", "Package registry checks are not executed under the test runner.", bound.identity);
    }
    const attempt = await createWindowsAttempt(directory, bound.identity, now());
    const receipt: Receipt = {
      schemaVersion: 2, identity: bound.identity, ...attempt,
      checkedAt: null, status: "failed", failure: "incomplete",
      full: null, production: null, findings: [],
    };
    // Persist the attempt BEFORE contacting npm: a process crash, outage, or
    // interrupted check cannot silently leave yesterday's pass as the latest.
    const storageFailure = () => infoFromReceipt({
      ...receipt, status: "failed", checkedAt: null, full: null, production: null, findings: [], failure: "storage",
    }, now());
    if (!await persist(artifact, receipt)) return storageFailure();
    try {
      const result = await auditWindowsInventory(bound.inventory, deps.fetcher, deps.timeoutMs);
      receipt.full = result.full.counts;
      receipt.production = result.production.counts;
      receipt.findings = [...result.full.findings, ...result.production.findings];
      receipt.status = receipt.full.total + receipt.production.total === 0 ? "clean" : "affected";
      receipt.checkedAt = new Date(now()).toISOString();
      receipt.failure = null;
    } catch {
      // Never persist raw registry errors (which may include URLs or headers).
      receipt.failure = "registry";
    }
    // Replacement during the network request invalidates the old result. A
    // response for A must never grant B permission to download, even with the
    // same filename, version, lock hash, or source revision.
    const current = await inspectWindowsArtifact(directory);
    const currentInspection = await inspect(current);
    if (!currentInspection.bound || !sameIdentity(currentInspection.bound.identity, receipt.identity)) {
      return currentInspection.info;
    }
    if (!await persist(current, receipt)) return storageFailure();
    // Re-read the authoritative journal even after a successful write: an older
    // writer can race a newer attempt between its preflight and atomic rename.
    return (await inspect(current)).info;
  }

  return {
    get: async (artifact: WindowsArtifact): Promise<WindowsSecurityInfo> => (await inspect(artifact)).info,
    refresh(directory = windowsReleaseDirectory()): Promise<WindowsSecurityInfo> {
      const key = path.resolve(directory);
      const existing = inFlight.get(key);
      if (existing) return existing;
      const promise = run(key).finally(() => inFlight.delete(key));
      inFlight.set(key, promise);
      return promise;
    },
  };
}

const service = createWindowsSecurityService();
export const getWindowsSecurity = service.get;
export const refreshWindowsSecurity = service.refresh;