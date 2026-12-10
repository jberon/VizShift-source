import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEvidence, verifyEvidence, validateReport, advisoryInventory } from "./security-audit.mjs";

const revision = "a".repeat(40);
const nodeVersion = "v22.23.2";
const clean = () => ({
  auditReportVersion: 2,
  metadata: { dependencies: { total: 2 }, vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 } },
  vulnerabilities: {},
});
function fixture(fn) {
  const root = mkdtempSync(join(tmpdir(), "windows-audit-test-"));
  const app = join(root, "app"), out = join(root, "private");
  mkdirSync(join(app, "node_modules", "dep"), { recursive: true });
  mkdirSync(out);
  const write = (path, value) => writeFileSync(path, JSON.stringify(value));
  const locked = (version, name) => ({ version, ...(name ? { name } : {}), resolved: `https://registry.npmjs.org/${name || "dep"}/-/${(name || "dep").split("/").at(-1)}-${version}.tgz`, integrity: "sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==" });
  write(join(app, "package.json"), { version: "1.0.0", dependencies: { dep: "^2.0.0" } });
  write(join(app, "package-lock.json"), { lockfileVersion: 3, packages: { "": { version: "1.0.0" }, "node_modules/dep": locked("2.0.0") } });
  write(join(app, "node_modules/dep/package.json"), { name: "dep", version: "2.0.0" });
  for (const scope of ["full", "production"]) write(join(out, `audit-${scope}.json`), clean());
  try { fn({ app, out, write, locked }); } finally { rmSync(root, { recursive: true, force: true }); }
}
test("candidate attestation binds two clean reports to extracted production dependency versions", () => fixture(({ app, out }) => {
  const evidence = createEvidence(app, out, revision, nodeVersion, [0, 0]);
  assert.equal(verifyEvidence(app, out, revision, nodeVersion).dependencyInventorySha256, evidence.dependencyInventorySha256);
  assert.equal(evidence.reports.full.exitCode, 0);
  const sidecar = JSON.parse(readFileSync(join(out, "dependency-inventory.json")));
  assert.deepEqual(sidecar, { schemaVersion: 1, revision, nodeVersion, packageLockSha256: evidence.packageLockSha256, full: { dep: ["2.0.0"] }, production: { dep: ["2.0.0"] } });
}));
test("sidecar captures all locked versions (including dev, optional and aliases) but only installed runtime tuples", () => fixture(({ app, out, write, locked }) => {
  const lock = JSON.parse(readFileSync(join(app, "package-lock.json")));
  lock.packages["node_modules/dev-only"] = { ...locked("1.0.0", "dev-only"), dev: true };
  lock.packages["node_modules/optional"] = { ...locked("3.0.0", "optional"), optional: true };
  lock.packages["node_modules/alias"] = locked("4.0.0", "real-name");
  lock.packages["node_modules/dep/node_modules/optional"] = locked("2.0.0", "optional");
  write(join(app, "package-lock.json"), lock);
  mkdirSync(join(app, "node_modules/alias"));
  write(join(app, "node_modules/alias/package.json"), { name: "real-name", version: "4.0.0" });
  const result = advisoryInventory(app, revision, nodeVersion);
  assert.deepEqual(result.full, { "dev-only": ["1.0.0"], dep: ["2.0.0"], optional: ["2.0.0", "3.0.0"], "real-name": ["4.0.0"] });
  assert.deepEqual(result.production, { dep: ["2.0.0"], "real-name": ["4.0.0"] });
  createEvidence(app, out, revision, nodeVersion, [0, 0]);
  assert.deepEqual(JSON.parse(readFileSync(join(out, "dependency-inventory.json"))), result);
}));
test("sidecar revision, hash, and extracted lock bindings are fail closed", () => fixture(({ app, out, write, locked }) => {
  createEvidence(app, out, revision, nodeVersion, [0, 0]);
  const file = join(out, "dependency-inventory.json");
  const original = JSON.parse(readFileSync(file));
  write(file, { ...original, revision: "b".repeat(40) });
  assert.throws(() => verifyEvidence(app, out, revision, nodeVersion), /inventory hash mismatch/);
  write(file, original);
  const receipt = JSON.parse(readFileSync(join(out, "security-audit.json")));
  write(join(out, "security-audit.json"), { ...receipt, advisoryInventory: { file: "../package-lock.json", sha256: receipt.advisoryInventory.sha256 } });
  assert.throws(() => verifyEvidence(app, out, revision, nodeVersion), /missing advisory inventory binding/);
  write(join(out, "security-audit.json"), receipt);
  const lock = JSON.parse(readFileSync(join(app, "package-lock.json")));
  lock.packages["node_modules/dev-only"] = { ...locked("1.0.0", "dev-only"), dev: true };
  write(join(app, "package-lock.json"), lock);
  assert.throws(() => verifyEvidence(app, out, revision, nodeVersion), /lock mismatch/);
  write(join(app, "package-lock.json"), { ...lock, packages: { "": lock.packages[""], "node_modules/dep": { version: "2.0.0", resolved: "file:../private", integrity: "sha512-abc" } } });
  assert.throws(() => advisoryInventory(app, revision, nodeVersion), /non-public/);
}));
test("rejects malformed lock names and versions and installed alias mismatches", () => {
  fixture(({ app, write, locked }) => {
    const path = join(app, "package-lock.json");
    const original = JSON.parse(readFileSync(path));
    for (const bad of [
      { ...original, packages: { ...original.packages, "node_modules/../node_modules/escape": locked("1.0.0") } },
      { ...original, packages: { ...original.packages, "node_modules/dev": { ...locked("not-a-version", "dev"), dev: true } } },
      { ...original, packages: { ...original.packages, "node_modules/dev": locked("1.0.0", "UPPERCASE") } },
    ]) {
      write(path, bad);
      assert.throws(() => advisoryInventory(app, revision, nodeVersion), /invalid/);
    }
    write(path, original);
    write(join(app, "node_modules/dep/package.json"), { name: "different", version: "2.0.0" });
    assert.throws(() => advisoryInventory(app, revision, nodeVersion), /name differs/);
    write(join(app, "node_modules/dep/package.json"), { name: "dep", version: "2.0.0" });
    write(path, { ...original, packages: { "": original.packages[""], "node_modules/dep": { ...original.packages["node_modules/dep"], name: "different" } } });
    assert.throws(() => advisoryInventory(app, revision, nodeVersion), /name differs/);
  });
});
test("rejects audit network errors, malformed reports, findings of every severity, and nonzero audit exit", () => {
  for (const broken of [null, {}, { ...clean(), error: { code: "EAUDIT" } }, { ...clean(), metadata: {} }, { ...clean(), vulnerabilities: { dep: {} } }]) {
    assert.throws(() => validateReport(broken, 0), /Security audit evidence/);
  }
  for (const severity of ["info", "low", "moderate", "high", "critical", "total"]) {
    const report = clean();
    report.metadata.vulnerabilities[severity] = 1;
    assert.throws(() => validateReport(report, 0), /vulnerability count/);
  }
  assert.throws(() => validateReport(clean(), 1), /exited unsuccessfully/);
  fixture(({ app, out }) => {
    assert.throws(() => createEvidence(app, out, revision, nodeVersion, [1, 0]), /exited unsuccessfully/);
    assert.throws(() => createEvidence(app, out, revision, nodeVersion, [0, 1]), /exited unsuccessfully/);
  });
});
test("rejects altered reports, lock, runtime, revision and installed dependency versions", () => fixture(({ app, out, write }) => {
  createEvidence(app, out, revision, nodeVersion, [0, 0]);
  assert.throws(() => verifyEvidence(app, out, "b".repeat(40), nodeVersion), /mismatch/);
  assert.throws(() => verifyEvidence(app, out, revision, "v22.23.3"), /mismatch/);
  write(join(out, "audit-full.json"), { ...clean(), error: "network unavailable" });
  assert.throws(() => verifyEvidence(app, out, revision, nodeVersion), /hash mismatch/);
  write(join(out, "audit-full.json"), clean());
  write(join(app, "node_modules/dep/package.json"), { version: "2.0.1" });
  assert.throws(() => verifyEvidence(app, out, revision, nodeVersion), /production lock/);
  write(join(app, "node_modules/dep/package.json"), { name: "dep", version: "2.0.0" });
  write(join(app, "package-lock.json"), { lockfileVersion: 3, packages: {} });
  assert.throws(() => verifyEvidence(app, out, revision, nodeVersion), /lock mismatch/);
}));
test("missing private report or attestation never records a security pass", () => fixture(({ app, out }) => {
  assert.throws(() => verifyEvidence(app, out, revision, nodeVersion), /ENOENT/);
  createEvidence(app, out, revision, nodeVersion, [0, 0]);
  rmSync(join(out, "audit-production.json"));
  assert.throws(() => verifyEvidence(app, out, revision, nodeVersion), /ENOENT/);
}));