#!/usr/bin/env node
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import "tsx/esm";
const {
  RUNTIME_STATE_DIRS,
  RUNTIME_STATE_FILE_PATTERNS,
  RUNTIME_STATE_TOP_LEVEL_DIRS,
} = await import("../../shared/sourceZipExclusions.ts");

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = join(root, "releases/github-upload");
const stage = join(output, ".snapshot-stage");
const archiveName = "vizshift-current-source.zip";
const archive = join(output, archiveName);
const workflowTemplate = join(root, "packaging/windows/github-bootstrap-workflow.yml");

// This is intentionally an allowlist. It exports current bytes, never Git history.
const trees = [
  ["client/src", /\.(?:ts|tsx|css)$/i],
  ["server", /\.ts$/i],
  ["shared", /\.ts$/i],
  ["scripts", /\.(?:ts|mjs|cjs|sh|ps1)$/i],
  ["migrations", /\.(?:sql|json)$/i],
  ["migration-contracts", /\.json$/i],
  ["services", /\.ts$/i],
  ["tools", /\.(?:ps1|md)$/i],
  ["packaging", /\.(?:ps1|json|cjs|mjs|cs|cts|ya?ml)$/i],
  ["deploy", /\.(?:yaml|yml|ps1|timer|service|md|xml|txt|tpl|json|hcl|example|cmd)$/i],
  ["script", /\.ts$/i],
];
const rootFiles = [
  "package.json",
  "package-lock.json",
  "client/index.html",
  "client/public/favicon.png",
  "client/public/og-image-vizshift.jpg",
  "components.json",
  "tsconfig.json",
  "vite.config.ts",
  "vitest.config.ts",
  "vitest.config.client.ts",
  "postcss.config.js",
  "tailwind.config.ts",
  // A single reviewed TypeScript runtime export, not a broader packaging tree.
  "packaging/windows/backup-runtime.ts",
  "README.md",
  "INSTALL.md",
  "MIGRATIONS_POLICY.md",
  "CAPABILITY_AUDIT.md",
  "threat_model.md",
  "install.sh",
];

// Apply the real shared source-export policy first, then stricter exclusions
// specific to this one-time handoff.
const forbiddenSegments = new Set([
  ...RUNTIME_STATE_DIRS,
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".cache",
  ".git",
  ".local",
  "attached_assets",
]);
const forbiddenRootSegments = new Set([
  ...RUNTIME_STATE_TOP_LEVEL_DIRS,
  "evidence",
  "releases",
  "deliverables",
  "reports",
  "screenshots",
  "vizshift_countrows_upload",
  "vizshift-fixes-upload",
  "vizshift-four-files",
  "vizshift_patch_upload",
  "vizshift-upload",
  "vizshift_upload",
  "vizshift-upload-stage",
]);
function slash(path) {
  return path.split(sep).join("/");
}

function exclusionReason(path) {
  const parts = slash(path).split("/");
  const name = parts.at(-1);
  if (parts.some((part) => forbiddenSegments.has(part))) return "forbidden directory segment";
  if (forbiddenRootSegments.has(parts[0])) return "forbidden top-level directory";
  if (RUNTIME_STATE_FILE_PATTERNS.some((pattern) => pattern.test(name))) {
    return "shared runtime-state file policy";
  }
  if (/\.(?:log|pem|key|pfx|p12)$/i.test(name)) return "log or credential material";
  return null;
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

const selected = new Set();
const excluded = [];

function consider(path, allowedPattern) {
  const absolute = join(root, path);
  const info = lstatSync(absolute);
  if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) {
    throw new Error(`Refusing symlink or special file: ${path}`);
  }
  const reason = exclusionReason(path);
  if (reason) {
    excluded.push({ path: slash(path), reason });
    return;
  }
  if (info.isDirectory()) {
    for (const child of readdirSync(absolute).sort()) consider(join(path, child), allowedPattern);
    return;
  }
  if (!allowedPattern.test(basename(path))) {
    excluded.push({ path: slash(path), reason: "not an allowlisted source/config file type" });
    return;
  }
  selected.add(slash(path));
}

for (const [tree, pattern] of trees) consider(tree, pattern);
for (const path of rootFiles) consider(path, /./);

const required = [
  "client/public/favicon.png",
  "client/public/og-image-vizshift.jpg",
  "packaging/windows/package.ps1",
  "packaging/windows/smoke.ps1",
  "packaging/windows/browser-smoke.mjs",
  "packaging/windows/upgrade-baseline.json",
  "packaging/windows/fetch-baseline.ps1",
  "packaging/windows/upgrade-state.cjs",
  "packaging/windows/upgrade-restore.cjs",
  "packaging/windows/backup-runtime.ts",
  "packaging/windows/upgrade-version.cjs",
  "packaging/windows/validate-release.mjs",
  "packaging/windows/portable-lockfile.mjs",
  "packaging/windows/security-audit.mjs",
  "packaging/windows/runtime.json",
  "packaging/windows/assets.json",
  "packaging/windows/Launcher.cs",
  "packaging/windows/import-workspace.cjs",
  "script/build.ts",
  "scripts/audit-bucket-encryption.ts",
  "scripts/migration-recovery.test.ts",
  "migrations/recovery-requirements.json",
  "package.json",
  "package-lock.json",
];
for (const path of required) {
  if (!selected.has(path)) throw new Error(`Required build input is absent from snapshot: ${path}`);
}
if ([...selected].some((path) => path.startsWith(".github/"))) {
  throw new Error("Source archive must not contain GitHub workflows");
}

