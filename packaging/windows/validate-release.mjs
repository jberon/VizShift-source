#!/usr/bin/env node
// CI-only final consistency gate; imports no application bootstrap or database.
import assert from "node:assert/strict";
import { readFile, writeFile, lstat } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import "tsx/esm";
const { inspectWindowsArtifact } = await import("../../server/releases/windowsArtifact.ts");
const { readWindowsInventory } = await import("../../server/releases/windowsInventory.ts");

const directory = path.resolve(process.argv[2] || "releases/windows");
const read = async (name) => {
  const file = path.join(directory, name);
  const st = await lstat(file);
  assert.ok(st.isFile() && !st.isSymbolicLink() && st.size < 1024 * 1024, "Invalid evidence file");
  return JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
};
let manifest;
try {
  manifest = await read("manifest.json");
  const evidence = await read("verification.json");
  const fresh = await read("browser-fresh.json");
  const resume = await read("browser-resume.json");
  // CI proves this build's immutable Windows evidence. Download eligibility is
  // a separate, time-bounded post-install verdict; no live receipt exists yet.
  const inspected = await inspectWindowsArtifact(directory);
  assert.equal(inspected.info.available, true, `Windows build evidence refused the ZIP: ${inspected.info.unavailableReason}`);
  await readWindowsInventory(inspected);
  assert.equal(evidence.status, "passed");
  assert.equal(evidence.platform, "win32");
  assert.equal(evidence.error, null);
  assert.equal(evidence.baselineWorkerStoppedBeforeUpgrade, true);
  assert.equal(evidence.completedAt, manifest.verification.completedAt);
  assert.ok(isDeepStrictEqual(evidence.checks, manifest.verification.checks), "Evidence checks differ from manifest");
  assert.ok(isDeepStrictEqual(evidence.upgrade, manifest.verification.upgrade), "Historical upgrade proof differs from manifest");
  assert.ok(evidence.checks.includes("backupRestore"), "Missing separate restore check");
  assert.equal(evidence.upgrade.backupRestore.status, "passed");
  assert.equal(evidence.upgrade.backupRestore.objectRecovery, "separate-baseline-storage-snapshot");
  assert.ok(isDeepStrictEqual(evidence.browser.fresh, fresh) && isDeepStrictEqual(evidence.browser.resume, resume), "Separate browser evidence differs");
  for (const [result, release] of [[fresh, evidence.upgrade.baseline], [resume, evidence.upgrade.candidate]]) {
    assert.equal(result.status, "passed");
    assert.equal(result.package.version, release.version);
    assert.equal(result.package.revision, release.revision);
  }
  assert.equal(fresh.phase, "fresh");
  assert.equal(resume.phase, "resume");
  assert.equal(resume.workspaceId, fresh.workspaceId);
  assert.equal(resume.userId, fresh.userId);
  assert.equal(resume.resumedJobId, fresh.uploadedJob.id);
  assert.ok(isDeepStrictEqual(evidence.pendingMigrationsBeforeUpgrade, evidence.upgrade.schema.pendingMigrations), "Actual migration plan differs from applied proof");
  console.log(`Validated Windows build ${manifest.version}; real upgrade from ${fresh.package.version}; schema: ${evidence.upgrade.schema.status}`);
  console.log("Build evidence is valid. Downloads still require a fresh, clean post-install advisory check for this exact package.");
} catch (error) {
  // A cross-file mismatch must not leave a apparently distributable manifest.
  if (manifest?.verification) {
    manifest.verification.status = "not_run";
    manifest.verification.completedAt = null;
    manifest.securityAudit = null;
    await writeFile(path.join(directory, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  }
  console.error(`Windows release consistency check failed: ${error.message}`);
  process.exitCode = 1;
}