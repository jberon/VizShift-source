import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildReleaseIdentity } from "./release-identity";

const current = buildReleaseIdentity(
  "ghcr.io/acme/vizshift",
  `sha256:${"a".repeat(64)}`,
  "b".repeat(40),
  "v1.2.3",
  "https://github.com/acme/vizshift/actions/runs/42",
);

function run(args: string[]): string {
  return execFileSync("bash", ["scripts/helm-release.sh", ...args], {
    cwd: process.cwd(),
    encoding: "utf8",
  });
}

function fakeTools(dir: string): { bin: string; marker: string } {
  const bin = join(dir, "bin");
  const marker = join(dir, "helm-upgrade-ran");
  mkdirSync(bin);
  writeFileSync(join(bin, "helm"), `#!/usr/bin/env bash
if [ "$1" = list ]; then
  [ "\${FAKE_HELM_EXISTS:-0}" = 1 ] && printf 'vizshift\\n'
  exit 0
fi
if [ "$1" = upgrade ]; then touch "\${FAKE_MARKER}"; exit 0; fi
exit 9
`);
  writeFileSync(join(bin, "kubectl"), `#!/usr/bin/env bash
component=web
case "$*" in *component=worker*) component=worker ;; esac
if [ -f "\${FAKE_MARKER}" ]; then
  phase=AFTER
else
  phase=BEFORE
fi
count_name="FAKE_\${phase}_\${component^^}_COUNT"
image_name="FAKE_\${phase}_\${component^^}_IMAGE"
count="\${!count_name:-1}"
image="\${!image_name:-}"
printf '{"items":['
i=0
while [ "$i" -lt "$count" ]; do
  [ "$i" -eq 0 ] || printf ','
  if [ -n "$image" ]; then
    printf '{"spec":{"template":{"spec":{"containers":[{"image":"%s"}]}}}}' "$image"
  else
    printf '{"spec":{"template":{"spec":{"containers":[]}}}}'
  fi
  i=$((i + 1))
done
printf ']}'
`);
  chmodSync(join(bin, "helm"), 0o755);
  chmodSync(join(bin, "kubectl"), 0o755);
  return { bin, marker };
}

