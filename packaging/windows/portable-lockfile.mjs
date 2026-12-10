import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const lockPath = resolve(fileURLToPath(new URL("../../package-lock.json", import.meta.url)));

/**
 * Windows builds must not depend on URLs reachable only inside this workspace.
 * Fail closed on non-public-registry resolutions; never rewrite dependencies.
 */
export function checkPortableLockfile(lock) {
  if (!lock || typeof lock.packages !== "object" || lock.packages === null) {
    throw new Error("package-lock.json has no packages inventory");
  }
  let count = 0;
  for (const [packagePath, entry] of Object.entries(lock.packages)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`Nonportable package resolution at ${packagePath}: invalid package entry`);
    }
    if (packagePath === "") {
      if (entry.resolved === undefined && entry.link !== true) continue;
      throw new Error("Nonportable package resolution at root: expected root metadata without a tarball");
    }
    if (
      entry.link === true
      || typeof entry.version === "string" && /^(?:file:|link:|workspace:)/i.test(entry.version)
      || typeof entry.resolved !== "string"
    ) {
      throw new Error(`Nonportable package resolution at ${packagePath}: expected a public HTTPS npm tarball`);
    }
    let url;
    try {
      url = new URL(entry.resolved);
    } catch {
      throw new Error(`Nonportable package resolution at ${packagePath}: expected a public HTTPS npm tarball`);
    }
    if (
      url.origin !== "https://registry.npmjs.org"
      || url.username || url.password || url.search || url.hash
      || !url.pathname.endsWith(".tgz")
    ) {
      throw new Error(`Nonportable package resolution at ${packagePath}: expected a public HTTPS npm tarball`);
    }
    count++;
  }
  return count;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const count = checkPortableLockfile(JSON.parse(readFileSync(lockPath, "utf8")));
    console.log(`Portable lockfile: checked ${count} public npm tarball resolutions.`);
  } catch (error) {
    console.error(`Portable lockfile check failed: ${error.message}`);
    process.exitCode = 1;
  }
}