rmSync(output, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
for (const path of [...selected].sort()) {
  const destination = join(stage, path);
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(join(root, path), destination);
}

const sourceList = [...selected].sort();
const inventory = sourceList.map((path) => `${sha256(join(stage, path))}  ${path}`).join("\n") + "\n";
const inventorySha256 = createHash("sha256").update(inventory).digest("hex");
writeFileSync(join(stage, "SOURCE-SNAPSHOT-FILES.txt"), inventory);
writeFileSync(
  join(stage, "SOURCE-SNAPSHOT-PROVENANCE.json"),
  JSON.stringify(
    {
      schemaVersion: 1,
      sourceKind: "allowlisted-current-workspace-snapshot",
      historicalGitCommitClaimed: false,
      gitHistoryIncluded: false,
      sourceFileCount: sourceList.length,
      sourceInventorySha256: inventorySha256,
      note: "This records current allowlisted source bytes. The workflow creates a clean, new snapshot commit only to satisfy package.ps1 provenance checks.",
    },
    null,
    2,
  ) + "\n",
);

execFileSync("zip", ["-X", "-q", "-r", archive, "."], { cwd: stage });
const archiveSize = statSync(archive).size;
if (archiveSize > 25 * 1024 * 1024) {
  throw new Error(`Archive is ${archiveSize} bytes, above GitHub's 25 MiB browser-upload limit`);
}
const archiveSha256 = sha256(archive);
const entries = execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" })
  .trim()
  .split(/\r?\n/)
  .filter((entry) => entry && !entry.endsWith("/"));
for (const entry of entries) {
  if (entry.startsWith("/") || entry.includes("..") || entry.includes("\\")) {
    throw new Error(`Unsafe ZIP path: ${entry}`);
  }
}
for (const path of required) {
  if (!entries.includes(path)) throw new Error(`ZIP verification lost required input: ${path}`);
}

const template = readFileSync(workflowTemplate, "utf8");
const workflow = template
  .replaceAll("__SOURCE_ZIP__", archiveName)
  .replaceAll("__SOURCE_SHA256__", archiveSha256);
if (workflow.includes("__SOURCE_")) throw new Error("Unresolved workflow template token");
writeFileSync(join(output, "windows-bootstrap.yml"), workflow);
writeFileSync(join(output, "SOURCE-FILES.txt"), inventory);
writeFileSync(
  join(output, "EXCLUSIONS.txt"),
  [
    "Allowlist boundary: only the declared application source/config/migration/packaging trees and root config files are considered.",
    "Everything else is excluded, including Git history, all .github workflows, agent/task state, uploads, runtime data, private reports, deliverables, credentials, .env files, databases, logs, dependencies, build outputs, caches, and releases.",
    "The shared runtime-state exclusions are applied again by name/pattern. Symlinks and special files are rejected.",
    "",
    "Considered entries omitted by file-type/privacy rules:",
    ...excluded.sort((a, b) => a.path.localeCompare(b.path)).map(({ path, reason }) => `${reason}\t${path}`),
    "",
  ].join("\n"),
);
const receipt = {
  schemaVersion: 1,
  archive: archiveName,
  sizeBytes: archiveSize,
  sha256: archiveSha256,
  sourceKind: "allowlisted-current-workspace-snapshot",
  historicalGitCommitClaimed: false,
  gitHistoryIncluded: false,
  sourceFileCount: sourceList.length,
  archiveFileCount: entries.length,
  sourceInventorySha256: inventorySha256,
  sharedPrivacyPolicyModule: "shared/sourceZipExclusions.ts",
  clientPublicAssets: [
    "client/public/favicon.png",
    "client/public/og-image-vizshift.jpg",
  ],
  requiredInputsVerified: required,
  githubWebUploadLimitBytes: 25 * 1024 * 1024,
  underGithubWebUploadLimit: true,
  windowsVerification: "not_run",
};
writeFileSync(join(output, "RECEIPT.json"), JSON.stringify(receipt, null, 2) + "\n");
writeFileSync(
  join(output, "UPLOAD-INSTRUCTIONS.txt"),
  `GitHub upload handoff (private repository only)

Build and smoke testing run automatically after these files reach your private repository. Use the steps below only for a manual handoff; an authorized automated upload may already have completed them:

1. In the PRIVATE build repository authorized to read the retained baseline, create/update .github/workflows/windows-bootstrap.yml and paste/upload windows-bootstrap.yml FIRST. Commit it.
2. At the repository root, upload ${archiveName}. Commit it. That specifically named ZIP triggers the Windows run automatically.
3. Open Actions > Windows package from source snapshot. workflow_dispatch is available for retries.
4. Download the private vizshift-windows-x64-run-* artifact. Treat Windows support as unverified unless the schema-2 manifest has a passed historical-upgrade verdict, verification.json is consistent, and the ZIP hash matches.

The default workflow token can read the baseline only when this runs in the same private repository named in packaging/windows/upgrade-baseline.json. A different build repository needs separately approved read access through a workflow secret; never expose the baseline publicly or replace it with a rebuilt/latest package.

Do not extract the source ZIP into the repository. Do not upload RECEIPT.json, lists, or these instructions; they are local review material. The workflow requires only itself and ${archiveName}. It has read-only repository permissions and does not publish.

Source ZIP SHA-256: ${archiveSha256}
Source ZIP size: ${archiveSize} bytes
Source files: ${sourceList.length}; ZIP files including provenance: ${entries.length}
Provenance: current allowlisted workspace bytes, not Git history and not a claim that a historical source commit was clean.
`,
);

rmSync(stage, { recursive: true, force: true });
console.log(JSON.stringify(receipt, null, 2));