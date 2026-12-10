#!/usr/bin/env node
// One-time, additive archival of the first verified package. Never moves a ref.
// The immutable identity is the Git commit/blob content, NOT the retention tag.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const repository = "jberon/VizShift";
const runId = "36089379511";
const revision = "5dbd412876809bccedec4fa0482b09338bb93427";
const expectedSha256 = "51ce8b0858122c7d276d40609def108f655621e8f10ac111079d24a31875dfaf";
const retentionRef = "refs/tags/windows-upgrade-baseline-1.0.0-5dbd41287680";
const manifestPath = "baseline/archive.json";
const evidenceRoot = path.join(root, `releases/windows/evidence-ci-run-${runId}`);
const runRoot = path.join(root, `releases/windows/ci-run-${runId}`);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const gitBlob = (bytes) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
const json = async (file) => JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
const headers = {
  Authorization: `Bearer ${process.env.VIZSHIFT_GITHUB_TOKEN || ""}`,
  Accept: "application/vnd.github+json",
  "Content-Type": "application/json",
  "X-GitHub-Api-Version": "2022-11-28",
};
assert.ok(process.env.VIZSHIFT_GITHUB_TOKEN, "Use the existing scoped GitHub build credential; never put it in arguments or files.");

async function api(endpoint, body, allowMissing = false) {
  const response = await fetch(`https://api.github.com/repos/${repository}${endpoint}`, {
    method: body ? "POST" : "GET", headers, redirect: "error",
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (allowMissing && response.status === 404) return null;
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(`GitHub ${endpoint}: HTTP ${response.status}: ${String(error.message || "request rejected").slice(0, 300)}`);
  }
  return response.json();
}
async function blobBytes(sha) {
  assert.match(sha, /^[0-9a-f]{40}$/);
  const response = await fetch(`https://api.github.com/repos/${repository}/git/blobs/${sha}`, {
    headers: { ...headers, Accept: "application/vnd.github.raw+json" }, redirect: "error",
  });
  assert.ok(response.ok, `Read-back blob: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(gitBlob(bytes), sha, "Read-back Git object hash mismatch");
  return bytes;
}
async function putBlob(bytes) {
  const result = await api("/git/blobs", { content: bytes.toString("base64"), encoding: "base64" });
  assert.equal(result.sha, gitBlob(bytes), "Uploaded Git blob identity mismatch");
  return result.sha;
}

const repo = await api("");
assert.equal(repo.private, true, "Baseline archive must remain access-controlled in a PRIVATE repository");
const run = await api(`/actions/runs/${runId}`);
assert.equal(run.conclusion, "success", "Original Windows run did not pass");
const manifest = await json(path.join(runRoot, "installed-manifest.json"));
assert.equal(manifest.revision, revision);
assert.equal(manifest.version, "1.0.0");
assert.equal(manifest.sha256, expectedSha256);
assert.equal(manifest.verification.status, "passed");
const zipBytes = await readFile(path.join(root, "releases/windows", manifest.fileName));
assert.equal(sha256(zipBytes), expectedSha256);
assert.equal(zipBytes.length, manifest.sizeBytes);
const originalArtifact = await readFile(path.join(runRoot, "artifact.zip"));
const receipt = await json(path.join(runRoot, "artifact-receipt.json"));
assert.equal(sha256(originalArtifact), receipt.sha256);
const artifactList = await api(`/actions/runs/${runId}/artifacts`);
const original = artifactList.artifacts.find((artifact) => String(artifact.id) === String(receipt.artifactId));
assert.ok(original, "Original run artifact identity is missing");
assert.equal(original.digest, `sha256:${receipt.sha256}`, "Actions artifact provenance does not match local archive");
const archive = await JSZip.loadAsync(originalArtifact);
const originals = Object.values(archive.files).filter((entry) => !entry.dir && entry.name.endsWith(`/${manifest.fileName}`));
assert.equal(originals.length, 1);
assert.equal(sha256(await originals[0].async("nodebuffer")), expectedSha256, "ZIP is not the package from the successful run");
const bootstrap = await json(path.join(evidenceRoot, "bootstrap-run.json"));
const baseline = Object.fromEntries(["version", "revision", "sha256", "sizeBytes", "fileName", "nodeVersion"].map((key) => [key, manifest[key]]));
const provenance = {
  repository, runId, runUrl: run.html_url, workflowCommit: run.head_sha,
  sourceKind: "allowlisted-current-workspace-snapshot",
  sourceArchiveSha256: bootstrap.sourceArchiveSha256,
  artifactId: String(receipt.artifactId), artifactSha256: receipt.sha256,
  verifiedAt: manifest.verification.completedAt,
};
const existing = await api(`/git/ref/${retentionRef.slice("refs/".length)}`, null, true);
let commit;
let archiveRecord;
let manifestSha256;
if (existing) {
  assert.equal(existing.object.type, "commit");
  commit = await api(`/git/commits/${existing.object.sha}`);
  const tree = await api(`/git/trees/${commit.tree.sha}?recursive=1`);
  assert.equal(tree.truncated, false);
  const entry = tree.tree.find((item) => item.path === manifestPath);
  assert.ok(entry && entry.mode === "100644" && entry.type === "blob");
  const bytes = await blobBytes(entry.sha);
  archiveRecord = JSON.parse(bytes.toString("utf8"));
  manifestSha256 = sha256(bytes);
  assert.deepEqual(archiveRecord.baseline, baseline, "Existing archive belongs to a different baseline; never overwrite it");
  assert.deepEqual(archiveRecord.provenance, provenance, "Existing archive provenance differs; never overwrite it");
} else {
  const tree = [];
  const parts = [];
  // Ordinary Git blobs (not LFS pointers): below GitHub's per-file limit.
  for (let offset = 0; offset < zipBytes.length; offset += 16 * 1024 * 1024) {
    const bytes = zipBytes.subarray(offset, Math.min(offset + 16 * 1024 * 1024, zipBytes.length));
    const partPath = `baseline/package.part-${String(parts.length + 1).padStart(3, "0")}`;
    const blobSha = await putBlob(bytes);
    parts.push({ path: partPath, blobSha, sha256: sha256(bytes), sizeBytes: bytes.length });
    tree.push({ path: partPath, mode: "100644", type: "blob", sha: blobSha });
    console.log(`Archived baseline part ${parts.length} (${bytes.length} bytes)`);
  }
  const evidence = [];
  for (const name of ["verification.json", "bootstrap-run.json", "browser-fresh.json", "browser-resume.json", "browser-fresh.png", "browser-resume.png"]) {
    const bytes = await readFile(path.join(evidenceRoot, name));
    const blobSha = await putBlob(bytes);
    tree.push({ path: `evidence/${name}`, mode: "100644", type: "blob", sha: blobSha });
    evidence.push({ path: `evidence/${name}`, blobSha, sha256: sha256(bytes), sizeBytes: bytes.length });
  }
  const originalManifest = await readFile(path.join(runRoot, "installed-manifest.json"));
  tree.push({ path: "baseline/original-manifest.json", mode: "100644", type: "blob", sha: await putBlob(originalManifest) });
  archiveRecord = {
    schemaVersion: 1, baseline, provenance, parts, evidence,
    retention: "Private content-addressed Git objects, retained by a dedicated tag. Fetch by pinned commit/blob IDs, never a moving ref. No Actions-artifact expiry. Repository administrators can still delete access or the repository; this is not a WORM/deletion-protection claim.",
  };
  const bytes = Buffer.from(JSON.stringify(archiveRecord, null, 2) + "\n");
  manifestSha256 = sha256(bytes);
  tree.push({ path: manifestPath, mode: "100644", type: "blob", sha: await putBlob(bytes) });
  const createdTree = await api("/git/trees", { tree });
  commit = await api("/git/commits", {
    message: "Retain exact first verified Windows baseline and original evidence",
    tree: createdTree.sha, parents: [],
    author: { name: "VizShift baseline archive", email: "windows-build@invalid.example" },
  });
  await api("/git/refs", { ref: retentionRef, sha: commit.sha });
}
// Independent read-back of each stored object, not just trusting upload replies.
const reconstructed = createHash("sha256");
for (const part of archiveRecord.parts) {
  const bytes = await blobBytes(part.blobSha);
  assert.equal(bytes.length, part.sizeBytes);
  assert.equal(sha256(bytes), part.sha256);
  reconstructed.update(bytes);
}
assert.equal(reconstructed.digest("hex"), expectedSha256);
const pin = {
  schemaVersion: 1, baseline, provenance,
  archive: {
    kind: "private-git-commit", repository, commit: commit.sha, tree: commit.tree.sha,
    retentionRef, manifestPath, manifestSha256, parts: archiveRecord.parts,
  },
};
await writeFile(path.join(root, "releases/windows/baseline-retention-receipt.json"), JSON.stringify(pin, null, 2) + "\n");
console.log(JSON.stringify({ retained: true, readBackVerified: true, repository, commit: commit.sha, sha256: expectedSha256 }));