import { afterEach, describe, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeWindowsFixture } from "./windowsFixture";
import { inspectWindowsRelease } from "./windows";
import { createWindowsSecurityService } from "./windowsSecurity";

const exec = promisify(execFile);
const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});
const writeJson = (directory: string, name: string, value: unknown) =>
  writeFile(path.join(directory, name), JSON.stringify(value));

/** Unit-test evidence only; neither this fixture nor a Linux test attests Windows. */
async function freshlyBuiltFixture() {
  const fixture = await makeWindowsFixture({ receipt: null });
  const { directory, manifest } = fixture;
  directories.push(directory);
  const { baseline, candidate, schema } = manifest.verification.upgrade;
  const fresh = {
    status: "passed", phase: "fresh", package: { version: baseline.version, revision: baseline.revision },
    workspaceId: "test-workspace", userId: "test-user", uploadedJob: { id: "test-job" },
  };
  const resume = {
    status: "passed", phase: "resume", package: { version: candidate.version, revision: candidate.revision },
    workspaceId: fresh.workspaceId, userId: fresh.userId, resumedJobId: fresh.uploadedJob.id,
  };
  const evidence = {
    status: "passed", platform: "win32", error: null, baselineWorkerStoppedBeforeUpgrade: true,
    completedAt: manifest.verification.completedAt, checks: manifest.verification.checks,
    upgrade: manifest.verification.upgrade, browser: { fresh, resume },
    pendingMigrationsBeforeUpgrade: schema.pendingMigrations,
  };
  await Promise.all([
    writeJson(directory, "verification.json", evidence),
    writeJson(directory, "browser-fresh.json", fresh),
    writeJson(directory, "browser-resume.json", resume),
  ]);
  return { ...fixture, evidence };
}

// Invoke the same final command as BOTH approved Windows workflows, rather
// than a test double or a helper that could omit the download-gate regression.
const validateBuild = (directory: string) => exec(
  process.execPath, [path.resolve("packaging/windows/validate-release.mjs"), directory],
  { timeout: 15_000, maxBuffer: 64 * 1024 },
);

describe("Windows build-to-install advisory transition", () => {
  it("validates a fresh build without a live receipt but withholds downloads until its own clean refresh", async () => {
    const { directory, identity } = await freshlyBuiltFixture();
    const original = await readFile(path.join(directory, "manifest.json"), "utf8");
    expect((await inspectWindowsRelease(directory)).info).toMatchObject({
      available: false, verifiedOnWindows: true, security: { status: "not_checked" },
    });

    const { stdout } = await validateBuild(directory);
    expect(stdout).toContain("Validated Windows build");
    expect(stdout).toContain("Downloads still require a fresh, clean post-install advisory check");
    expect(await readFile(path.join(directory, "manifest.json"), "utf8")).toBe(original);
    await expect(readFile(path.join(directory, "dependency-advisory-check.json"))).rejects.toMatchObject({ code: "ENOENT" });
    expect((await inspectWindowsRelease(directory)).info.available).toBe(false);

    const fetcher = vi.fn<typeof fetch>(async () => new Response("{}"));
    const result = await createWindowsSecurityService({ fetcher }).refresh(directory);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ status: "clean", identity });
    expect((await inspectWindowsRelease(directory)).info).toMatchObject({
      available: true, security: { status: "clean", identity },
    });
    expect(await readFile(path.join(directory, "manifest.json"), "utf8")).toBe(original);
  });

  it.each(["missing", "changed"])("still rejects %s build inventory and revokes its build pass", async (kind) => {
    const { directory } = await freshlyBuiltFixture();
    const inventory = path.join(directory, "dependency-inventory.json");
    if (kind === "missing") await rm(inventory);
    else await writeFile(inventory, '{"full":{"unrelated-workspace":["9.0.0"]}}');
    await expect(validateBuild(directory)).rejects.toMatchObject({ code: 1 });
    const manifest = JSON.parse(await readFile(path.join(directory, "manifest.json"), "utf8"));
    expect(manifest).toMatchObject({ verification: { status: "not_run", completedAt: null }, securityAudit: null });
    expect((await inspectWindowsRelease(directory)).info.available).toBe(false);
  });

  it("retains cross-file historical proof checks independently of the live advisory gate", async () => {
    const { directory, evidence } = await freshlyBuiltFixture();
    evidence.upgrade.candidate.revision = "f".repeat(40);
    await writeJson(directory, "verification.json", evidence);
    await expect(validateBuild(directory)).rejects.toMatchObject({
      code: 1, stderr: expect.stringContaining("Historical upgrade proof differs from manifest"),
    });
    expect((await inspectWindowsRelease(directory)).info).toMatchObject({
      available: false, verifiedOnWindows: false, unavailableReason: "unverified",
    });
  });
});