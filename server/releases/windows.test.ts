import { afterEach, describe, expect, it } from "vitest";
import { readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { WINDOWS_RELEASE_CHECKS } from "@shared/windowsRelease";
import pin from "../../packaging/windows/upgrade-baseline.json";
import { inspectWindowsRelease } from "./windows";
import { makeWindowsFixture } from "./windowsFixture";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function fixture(overrides: Record<string, unknown> = {}) {
  const result = await makeWindowsFixture({ manifest: overrides });
  const { directory, manifest } = result;
  directories.push(directory);
  return { directory, manifest, pin };
}

async function verdict(directory: string, manifest: Record<string, any>) {
  await writeFile(path.join(directory, "manifest.json"), JSON.stringify(manifest));
  return (await inspectWindowsRelease(directory)).info.unavailableReason;
}

describe("Windows package availability", () => {
  it("withholds an otherwise complete package without the matching security-audit smoke check", async () => {
    const { directory, manifest } = await fixture();
    expect((await inspectWindowsRelease(directory)).info.available).toBe(true);
    manifest.verification.checks = WINDOWS_RELEASE_CHECKS.filter((check) => check !== "securityAudit");
    expect(WINDOWS_RELEASE_CHECKS).toContain("securityAudit");
    expect(await verdict(directory, manifest)).toBe("unverified");
  });
  it("requires new restoration evidence, not merely retained backup hashes", async () => {
    const { directory, manifest } = await fixture();
    expect((await inspectWindowsRelease(directory)).info.available).toBe(true);
    const missingCheck = structuredClone(manifest);
    missingCheck.verification.checks = missingCheck.verification.checks.filter((check) => check !== "backupRestore");
    expect(await verdict(directory, missingCheck)).toBe("unverified");
    const retentionOnly = structuredClone(manifest);
    delete (retentionOnly.verification.upgrade as Record<string, unknown>).backupRestore;
    expect(await verdict(directory, retentionOnly)).toBe("unverified");
  });
  it("rejects failed, mislabeled, or incomplete restoration even when original backup is intact", async () => {
    const { directory, manifest } = await fixture();
    for (const change of [
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.status = "failed"; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.encrypted.status = "failed"; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.encrypted.sourceKind = "baseline-created-backup"; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.encrypted.encryptionAuthenticated = false; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.encrypted.wrongKeyRejected = false; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.plain.objectRoundTrip = false; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.plain.conversionReportsApi = false; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.plain.sessionSecret = false; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.encrypted.upgradeWorkspaceUnchanged = false; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.plain.reportCount = 1; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.encrypted.storageFileCount = 2; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.plain.sourceBackupSha256 = "not-a-hash"; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.encrypted.sourceBackupSha256 = "f".repeat(64); },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.plain.schema.status = "passed"; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.encrypted.schema.afterSchemaSha256 = "f".repeat(64); },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.plain.completedAt = "2026-09-25T03:00:00Z"; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.plain.completedAt = "2026-09-25T05:00:00Z"; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.plain.completedAt = "2026-09-25T03:55:00Z"; },
      (m: typeof manifest) => { m.verification.upgrade.backupRestore.encrypted.completedAt = "2099-01-01T00:00:00Z"; },
    ]) {
      const altered = structuredClone(manifest);
      change(altered);
      expect(await verdict(directory, altered)).toBe("unverified");
    }
  });
  it("has no source fallback when no artifact has been installed", async () => {
    const { directory } = await fixture();
    const result = await inspectWindowsRelease(path.join(directory, "missing"));
    expect(result.filePath).toBeNull();
    expect(result.info).toMatchObject({ available: false, unavailableReason: "not_built" });
  });

  it("requires a real Windows verdict with all required checks", async () => {
    for (const verification of [
      { status: "not_run", platform: "win32", completedAt: null, checks: [] },
      { status: "passed", platform: "win32", completedAt: "2026-09-25T04:00:00Z", checks: ["freshLaunch"] },
      { status: "passed", platform: "win32", completedAt: null, checks: WINDOWS_RELEASE_CHECKS },
    ]) {
      const { directory } = await fixture({ verification });
      expect((await inspectWindowsRelease(directory)).info).toMatchObject({
        available: false, verifiedOnWindows: false, unavailableReason: "unverified",
      });
    }
  });

  it("returns only public metadata after checking artifact bytes", async () => {
    const { directory, manifest } = await fixture();
    const result = await inspectWindowsRelease(directory);
    expect(result.info).toMatchObject({
      available: true, verifiedOnWindows: true, sha256: manifest.sha256, signed: false,
    });
    expect(JSON.stringify(result.info)).not.toContain(directory);
    expect(JSON.stringify(result.info)).not.toContain("retained-historical-package");
    expect(JSON.stringify(result.info)).not.toContain("workflowCommit");
  });

  it("accepts schema 1 for parsing but never treats old evidence as historical proof", async () => {
    const { directory } = await fixture({ schemaVersion: 1 });
    expect((await inspectWindowsRelease(directory)).info.unavailableReason).toBe("unverified");
  });

  it("rejects a Windows completion timestamp before the pinned baseline verification", async () => {
    const { directory, manifest } = await fixture();
    manifest.verification.completedAt = "2026-09-25T03:00:00.000Z";
    expect(await verdict(directory, manifest)).toBe("unverified");
  });

  it("permits absent or null upgrade on not_run, never on passed", async () => {
    const { directory, manifest } = await fixture();
    for (const upgrade of [undefined, null]) {
      const altered = structuredClone(manifest);
      altered.verification.upgrade = upgrade as typeof altered.verification.upgrade;
      altered.verification.status = "not_run";
      expect(await verdict(directory, altered)).toBe("unverified");
      altered.verification.status = "passed";
      expect(await verdict(directory, altered)).toBe("unverified");
    }
    const missingProvenance = structuredClone(manifest);
    delete (missingProvenance as Record<string, unknown>).provenance;
    expect(await verdict(directory, missingProvenance)).toBe("unverified");
  });

  it("rejects same-build substitute metadata and candidate mismatch", async () => {
    const { directory, manifest, pin } = await fixture();
    const sameBuild = structuredClone(manifest);
    sameBuild.verification.upgrade.baseline.version = sameBuild.version;
    sameBuild.verification.upgrade.baseline.revision = sameBuild.revision;
    sameBuild.verification.upgrade.baseline.sha256 = sameBuild.sha256;
    expect(await verdict(directory, sameBuild)).toBe("unverified");
    const metadataOnly = structuredClone(manifest);
    metadataOnly.verification.upgrade.executableChanges = [];
    expect(await verdict(directory, metadataOnly)).toBe("unverified");
    const wrongCandidate = structuredClone(manifest);
    wrongCandidate.verification.upgrade.candidate.revision = pin.baseline.revision;
    expect(await verdict(directory, wrongCandidate)).toBe("unverified");
    const wrongProvenance = structuredClone(manifest);
    wrongProvenance.verification.upgrade.candidate.provenance.runAttempt = 2;
    expect(await verdict(directory, wrongProvenance)).toBe("unverified");
    const missingSnapshotHash = structuredClone(manifest);
    missingSnapshotHash.provenance.sourceArchiveSha256 = null as unknown as string;
    missingSnapshotHash.verification.upgrade.candidate.provenance.sourceArchiveSha256 = null as unknown as string;
    expect(await verdict(directory, missingSnapshotHash)).toBe("unverified");
    const gitWithHash = structuredClone(manifest);
    gitWithHash.provenance.sourceKind = "git-checkout";
    gitWithHash.verification.upgrade.candidate.provenance.sourceKind = "git-checkout";
    expect(await verdict(directory, gitWithHash)).toBe("unverified");
    const notNewer = structuredClone(manifest);
    notNewer.version = pin.baseline.version;
    notNewer.verification.upgrade.candidate.version = pin.baseline.version;
    expect(await verdict(directory, notNewer)).toBe("unverified");
  });

  it("uses the shared SemVer helper for prerelease precedence and invalid versions", async () => {
    const { directory, manifest } = await fixture();
    const prerelease = structuredClone(manifest);
    prerelease.version = "1.0.1-0alpha-hyphen";
    prerelease.verification.upgrade.candidate.version = prerelease.version;
    expect(await verdict(directory, prerelease)).toBeNull();
    const invalid = structuredClone(manifest);
    invalid.version = "1.0.1-01";
    invalid.verification.upgrade.candidate.version = invalid.version;
    expect(await verdict(directory, invalid)).toBe("invalid");
  });

  it("accepts git-checkout provenance only with a null source archive hash", async () => {
    const { directory, manifest } = await fixture();
    const git = structuredClone(manifest);
    git.provenance.sourceKind = "git-checkout";
    git.provenance.sourceArchiveSha256 = null as unknown as string;
    git.verification.upgrade.candidate.provenance = structuredClone(git.provenance);
    expect(await verdict(directory, git)).toBeNull();
  });

  it("rejects a wrong baseline identity, private provenance, or retention commit", async () => {
    const { directory, manifest } = await fixture();
    for (const change of [
      (m: typeof manifest) => { m.verification.upgrade.baseline.sha256 = "f".repeat(64); },
      (m: typeof manifest) => { m.verification.upgrade.baseline.provenance.artifactId = "wrong"; },
      (m: typeof manifest) => { m.verification.upgrade.baseline.retention.commit = "f".repeat(40); },
    ]) {
      const altered = structuredClone(manifest);
      change(altered);
      expect(await verdict(directory, altered)).toBe("unverified");
    }
  });

  it("requires real preservation flags and an explicit schema verdict", async () => {
    const { directory, manifest } = await fixture();
    const missingFlag = structuredClone(manifest);
    delete (missingFlag.verification.upgrade.preservation as Record<string, unknown>).browserResume;
    expect(await verdict(directory, missingFlag)).toBe("unverified");
    const missingSchema = structuredClone(manifest);
    delete (missingSchema.verification.upgrade as Record<string, unknown>).schema;
    expect(await verdict(directory, missingSchema)).toBe("unverified");
    const bogusReportCount = structuredClone(manifest);
    bogusReportCount.verification.upgrade.preservation.reportCount = 1;
    expect(await verdict(directory, bogusReportCount)).toBe("unverified");
  });

  it("accepts an explicit no-pending verdict but rejects false migration claims", async () => {
    const { directory, manifest } = await fixture();
    expect((await inspectWindowsRelease(directory)).info.available).toBe(true);
    for (const change of [
      (m: typeof manifest) => { m.verification.upgrade.schema.status = "passed"; },
      (m: typeof manifest) => { m.verification.upgrade.schema.historicalSchemaMigrationTested = true; },
      (m: typeof manifest) => { m.verification.upgrade.schema.afterSchemaSha256 = "f".repeat(64); },
    ]) {
      const altered = structuredClone(manifest);
      change(altered);
      expect(await verdict(directory, altered)).toBe("unverified");
    }
  });

  it("accepts a real pending-migration verdict with identical sorted forward migrations", async () => {
    const { directory, manifest } = await fixture();
    const pending = structuredClone(manifest);
    const migrations = [{ filename: "0001_start.sql", sha256: "1".repeat(64) },
      { filename: "0002_next.sql", sha256: "2".repeat(64) }];
    pending.verification.upgrade.schema = {
      ...pending.verification.upgrade.schema,
      status: "passed", historicalSchemaMigrationTested: true,
      pendingMigrations: migrations, appliedMigrations: structuredClone(migrations),
      afterLedgerSha256: "f".repeat(64),
    };
    pending.verification.upgrade.backupRestore.plain.schema = structuredClone(pending.verification.upgrade.schema);
    pending.verification.upgrade.backupRestore.encrypted.schema = structuredClone(pending.verification.upgrade.schema);
    expect(await verdict(directory, pending)).toBeNull();
    const mismatch = structuredClone(pending);
    mismatch.verification.upgrade.schema.appliedMigrations[1].sha256 = "3".repeat(64);
    expect(await verdict(directory, mismatch)).toBe("unverified");
    const reversed = structuredClone(pending);
    reversed.verification.upgrade.schema.pendingMigrations.reverse();
    reversed.verification.upgrade.schema.appliedMigrations.reverse();
    expect(await verdict(directory, reversed)).toBe("unverified");
    const down = structuredClone(pending);
    down.verification.upgrade.schema.pendingMigrations[0].filename = "0001.down.sql";
    down.verification.upgrade.schema.appliedMigrations[0].filename = "0001.down.sql";
    expect(await verdict(directory, down)).toBe("unverified");
  });

  it("withholds a Windows-passed ZIP without its bound inventory or current check", async () => {
    for (const missing of ["dependency-inventory.json", "dependency-advisory-check.json"]) {
      const { directory } = await fixture();
      await rm(path.join(directory, missing));
      const release = await inspectWindowsRelease(directory);
      expect(release.filePath).toBeNull();
      expect(release.info).toMatchObject({ available: false, verifiedOnWindows: true, unavailableReason: "security" });
      expect(JSON.stringify(release.info)).not.toContain(directory);
    }
  });

  it("withholds affected, failed registry, and expired receipts despite passed Windows checks", async () => {
    for (const status of ["affected", "failed", "stale"] as const) {
      const old = new Date(Date.now() - 49 * 60 * 60 * 1000).toISOString();
      const { directory } = status === "stale"
        ? await makeWindowsFixture({ attemptedAt: old })
        : await fixture();
      if (status === "stale") directories.push(directory);
      const file = path.join(directory, "dependency-advisory-check.json");
      const original = JSON.parse(await readFile(file, "utf8"));
      if (status === "affected") {
        original.status = "affected";
        original.full.high = 1;
        original.full.total = 1;
        original.findings = [{ packageName: "test-package", advisoryId: "12345", severity: "high", url: null, scope: "full" }];
      } else if (status === "failed") {
        Object.assign(original, { status: "failed", checkedAt: null, full: null, production: null, failure: "registry" });
      }
      await writeFile(file, JSON.stringify(original));
      const release = await inspectWindowsRelease(directory);
      expect(release.filePath).toBeNull();
      expect(release.info).toMatchObject({
        available: false, verifiedOnWindows: true, unavailableReason: "security",
        security: { status },
      });
      expect(JSON.stringify(release.info)).not.toContain(directory);
    }
  });

  it("rejects a copied clean receipt for another ZIP, lockfile, or inventory", async () => {
    const source = await makeWindowsFixture();
    directories.push(source.directory);
    for (const variant of [
      { bytes: Buffer.from("PK\u0003\u0004different ZIP") },
      { inventory: { ...source.inventory, packageLockSha256: "b".repeat(64) } },
      { inventory: { ...source.inventory, full: { ...source.inventory!.full as object, "another-package": ["2.0.0"] } } },
    ]) {
      const replacement = await makeWindowsFixture({ ...variant, receipt: source.receipt! });
      directories.push(replacement.directory);
      const release = await inspectWindowsRelease(replacement.directory);
      expect(release.info).toMatchObject({
        available: false, verifiedOnWindows: true, unavailableReason: "security",
        security: { status: "failed" },
      });
      expect(release.filePath).toBeNull();
      expect(JSON.stringify(release.info)).not.toContain(replacement.directory);
    }
  });

  it("withholds a previously valid nine-check package lacking owned-worker exit proof", async () => {
    const oldChecks = [
      "freshLaunch", "repeatLaunch", "pathsWithSpaces", "portConflict",
      "interruptedLaunch", "sampleConversion", "browserJourney",
      "packageReplacement", "offlineCarryOver",
    ];
    expect(WINDOWS_RELEASE_CHECKS).toContain("ownedWorkerExit");
    const { directory } = await fixture({
      verification: {
        status: "passed", platform: "win32", completedAt: "2026-09-25T04:00:00.000Z",
        checks: oldChecks,
      },
    });
    const result = await inspectWindowsRelease(directory);
    expect(result.filePath).toBeNull();
    expect(result.info).toMatchObject({
      available: false, verifiedOnWindows: false, unavailableReason: "unverified",
    });
  });

  it("rejects altered bytes even when their length is unchanged", async () => {
    const { directory, manifest } = await fixture();
    await writeFile(path.join(directory, manifest.fileName), Buffer.alloc(manifest.sizeBytes, 65));
    expect((await inspectWindowsRelease(directory)).info.unavailableReason).toBe("invalid");
  });

  it("rejects path traversal and the wrong target platform", async () => {
    for (const overrides of [{ fileName: "../app.zip" }, { platform: "linux" }, { arch: "arm64" }]) {
      const { directory } = await fixture(overrides);
      expect((await inspectWindowsRelease(directory)).info.unavailableReason).toBe("invalid");
    }
  });

  it("rejects a symlink in place of the release archive", async () => {
    const { directory, manifest } = await fixture();
    const file = path.join(directory, manifest.fileName);
    await rm(file);
    await symlink(path.join(directory, "manifest.json"), file);
    expect((await inspectWindowsRelease(directory)).info.unavailableReason).toBe("invalid");
  });

  it("fails closed on malformed or oversized metadata", async () => {
    const { directory } = await fixture();
    await writeFile(path.join(directory, "manifest.json"), "{not-json");
    expect((await inspectWindowsRelease(directory)).info.unavailableReason).toBe("invalid");
    await writeFile(path.join(directory, "manifest.json"), " ".repeat(65537));
    expect((await inspectWindowsRelease(directory)).info.unavailableReason).toBe("invalid");
  });
});