// Focused, dependency-free preflight checks. These do not attest a Windows run.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const json = (name) => JSON.parse(readFileSync(resolve(here, name), "utf8"));
// Snapshot exports intentionally carry no .github tree; a normal checkout
// must check both workflow entry points.
const workflowPaths = (existsSync(resolve(root, "SOURCE-SNAPSHOT-PROVENANCE.json"))
  ? ["github-bootstrap-workflow.yml"]
  : ["github-bootstrap-workflow.yml", "../../.github/workflows/windows-package.yml"])
  .map((name) => resolve(here, name));
test("runtime uses a fixed official Node LTS x64 archive and reviewed digest", () => {
  const pin = json("runtime.json");
  assert.equal(pin.version, "22.23.2");
  assert.equal(pin.archive, `node-v${pin.version}-win-x64.zip`);
  assert.equal(pin.source, `https://nodejs.org/dist/v${pin.version}/`);
  assert.equal(pin.sha256, "1177b4137ba5adaa56354ae40f1080c7450e8ae09cecb47da459d1c52ac99f97");
});
test("explicit asset allowlist excludes live state and includes recovery boot requirements", () => {
  const assets = json("assets.json");
  assert.deepEqual(assets.trees, ["dist"]);
  assert.deepEqual(assets.sqlDirectories, ["migrations/sqlite", "migrations/mssql"]);
  for (const file of assets.files) {
    assert.ok(!file.startsWith("/") && !file.split("/").includes(".."));
    assert.ok(!/(^|\/)(?:\.env|\.agents|\.data|data|uploads|logs)(?:\/|$)/.test(file));
    assert.ok(existsSync(resolve(root, file)), `Missing runtime file: ${file}`);
  }
  const manifest = JSON.parse(readFileSync(resolve(root, "migrations/recovery-requirements.json"), "utf8"));
  for (const entry of manifest.migrations) {
    assert.ok(assets.sqlDirectories.includes(`migrations/${entry.provider}`));
    const sql = readFileSync(resolve(root, "migrations", entry.provider, entry.filename));
    assert.equal(createHash("sha256").update(sql).digest("hex"), entry.sha256);
    if (entry.nonRecoveryProof) assert.ok(assets.files.includes(entry.nonRecoveryProof.verificationTest));
  }
});
test("Windows harness owns all mandatory checks and build does not claim verification", () => {
  const build = readFileSync(resolve(here, "package.ps1"), "utf8");
  const smoke = readFileSync(resolve(here, "smoke.ps1"), "utf8");
  const launcher = readFileSync(resolve(here, "Launcher.cs"), "utf8");
  const sharedContract = readFileSync(resolve(root, "shared/windowsRelease.ts"), "utf8");
  const requiredChecks = [...sharedContract.split("] as const;")[0].matchAll(/^\s+"([A-Za-z]+)",/gm)].map((match) => match[1]);
  assert.deepEqual(requiredChecks, ["securityAudit", "freshLaunch", "repeatLaunch", "pathsWithSpaces", "portConflict", "interruptedLaunch", "sampleConversion", "browserJourney", "packageReplacement", "offlineCarryOver", "historicalUpgrade", "backupRestore", "ownedWorkerExit"]);
  for (const check of requiredChecks) {
    assert.ok(smoke.includes(`$checks.Add("${check}")`), `Missing ${check}`);
  }
  assert.equal(smoke.split('$checks.Add("ownedWorkerExit")').length - 1, 1);
  assert.match(smoke, /if \(\$verifyWorkerOrder -and -not \$checks.Contains\("ownedWorkerExit"\)\)/);
  const quit = smoke.slice(smoke.indexOf("function Quit("), smoke.indexOf("function Api("));
  const pin = quit.indexOf("$null = $ownedWorker.Handle");
  const launcherPin = quit.indexOf("$null = $process.Handle");
  const requestQuit = quit.indexOf("$q = Start-Process");
  const launcherExit = quit.indexOf("Assert ($process.WaitForExit(25000))");
  const workerExit = quit.indexOf("Assert ($ownedWorker.HasExited)");
  const record = quit.indexOf('$checks.Add("ownedWorkerExit")');
  const exitOrdering = quit.indexOf("Assert ($ownedWorker.ExitTime.ToUniversalTime() -le $process.ExitTime.ToUniversalTime())");
  const dispose = quit.indexOf("$ownedWorker.Dispose()");
  assert.ok(pin >= 0 && pin < launcherExit && launcherExit < workerExit && workerExit < record);
  assert.ok(launcherPin >= 0 && launcherPin < requestQuit && pin < requestQuit);
  assert.ok(workerExit < exitOrdering && exitOrdering < dispose && dispose < record);
  assert.match(quit, /Active-drain lifetime is covered by deterministic backend tests; no Windows active long-conversion claim/);
  assert.match(build, /status="not_run"/);
  assert.doesNotMatch(build, /status="passed"/);
  assert.match(build, /"ci", "--omit=dev", "--include=optional", "--include=peer", "--ignore-scripts"/);
  assert.match(build, /"node_modules\/tsx\/dist\/cli.mjs", "script\/build.ts"/);
  assert.match(build, /git status --porcelain=v1 --untracked-files=all/);
  assert.ok(build.indexOf("git status --porcelain") < build.indexOf("New-Item $out"));
  assert.ok(build.indexOf("git status --porcelain") < build.indexOf('"ci", "--include=dev"'));
  assert.ok(build.indexOf("portable-lockfile.mjs") < build.indexOf('"ci", "--include=dev"'));
  assert.match(build, /Run-Audit "full" @\("--include=dev", "--include=optional", "--include=peer"\)/);
  assert.match(build, /Run-Audit "production" @\("--omit=dev", "--include=optional", "--include=peer"\)/);
  assert.match(build, /"create", \$app, \$out, \$revision, "v\$\(\$pin.version\)", "\$fullAuditExit", "\$productionAuditExit"/);
  assert.match(build, /Remove-Item \(Join-Path \$out "dependency-inventory\.json"\) -Force/);
  assert.match(smoke, /security-audit\.mjs" verify "\$second\/app" \$out \$manifest.revision \$actualNode/);
  assert.doesNotMatch(smoke, /security-audit\.mjs" verify "\$first\/app"/);
  assert.doesNotMatch(smoke, /security-audit\.mjs" verify "\$extracted\/app"/);
  assert.match(smoke, /Add-Member -NotePropertyName securityAudit -NotePropertyValue \$null -Force/);
  assert.ok(smoke.indexOf('Add-Member -NotePropertyName securityAudit') < smoke.indexOf("Expand-Archive $zip $second"));
  assert.match(smoke, /status="not_run";platform="win32";completedAt=\$null;checks=@\(\);upgrade=\$null/);
  assert.match(smoke, /schemaVersion -eq 2/);
  assert.match(smoke, /ConvertTo-Json -Depth 20/);
  assert.match(smoke, /\$manifest\.securityAudit = @\{candidateZipSha256=\$manifest\.sha256;packageLockSha256=\$auditAttestation\.packageLockSha256;inventorySha256=\$inventoryHash;completedAt=\$auditAttestation\.completedAt\}/);
  assert.match(smoke, /Assert \(\$inventoryHash -eq \$auditAttestation\.advisoryInventory\.sha256\)/);
  assert.ok(smoke.indexOf('$manifest.securityAudit = @{') > smoke.indexOf('$checks.Add("historicalUpgrade")'));
  assert.ok(smoke.indexOf('$manifest.securityAudit = @{') < smoke.indexOf('Write-Utf8 $manifestPath ($manifest | ConvertTo-Json -Depth 20)', smoke.indexOf('$manifest.verification = @{status="passed"')));
  const auditRuntime = smoke.indexOf('$actualNode = & "$second/runtime/node.exe"');
  const auditVerify = smoke.indexOf('"$PSScriptRoot/security-audit.mjs" verify "$second/app"');
  const auditCheck = smoke.indexOf('$checks.Add("securityAudit")');
  const firstLaunch = smoke.indexOf('Launch $second (Join-Path $base "Conflict data")');
  assert.ok(auditRuntime >= 0 && auditRuntime < auditVerify && auditVerify < auditCheck && auditCheck < firstLaunch);
  for (const workflow of workflowPaths) {
    const content = readFileSync(workflow, "utf8");
    // Running the bundled Node from stage is required; uploading that tree is not.
    const uploadPaths = [...content.matchAll(/^([ \t]+)path:[ \t]*\|[ \t]*\r?\n((?:\1[ \t]+[^\r\n]+(?:\r?\n|$))+)/gm)]
      .map((match) => match[2]).join("\n");
    assert.ok(uploadPaths, "Missing artifact path allowlist");
    for (const file of ["security-audit.json", "dependency-inventory.json", "audit-full.json", "audit-production.json"]) assert.ok(uploadPaths.includes(file));
    assert.doesNotMatch(uploadPaths, /releases\/windows\/stage\/|releases\/windows\/node-extract\/|\.data\//);
  }
  assert.match(smoke, /Browser-Proof \$first "fresh"/);
  assert.match(smoke, /Browser-Proof \$second "resume"/);
  assert.match(smoke, /\$tempRoot = if \(\$env:RUNNER_TEMP\)/);
  assert.match(smoke, /Headers=@\{Origin=\$url;"X-Requested-With"="XMLHttpRequest"\}/);
  assert.ok(smoke.indexOf('Browser-Proof $first "fresh"') < smoke.indexOf('Api "/api/seed" "POST"'));
  assert.match(build, /Refusing to package a dirty or untracked source checkout/);
  assert.match(build, /Resolve-Path -LiteralPath \(Join-Path \$PSScriptRoot "Launcher.cs"\)/);
  assert.match(build, /"\/out:\$launcherOutput" \$launcherSource/);
  assert.match(launcher, /EnvironmentVariables.Clear\(\)/);
  assert.match(launcher, /FileShare.None/);
  assert.doesNotMatch(launcher, /child\.Kill|taskkill|ExecutionPolicy|cmd\.exe|powershell\.exe/);
  assert.match(launcher, /vizshift-desktop-quit/);
  assert.match(launcher, /\{"WORKER_MODE","supervised"\}/);
  assert.match(launcher, /\{"WORKER_COUNT","1"\}/);
  assert.match(smoke, /Get-CimInstance Win32_Process/);
  assert.match(smoke, /\$paused\.process\.Kill\(\)/);
  assert.match(smoke, /Launch \$second \$failedWorkspace "ready"/);
  assert.match(smoke, /Launch \$second \$partialWorkspace "ready"/);
  assert.match(smoke, /fixtureKind="retained-historical-package"/);
  assert.doesNotMatch(smoke, /Get-OlderFixtureVersion|upgrade-fixture|same-build older-version metadata fixture|\$release\.version\s*=/);
  assert.match(smoke, /Expand-Archive \$baselineZip \$first/);
  assert.match(smoke, /Quit \$first \$workspace \$owner \$false/);
  assert.match(smoke, /baselineWorkerStoppedBeforeUpgrade/);
  assert.match(smoke, /--release-file "\$package\/app\/release.json"/);
  assert.match(smoke, /"\/api\/admin\/local-backups" "POST"/);
  assert.match(smoke, /"\/api\/admin\/measure-naming" "PUT"/);
  assert.match(smoke, /synthetic-upgrade-run\.json/);
  assert.match(smoke, /\$env:GITHUB_ACTIONS -ne "true"/);
  assert.match(smoke, /upgrade-state\.cjs" plan/);
  assert.match(smoke, /upgrade-state\.cjs" compare/);
  assert.match(smoke, /upgrade-state\.cjs" capture-backup/);
  assert.match(smoke, /upgrade-state\.cjs" restore-backup/);
  assert.match(smoke, /upgrade-state\.cjs" compare-restored/);
  assert.match(smoke, /backupRestore/);
  assert.equal(smoke.split('$checks.Add("backupRestore")').length - 1, 1);
  assert.ok(smoke.indexOf('upgrade-state.cjs" capture-backup') < smoke.indexOf("Remove-Item $first"));
  assert.ok(smoke.indexOf('upgrade-state.cjs" compare-restored') < smoke.indexOf('$checks.Add("backupRestore")'));
  // No private fixture, restored database, encryption key, or receipt is a workflow artifact.
  for (const workflow of workflowPaths) {
    const text = readFileSync(workflow, "utf8");
    const uploadPaths = [...text.matchAll(/^([ \t]+)path:[ \t]*\|[ \t]*\r?\n((?:\1[ \t]+[^\r\n]+(?:\r?\n|$))+)/gm)]
      .map((match) => match[2]).join("\n");
    assert.doesNotMatch(uploadPaths, /runner_temp|RUNNER_TEMP|restore|backup|session-secret|\.db\b|\.enc\b|receipt|fixture/i);
  }
  assert.match(smoke, /\$evidence\.upgrade\.schema = \$comparison\.schema/);
  assert.match(smoke, /\$mismatch = Launch \$second \$workspace "error"/);
  assert.match(smoke, /candidateReleaseHash/);
});
test("historical baseline is fixed, private, non-expiring and never resolved through a mutable ref", () => {
  const pin = json("upgrade-baseline.json");
  assert.equal(pin.baseline.version, "1.0.0");
  assert.equal(pin.baseline.revision, "5dbd412876809bccedec4fa0482b09338bb93427");
  assert.equal(pin.baseline.sha256, "51ce8b0858122c7d276d40609def108f655621e8f10ac111079d24a31875dfaf");
  assert.equal(pin.provenance.runId, "36089379511");
  assert.equal(pin.archive.kind, "private-git-commit");
  assert.match(pin.archive.commit, /^[a-f0-9]{40}$/);
  assert.match(pin.archive.tree, /^[a-f0-9]{40}$/);
  assert.equal(pin.archive.parts.reduce((sum, part) => sum + part.sizeBytes, 0), pin.baseline.sizeBytes);
  for (const [i, part] of pin.archive.parts.entries()) {
    assert.equal(part.path, `baseline/package.part-${String(i + 1).padStart(3, "0")}`);
    assert.match(part.blobSha, /^[a-f0-9]{40}$/);
    assert.match(part.sha256, /^[a-f0-9]{64}$/);
  }
  const fetch = readFileSync(resolve(here, "fetch-baseline.ps1"), "utf8");
  assert.match(fetch, /\$repository\.private -ne \$true/);
  assert.match(fetch, /git\/commits\/\$\(\$pin\.archive\.commit\)/);
  assert.match(fetch, /git\/blobs\/\$Sha/);
  assert.doesNotMatch(fetch, /git\/ref\/|actions\/artifacts|releases\/latest/);
  assert.match(fetch, /Reconstructed baseline ZIP checksum\/length mismatch/);
  for (const workflow of workflowPaths) {
    const text = readFileSync(workflow, "utf8");
    assert.match(text, /contents: read/);
    assert.match(text, /fetch-baseline\.ps1/);
    assert.match(text, /smoke\.ps1 -BaselineDirectory/);
    assert.match(text, /validate-release\.mjs/);
    assert.doesNotMatch(text, /path: \|\s*\n\s*(?:\$\{\{ env\.RUNNER_TEMP|.*before-upgrade\.json|.*browser-state)/);
  }
});

test("CI validates immutable build evidence, not the post-install download verdict", () => {
  const validator = readFileSync(resolve(here, "validate-release.mjs"), "utf8");
  assert.match(validator, /await inspectWindowsArtifact\(directory\)/);
  assert.match(validator, /await readWindowsInventory\(inspected\)/);
  assert.doesNotMatch(validator, /inspectWindowsRelease|refreshWindowsSecurity|windowsSecurity\.ts/);
  for (const workflow of workflowPaths) {
    const text = readFileSync(workflow, "utf8");
    assert.ok(text.indexOf("smoke.ps1") < text.indexOf("validate-release.mjs"));
  }
});