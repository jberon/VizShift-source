import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { test } from "node:test";
import { checkPortableLockfile } from "./portable-lockfile.mjs";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));

test("locked npm tarballs are portable and integrity pinned", () => {
  const lock = JSON.parse(readFileSync(resolve(root, "package-lock.json"), "utf8"));
  assert.ok(checkPortableLockfile(lock) > 0);
  for (const [path, entry] of Object.entries(lock.packages)) {
    if (!entry.resolved) continue;
    assert.doesNotMatch(entry.resolved, /package-firewall\.replit\.local/i, path);
    if (!entry.resolved.endsWith(".tgz")) continue;
    assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//, path);
    assert.match(entry.integrity ?? "", /^sha512-[A-Za-z0-9+/]+={0,2}$/, path);
  }
});

test("CLI checks the root lockfile without changing it", () => {
  const script = resolve(root, "packaging/windows/portable-lockfile.mjs");
  const before = readFileSync(resolve(root, "package-lock.json"));
  const result = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Portable lockfile: checked \d+ public npm tarball resolutions/);
  assert.deepEqual(readFileSync(resolve(root, "package-lock.json")), before);
});

test("rejects private, local and alternate resolution sources without rewriting them", () => {
  const base = { packages: { "node_modules/test": { resolved: "https://registry.npmjs.org/test/-/test-1.0.0.tgz" } } };
  assert.equal(checkPortableLockfile(base), 1);
  for (const resolved of [
    "http://package-firewall.replit.local/npm/test/-/test-1.0.0.tgz",
    "http://127.0.0.1:4873/test.tgz",
    "http://10.0.0.1/test.tgz",
    "http://192.168.1.2/test.tgz",
    "http://[::1]/test.tgz",
    "file:///home/runner/workspace/test.tgz",
    "../local-package.tgz",
    "https://registry.npmjs.org.evil.example/test.tgz",
    "https://user:password@registry.npmjs.org/test.tgz",
    "https://registry.npmjs.org/test.tgz?token=private",
  ]) {
    const lock = { packages: { "node_modules/test": { resolved } } };
    assert.throws(() => checkPortableLockfile(lock), /Nonportable package resolution at node_modules\/test/);
    assert.equal(lock.packages["node_modules/test"].resolved, resolved);
  }
});

test("only root metadata may omit resolved; refuse links and local package versions", () => {
  const tarball = "https://registry.npmjs.org/test/-/test-1.0.0.tgz";
  assert.equal(checkPortableLockfile({
    packages: { "": { name: "app", version: "1.0.0" }, "node_modules/test": { version: "1.0.0", resolved: tarball } },
  }), 1);

  for (const entry of [
    { version: "1.0.0" },
    { version: "1.0.0", resolved: null },
    { version: "1.0.0", link: true },
    { version: "file:../test", resolved: tarball },
    { version: "workspace:*", resolved: tarball },
    { version: "link:../test", resolved: tarball },
    null,
  ]) {
    assert.throws(
      () => checkPortableLockfile({ packages: { "": { name: "app" }, "node_modules/test": entry } }),
      /Nonportable package resolution at node_modules\/test/,
    );
  }
  assert.throws(
    () => checkPortableLockfile({ packages: { "": { name: "app", link: true } } }),
    /Nonportable package resolution at root/,
  );
  assert.throws(
    () => checkPortableLockfile({ packages: { "": { name: "app", resolved: tarball } } }),
    /Nonportable package resolution at root/,
  );
});