describe("helm-release.sh command construction", () => {
  it("always sends repository and digest as distinct Helm values", () => {
    const dir = mkdtempSync(join(tmpdir(), "vizshift-release-"));
    const identity = join(dir, "release-identity.json");
    writeFileSync(identity, JSON.stringify(current));
    const output = run([
      "deploy", "--identity", identity, "--release", "vizshift",
      "--namespace", "prod", "--values", "prod.yaml",
      "--evidence-dir", dir, "--dry-run",
    ]);
    expect(output).toContain("--set-string global.imageRegistry=ghcr.io");
    expect(output).toContain("--set-string image.repository=acme/vizshift");
    expect(output).toContain(`--set-string image.digest=sha256:${"a".repeat(64)}`);
    expect(output).toContain("--values prod.yaml");
    expect(output).toContain("--wait --atomic --timeout 10m");
    expect(output).not.toContain("image.tag");
  });

  it("constructs rollback from the exact prior identity in evidence", () => {
    const dir = mkdtempSync(join(tmpdir(), "vizshift-rollback-"));
    const prior = { ...current, digest: `sha256:${"c".repeat(64)}` };
    prior.imageDigestReference = `${prior.imageRepository}@${prior.digest}`;
    const evidence = join(dir, "deploy.json");
    writeFileSync(evidence, JSON.stringify({
      schemaVersion: 1, release: "vizshift", namespace: "prod",
      before: prior, after: current,
    }));
    writeFileSync(join(dir, "prod-vizshift-current-release-identity.json"), JSON.stringify(current));
    const output = run([
      "rollback", "--from-evidence", evidence, "--release", "vizshift",
      "--namespace", "prod", "--evidence-dir", dir, "--dry-run",
    ]);
    expect(output).toContain(`image.digest=sha256:${"c".repeat(64)}`);
    expect(output).not.toContain(current.digest);
  });

  it("rejects live workload drift before invoking Helm", () => {
    const dir = mkdtempSync(join(tmpdir(), "vizshift-drift-"));
    const identity = join(dir, "release-identity.json");
    writeFileSync(identity, JSON.stringify(current));
    writeFileSync(join(dir, "prod-vizshift-current-release-identity.json"), JSON.stringify(current));
    const { bin, marker } = fakeTools(dir);
    const result = spawnSync("bash", [
      "scripts/helm-release.sh", "deploy", "--identity", identity,
      "--release", "vizshift", "--namespace", "prod", "--evidence-dir", dir,
    ], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        FAKE_HELM_EXISTS: "1",
        FAKE_MARKER: marker,
        FAKE_BEFORE_WEB_IMAGE: `ghcr.io/acme/vizshift@sha256:${"d".repeat(64)}`,
        FAKE_BEFORE_WORKER_IMAGE: current.imageDigestReference,
      },
    });
    expect(result.status).toBe(4);
    expect(result.stderr).toContain("pre-deploy check: refusing image drift");
    expect(existsSync(marker)).toBe(false);
  });

  it("does not record state when post-deploy digest verification fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "vizshift-postcheck-"));
    const identity = join(dir, "release-identity.json");
    writeFileSync(identity, JSON.stringify(current));
    const { bin, marker } = fakeTools(dir);
    const result = spawnSync("bash", [
      "scripts/helm-release.sh", "deploy", "--identity", identity,
      "--release", "vizshift", "--namespace", "prod", "--evidence-dir", dir,
      "--timeout", "30s",
    ], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        FAKE_HELM_EXISTS: "0",
        FAKE_MARKER: marker,
        FAKE_AFTER_WEB_IMAGE: `ghcr.io/acme/vizshift@sha256:${"e".repeat(64)}`,
        FAKE_AFTER_WORKER_IMAGE: current.imageDigestReference,
      },
    });
    expect(result.status).toBe(5);
    expect(result.stderr).toContain("post-deploy check: refusing image drift");
    expect(existsSync(marker)).toBe(true);
    expect(existsSync(join(dir, "prod-vizshift-current-release-identity.json"))).toBe(false);
    expect(readdirSync(dir).some((name) => name.startsWith("deployment-"))).toBe(false);
  });

  it.each([
    ["missing", "0"],
    ["multiple", "2"],
  ])("rejects %s managed pre-existing workloads", (_case, count) => {
    const dir = mkdtempSync(join(tmpdir(), "vizshift-cardinality-"));
    const identity = join(dir, "release-identity.json");
    writeFileSync(identity, JSON.stringify(current));
    writeFileSync(join(dir, "prod-vizshift-current-release-identity.json"), JSON.stringify(current));
    const { bin, marker } = fakeTools(dir);
    const result = spawnSync("bash", [
      "scripts/helm-release.sh", "deploy", "--identity", identity,
      "--release", "vizshift", "--namespace", "prod", "--evidence-dir", dir,
    ], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        FAKE_HELM_EXISTS: "1",
        FAKE_MARKER: marker,
        FAKE_BEFORE_WEB_COUNT: count,
        FAKE_BEFORE_WEB_IMAGE: current.imageDigestReference,
        FAKE_BEFORE_WORKER_COUNT: "1",
        FAKE_BEFORE_WORKER_IMAGE: current.imageDigestReference,
      },
    });
    expect(result.status).toBe(4);
    expect(result.stderr).toContain("pre-deploy check: expected exactly one managed web Deployment");
    expect(existsSync(marker)).toBe(false);
  });

  it("records evidence and state only after exact pre/post verification", () => {
    const dir = mkdtempSync(join(tmpdir(), "vizshift-success-"));
    const next = {
      ...current,
      digest: `sha256:${"f".repeat(64)}`,
      imageDigestReference: `ghcr.io/acme/vizshift@sha256:${"f".repeat(64)}`,
      commit: "c".repeat(40),
      sourceTag: "v1.2.4",
    };
    const identity = join(dir, "release-identity.json");
    writeFileSync(identity, JSON.stringify(next));
    writeFileSync(join(dir, "prod-vizshift-current-release-identity.json"), JSON.stringify(current));
    const { bin, marker } = fakeTools(dir);
    const result = spawnSync("bash", [
      "scripts/helm-release.sh", "deploy", "--identity", identity,
      "--release", "vizshift", "--namespace", "prod", "--evidence-dir", dir,
    ], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        FAKE_HELM_EXISTS: "1",
        FAKE_MARKER: marker,
        FAKE_BEFORE_WEB_IMAGE: current.imageDigestReference,
        FAKE_BEFORE_WORKER_IMAGE: current.imageDigestReference,
        FAKE_AFTER_WEB_IMAGE: next.imageDigestReference,
        FAKE_AFTER_WORKER_IMAGE: next.imageDigestReference,
        VIZSHIFT_TIMESTAMP: "2026-09-01T12:00:00Z",
      },
    });
    expect(result.status).toBe(0);
    expect(existsSync(marker)).toBe(true);
    expect(JSON.parse(
      readFileSync(join(dir, "prod-vizshift-current-release-identity.json"), "utf8"),
    )).toEqual(next);
    const evidence = JSON.parse(readFileSync(
      join(dir, "deployment-2026-09-01T120000Z-prod-vizshift.json"), "utf8",
    ));
    expect(evidence.before).toEqual(current);
    expect(evidence.after).toEqual(next);
  });
});