// Private, candidate-specific evidence. Never embed these reports in the ZIP.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, readdirSync, lstatSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const digest = (file) => hash(readFileSync(file));
const parse = (file) => JSON.parse(readFileSync(file, "utf8"));
const hex = (value, length) => typeof value === "string" && new RegExp(`^[a-f0-9]{${length}}$`).test(value);
const packageName = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
const exactVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const maxEntries = 10000;
const maxSidecarBytes = 1024 * 1024;
function requireCheck(condition, message) {
  if (!condition) throw new Error(`Security audit evidence: ${message}`);
}
function validName(name) {
  return typeof name === "string" && name.length <= 214 && packageName.test(name);
}
function validVersion(version) {
  return typeof version === "string" && version.length <= 256 && exactVersion.test(version);
}
function validIntegrity(value) {
  if (typeof value !== "string") return false;
  const match = /^(sha512|sha384|sha256|sha1)-([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) return false;
  const bytes = Buffer.from(match[2], "base64");
  return bytes.length === { sha512: 64, sha384: 48, sha256: 32, sha1: 20 }[match[1]] && bytes.toString("base64") === match[2];
}
function lockedName(key, entry) {
  const pieces = key.split("/");
  let leaf;
  for (let i = 0; i < pieces.length;) {
    requireCheck(pieces[i++] === "node_modules", `invalid lock path ${key}`);
    const first = pieces[i++];
    leaf = first?.startsWith("@") ? `${first}/${pieces[i++]}` : first;
    requireCheck(validName(leaf), `invalid lock path ${key}`);
  }
  const name = entry.name ?? leaf;
  requireCheck(validName(leaf) && validName(name) && validVersion(entry.version), `invalid locked name/version at ${key}`);
  requireCheck(entry.link !== true && typeof entry.resolved === "string" && /^https:\/\/registry\.npmjs\.org\/[^?#\s]+\.tgz$/.test(entry.resolved) &&
    validIntegrity(entry.integrity), `non-public or unverified lock entry ${key}`);
  return name;
}
function toMap(tuples) {
  const map = Object.create(null);
  for (const [name, version] of tuples) (map[name] ??= new Set()).add(version);
  return Object.fromEntries(Object.entries(map).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([name, versions]) => [name, [...versions].sort()]));
}
/** A bounded advisory input from the candidate lock and its installed runtime tree. */
export function advisoryInventory(app, revision, nodeVersion) {
  requireCheck(hex(revision, 40) && /^v22\.\d+\.\d+$/.test(nodeVersion), "invalid advisory revision or Node runtime");
  const lockPath = join(app, "package-lock.json");
  const lock = parse(lockPath);
  const pkg = parse(join(app, "package.json"));
  requireCheck(lock.lockfileVersion === 3 && lock.packages && typeof lock.packages === "object" && !Array.isArray(lock.packages), "invalid extracted package lock");
  requireCheck(lock.packages[""]?.version === pkg.version, "extracted package metadata disagrees with lock");
  const full = [];
  const keys = Object.keys(lock.packages).filter((key) => key !== "");
  requireCheck(keys.length > 0 && keys.length <= maxEntries, "invalid lock inventory size");
  for (const key of keys) full.push([lockedName(key, lock.packages[key]), lock.packages[key].version]);
  const production = [];
  function walk(modules) {
    for (const entry of readdirSync(modules, { withFileTypes: true })) {
      if (entry.name === ".bin" || entry.name === ".package-lock.json") continue;
      const dir = join(modules, entry.name);
      requireCheck(entry.isDirectory() && !lstatSync(dir).isSymbolicLink(), `unexpected dependency entry ${dir}`);
      if (entry.name.startsWith("@")) { walk(dir); continue; }
      const key = relative(app, dir).replaceAll("\\", "/");
      const installed = parse(join(dir, "package.json"));
      const locked = lock.packages[key];
      requireCheck(locked && validVersion(installed.version) && installed.version === locked.version && locked.dev !== true, `installed dependency differs from production lock: ${key}`);
      const name = installed.name ?? lockedName(key, locked);
      requireCheck(validName(name) && name === lockedName(key, locked), `installed dependency name differs from lock: ${key}`);
      production.push([name, installed.version]);
      requireCheck(production.length <= maxEntries, "production inventory too large");
      const nested = join(dir, "node_modules");
      try { if (lstatSync(nested).isDirectory()) walk(nested); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
  }
  walk(join(app, "node_modules"));
  requireCheck(production.length > 0, "empty production dependency inventory");
  const fullMap = toMap(full), productionMap = toMap(production);
  for (const [name, versions] of Object.entries(productionMap)) {
    for (const version of versions) requireCheck(fullMap[name]?.includes(version), `runtime tuple absent from full lock: ${name}@${version}`);
  }
  const result = { schemaVersion: 1, revision, nodeVersion, packageLockSha256: digest(lockPath), full: fullMap, production: productionMap };
  requireCheck(Buffer.byteLength(JSON.stringify(result)) <= maxSidecarBytes, "advisory inventory too large");
  return result;
}

export function validateReport(report, exitCode) {
  requireCheck(Number.isInteger(exitCode) && exitCode === 0, "npm audit exited unsuccessfully");
  requireCheck(report && typeof report === "object" && !Array.isArray(report) && !("error" in report), "npm audit returned an error");
  requireCheck(report.auditReportVersion === 2 && report.metadata && typeof report.metadata === "object", "invalid npm audit report metadata");
  requireCheck(report.metadata.dependencies && Number.isSafeInteger(report.metadata.dependencies.total) && report.metadata.dependencies.total > 0, "missing npm audit dependency count");
  const counts = report.metadata.vulnerabilities;
  requireCheck(counts && typeof counts === "object", "missing npm audit vulnerability counts");
  for (const severity of ["info", "low", "moderate", "high", "critical", "total"]) {
    requireCheck(Number.isSafeInteger(counts[severity]) && counts[severity] === 0, `nonzero or invalid ${severity} vulnerability count`);
  }
  requireCheck(report.vulnerabilities && typeof report.vulnerabilities === "object" && !Array.isArray(report.vulnerabilities) && Object.keys(report.vulnerabilities).length === 0, "npm audit reported vulnerability entries");
}

export function inventory(app) {
  const lock = parse(join(app, "package-lock.json"));
  const pkg = parse(join(app, "package.json"));
  requireCheck(lock.lockfileVersion === 3 && lock.packages && typeof lock.packages === "object", "invalid extracted package lock");
  requireCheck(lock.packages[""]?.version === pkg.version, "extracted package metadata disagrees with lock");
  const versions = {};
  function walk(modules) {
    for (const entry of readdirSync(modules, { withFileTypes: true })) {
      // npm itself creates this hidden install cache; it is not a package.
      if (entry.name === ".bin" || entry.name === ".package-lock.json") continue;
      const dir = join(modules, entry.name);
      requireCheck(entry.isDirectory() && !lstatSync(dir).isSymbolicLink(), `unexpected dependency entry ${dir}`);
      if (entry.name.startsWith("@")) {
        walk(dir);
        continue;
      }
      const key = relative(app, dir).replaceAll("\\", "/");
      const installed = parse(join(dir, "package.json"));
      const locked = lock.packages[key];
      requireCheck(typeof installed.version === "string" && locked && installed.version === locked.version && locked.dev !== true, `installed dependency differs from production lock: ${key}`);
      versions[key] = installed.version;
      const nested = join(dir, "node_modules");
      try {
        if (lstatSync(nested).isDirectory()) walk(nested);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
  }
  walk(join(app, "node_modules"));
  for (const name of Object.keys(pkg.dependencies || {})) {
    requireCheck(versions[`node_modules/${name}`] === lock.packages[`node_modules/${name}`]?.version, `missing direct production dependency ${name}`);
  }
  requireCheck(Object.keys(versions).length > 0, "empty production dependency inventory");
  return hash(Buffer.from(JSON.stringify(Object.entries(versions).sort(([a], [b]) => a.localeCompare(b)))));
}

export function createEvidence(app, out, revision, nodeVersion, exits, completedAt = new Date().toISOString()) {
  requireCheck(hex(revision, 40) && /^v22\.23\.2$/.test(nodeVersion), "unexpected revision or runtime");
  requireCheck(exits.length === 2, "missing audit exit codes");
  const reports = {};
  for (const [index, scope] of ["full", "production"].entries()) {
    const file = join(out, `audit-${scope}.json`);
    validateReport(parse(file), exits[index]);
    reports[scope] = { file: `audit-${scope}.json`, sha256: digest(file), exitCode: exits[index] };
  }
  const result = {
    schemaVersion: 1, scope: "candidate Windows package, npm full and production dependency audits",
    revision, nodeVersion, packageLockSha256: digest(join(app, "package-lock.json")),
    dependencyInventorySha256: inventory(app), reports, completedAt,
  };
  requireCheck(!Number.isNaN(Date.parse(completedAt)) && new Date(completedAt).toISOString() === completedAt, "invalid completion time");
  const sidecar = join(out, "dependency-inventory.json");
  writeFileSync(sidecar, JSON.stringify(advisoryInventory(app, revision, nodeVersion), null, 2) + "\n");
  result.advisoryInventory = { file: "dependency-inventory.json", sha256: digest(sidecar) };
  writeFileSync(join(out, "security-audit.json"), JSON.stringify(result, null, 2) + "\n");
  return result;
}

export function verifyEvidence(app, out, revision, nodeVersion) {
  const evidence = parse(join(out, "security-audit.json"));
  requireCheck(evidence.schemaVersion === 1 && evidence.scope === "candidate Windows package, npm full and production dependency audits", "invalid attestation scope");
  requireCheck(hex(revision, 40) && evidence.revision === revision && evidence.nodeVersion === nodeVersion, "revision or runtime mismatch");
  requireCheck(hex(evidence.packageLockSha256, 64) && evidence.packageLockSha256 === digest(join(app, "package-lock.json")), "extracted package lock mismatch");
  requireCheck(hex(evidence.dependencyInventorySha256, 64) && evidence.dependencyInventorySha256 === inventory(app), "extracted dependency inventory mismatch");
  requireCheck(evidence.advisoryInventory?.file === "dependency-inventory.json" && hex(evidence.advisoryInventory.sha256, 64), "missing advisory inventory binding");
  const sidecar = join(out, evidence.advisoryInventory.file);
  requireCheck(digest(sidecar) === evidence.advisoryInventory.sha256, "advisory inventory hash mismatch");
  requireCheck(JSON.stringify(parse(sidecar)) === JSON.stringify(advisoryInventory(app, revision, nodeVersion)), "advisory inventory differs from extracted candidate");
  requireCheck(typeof evidence.completedAt === "string" && new Date(evidence.completedAt).toISOString() === evidence.completedAt && Date.parse(evidence.completedAt) <= Date.now(), "invalid audit completion time");
  for (const scope of ["full", "production"]) {
    const item = evidence.reports?.[scope];
    requireCheck(item?.file === `audit-${scope}.json` && hex(item.sha256, 64), `missing ${scope} audit report`);
    const file = join(out, item.file);
    requireCheck(digest(file) === item.sha256, `${scope} audit report hash mismatch`);
    validateReport(parse(file), item.exitCode);
  }
  return evidence;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [mode, app, out, revision, nodeVersion, ...exits] = process.argv.slice(2);
    if (mode === "create") createEvidence(app, out, revision, nodeVersion, exits.map(Number));
    else if (mode === "verify") verifyEvidence(app, out, revision, nodeVersion);
    else throw new Error("Expected create or verify");
    console.log(`Security audit evidence ${mode} passed.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}