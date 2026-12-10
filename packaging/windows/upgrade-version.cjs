// SemVer 2.0 precedence; build metadata is deliberately ignored.
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

function parse(version) {
  const match = typeof version === "string" && SEMVER.exec(version);
  if (!match || (match[4] && match[4].split(".").some((part) => /^\d+$/.test(part) && part.length > 1 && part[0] === "0"))) {
    throw new Error("Package version must be valid SemVer");
  }
  return {
    core: match.slice(1, 4).map(BigInt),
    prerelease: match[4]?.split(".") ?? null,
  };
}

function compareIdentifier(a, b) {
  const aNumeric = /^\d+$/.test(a);
  const bNumeric = /^\d+$/.test(b);
  if (aNumeric && bNumeric) {
    const left = BigInt(a);
    const right = BigInt(b);
    return left > right ? 1 : left < right ? -1 : 0;
  }
  if (aNumeric !== bNumeric) return aNumeric ? -1 : 1;
  return a > b ? 1 : a < b ? -1 : 0;
}

function isNewerVersion(candidate, previous) {
  const next = parse(candidate);
  const prior = parse(previous);
  for (let i = 0; i < 3; i++) {
    if (next.core[i] !== prior.core[i]) return next.core[i] > prior.core[i];
  }
  if (!next.prerelease || !prior.prerelease) {
    return !next.prerelease && Boolean(prior.prerelease);
  }
  for (let i = 0; i < Math.min(next.prerelease.length, prior.prerelease.length); i++) {
    const comparison = compareIdentifier(next.prerelease[i], prior.prerelease[i]);
    if (comparison !== 0) return comparison > 0;
  }
  return next.prerelease.length > prior.prerelease.length;
}

module.exports = { isNewerVersion };