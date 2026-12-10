const test = require("node:test");
const assert = require("node:assert/strict");
const { isNewerVersion } = require("./upgrade-version.cjs");

test("orders core versions numerically, including large integers", () => {
  assert.equal(isNewerVersion("1.10.0", "1.9.99"), true);
  assert.equal(isNewerVersion("1.2.3", "1.2.4"), false);
  assert.equal(isNewerVersion("999999999999999999.0.0", "999999999999999998.99.99"), true);
});

test("orders prereleases by SemVer precedence", () => {
  const ordered = ["1.0.0-alpha", "1.0.0-alpha.1", "1.0.0-alpha.beta", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0-rc.1", "1.0.0"];
  for (let i = 1; i < ordered.length; i++) {
    assert.equal(isNewerVersion(ordered[i], ordered[i - 1]), true);
    assert.equal(isNewerVersion(ordered[i - 1], ordered[i]), false);
  }
  assert.equal(isNewerVersion("0.0.0-0.1", "0.0.0-0"), true);
  assert.equal(isNewerVersion("2.0.0-1", "2.0.0-alpha"), false);
});

test("build metadata cannot establish a newer release", () => {
  assert.equal(isNewerVersion("1.0.0+second", "1.0.0+first"), false);
  assert.equal(isNewerVersion("1.0.1+first", "1.0.0+second"), true);
});

test("rejects malformed versions rather than treating them as older", () => {
  for (const invalid of ["v1.2.3", "01.2.3", "1.2", "1.0.0-01", "1.0.0-alpha..1", "1.0.0+", "1.0.0-1.02", "1.0.0\n", null]) {
    assert.throws(() => isNewerVersion(invalid, "1.0.0"), /SemVer/);
    assert.throws(() => isNewerVersion("1.0.0", invalid), /SemVer/);
  }
});