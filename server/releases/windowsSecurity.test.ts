import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { copyFile, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { WINDOWS_SECURITY_MAX_AGE_MS, WINDOWS_SECURITY_MIN_INTERVAL_MS } from "@shared/windowsRelease";
import { inspectWindowsArtifact } from "./windowsArtifact";
import { inspectWindowsRelease } from "./windows";
import { openVerifiedWindowsArchive } from "./windowsDownload";
import { createWindowsSecurityService, WINDOWS_SECURITY_RESULT_FILE } from "./windowsSecurity";
import { evaluateWindowsAdvisories, WINDOWS_ADVISORY_URL } from "./windowsAdvisories";
import { makeWindowsFixture } from "./windowsFixture";

const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function fixture(options: Parameters<typeof makeWindowsFixture>[0] = {}) {
  const result = await makeWindowsFixture({ receipt: null, ...options });
  directories.push(result.directory);
  return result;
}
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const cleanFetch = () => vi.fn<typeof fetch>(async () => new Response("{}"));
const advisory = (severity = "high") => ({
  id: 12345, severity, vulnerable_versions: "<2.0.0",
  url: "https://github.com/advisories/GHSA-aaaa-bbbb-cccc",
});
const snapshot = async (service: ReturnType<typeof createWindowsSecurityService>, directory: string) =>
  service.get(await inspectWindowsArtifact(directory));

describe("Windows artifact advisory evidence", () => {
  it("submits only the immutable candidate inventories, separated by full/runtime scope", async () => {
    const inventory = {
      schemaVersion: 1, revision: "a".repeat(40), nodeVersion: "v22.16.0",
      packageLockSha256: hash("candidate-lock-not-the-workspace"),
      full: { "test-package": ["1.0.0"], "test-build-tool": ["7.0.0"] },
      production: { "test-package": ["1.0.0"] },
    };
    const { directory, identity } = await fixture({ inventory });
    const fetcher = cleanFetch();
    const service = createWindowsSecurityService({ fetcher });
    expect((await snapshot(service, directory)).status).toBe("not_checked");
    const result = await service.refresh(directory);
    expect(result).toMatchObject({ status: "clean", identity, full: { total: 0 }, production: { total: 0 } });
    expect(result.checkedAt).not.toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.map(([, init]) => JSON.parse(String(init!.body))))
      .toEqual([inventory.full, inventory.production]);
    for (const [url, init] of fetcher.mock.calls) {
      expect(url).toBe(WINDOWS_ADVISORY_URL);
      expect(init).toMatchObject({ method: "POST", redirect: "error", headers: { "Content-Type": "application/json" } });
      expect(init!.headers).not.toHaveProperty("Authorization");
    }
    // A restart reads only the bound receipt. No live workspace audit is used.
    const restarted = createWindowsSecurityService({ fetcher });
    expect((await snapshot(restarted, directory)).status).toBe("clean");
    await restarted.refresh(directory);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("detects newly published findings against unchanged bytes, including low severity", async () => {
    const { directory, manifest, identity } = await fixture();
    let clock = Date.now();
    let affected = false;
    const fetcher = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify(affected ? { "test-package": [advisory("low")] } : {})));
    const service = createWindowsSecurityService({ fetcher, now: () => clock });
    expect((await service.refresh(directory)).status).toBe("clean");
    affected = true;
    clock += WINDOWS_SECURITY_MIN_INTERVAL_MS;
    const result = await service.refresh(directory);
    expect(result).toMatchObject({
      status: "affected", identity,
      full: { low: 1, total: 1 }, production: { low: 1, total: 1 },
    });
    expect(result.findings).toHaveLength(2);
    expect(hash(await readFile(path.join(directory, manifest.fileName)))).toBe(identity.zipSha256);
    expect((await snapshot(service, directory)).status).toBe("affected");
    expect(JSON.stringify(result)).not.toContain(directory);
  });

  it.each([
    ["outage", () => new Response("internal-registry-error-sentinel", { status: 503 })],
    ["invalid JSON", () => new Response("<html>error-sentinel</html>")],
    ["error object", () => new Response('{"error":"private-error-sentinel"}')],
    ["unknown severity", () => new Response(JSON.stringify({ "test-package": [advisory("unknown")] }))],
    ["wrong package", () => new Response(JSON.stringify({ "other-package": [advisory()] }))],
    ["oversized body", () => new Response(" ".repeat(2 * 1024 * 1024 + 1))],
    ["oversized content length", () => new Response("{}", { headers: { "content-length": String(3 * 1024 * 1024) } })],
    ["redirect", () => new Response("", { status: 302, headers: { location: "https://example.org/private" } })],
  ])("withholds on %s and never reuses an older clean result", async (_label, response) => {
    const { directory } = await fixture();
    let clock = Date.now();
    const fetcher = cleanFetch();
    const service = createWindowsSecurityService({ fetcher, now: () => clock });
    expect((await service.refresh(directory)).status).toBe("clean");
    clock += WINDOWS_SECURITY_MIN_INTERVAL_MS;
    fetcher.mockImplementation(async () => response());
    const result = await service.refresh(directory);
    expect(result).toMatchObject({ status: "failed", checkedAt: null, full: null, production: null });
    expect(result.attemptedAt).not.toBeNull();
    expect(JSON.stringify(result)).not.toMatch(/sentinel|example\.org/);
    expect((await snapshot(service, directory)).status).toBe("failed");
    const restarted = createWindowsSecurityService({ now: () => clock, fetcher });
    await restarted.refresh(directory);
    expect(fetcher).toHaveBeenCalledTimes(4); // failure cooldown survives a process restart
  });

  it("bounds both registry requests by one deadline and aborts them", async () => {
    const { directory } = await fixture();
    const signals: AbortSignal[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      signals.push(init!.signal!);
      return new Promise<Response>(() => undefined);
    });
    const service = createWindowsSecurityService({ fetcher, timeoutMs: 20 });
    expect((await service.refresh(directory)).status).toBe("failed");
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it("expires a clean result exactly at 48h and refuses future timestamps", async () => {
    const { directory } = await fixture();
    let clock = Date.now();
    const service = createWindowsSecurityService({ fetcher: cleanFetch(), now: () => clock });
    const first = await service.refresh(directory);
    clock += WINDOWS_SECURITY_MAX_AGE_MS - 1;
    expect((await snapshot(service, directory)).status).toBe("clean");
    clock++;
    expect((await snapshot(service, directory))).toMatchObject({ status: "stale", checkedAt: first.checkedAt });
    clock = Date.parse(first.checkedAt!) - 1;
    expect((await snapshot(service, directory))).toMatchObject({ status: "failed", checkedAt: null });
  });

  it("coalesces concurrent admin/scheduled checks and persists an incomplete attempt before network IO", async () => {
    const { directory } = await fixture();
    const releases: Array<() => void> = [];
    let signalStarted!: () => void;
    const started = new Promise<void>((resolve) => { signalStarted = resolve; });
    const fetcher = vi.fn<typeof fetch>(async () => {
      if (fetcher.mock.calls.length === 2) signalStarted();
      await new Promise<void>((resolve) => releases.push(resolve));
      return new Response("{}");
    });
    const service = createWindowsSecurityService({ fetcher });
    const first = service.refresh(directory);
    const second = service.refresh(directory);
    expect(second).toBe(first);
    await started;
    const during = await snapshot(createWindowsSecurityService(), directory);
    expect(during).toMatchObject({ status: "failed", checkedAt: null });
    expect(during.message).toContain("did not complete");
    releases.forEach((release) => release());
    expect((await first).status).toBe("clean");
    await second;
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not credit a replacement installed while the registry check is in flight", async () => {
    const first = await fixture();
    const replacement = await fixture({ bytes: Buffer.from("new-zip-same-version-and-filename") });
    const releases: Array<() => void> = [];
    let signalStarted!: () => void;
    const started = new Promise<void>((resolve) => { signalStarted = resolve; });
    const fetcher = vi.fn<typeof fetch>(async () => {
      if (fetcher.mock.calls.length === 2) signalStarted();
      await new Promise<void>((resolve) => releases.push(resolve));
      return new Response("{}");
    });
    const service = createWindowsSecurityService({ fetcher });
    const check = service.refresh(first.directory);
    await started;
    for (const file of ["manifest.json", "dependency-inventory.json", replacement.manifest.fileName]) {
      await copyFile(path.join(replacement.directory, file), path.join(first.directory, file));
    }
    releases.forEach((release) => release());
    const result = await check;
    expect(result).toMatchObject({ status: "not_checked", identity: replacement.identity });
    expect((await snapshot(service, first.directory)).status).toBe("not_checked");
    const saved = JSON.parse(await readFile(path.join(first.directory, WINDOWS_SECURITY_RESULT_FILE), "utf8"));
    expect(saved).toMatchObject({ identity: first.identity, status: "failed", failure: "incomplete" });
  });

  it("ignores a receipt from another ZIP, lockfile or inventory even with the same release name/version", async () => {
    const original = await fixture();
    const service = createWindowsSecurityService({ fetcher: cleanFetch() });
    await service.refresh(original.directory);
    for (const field of ["zipSha256", "packageLockSha256", "inventorySha256"]) {
      const file = path.join(original.directory, WINDOWS_SECURITY_RESULT_FILE);
      const receipt = JSON.parse(await readFile(file, "utf8"));
      receipt.identity = { ...original.identity, [field]: "f".repeat(64) };
      await writeFile(file, JSON.stringify(receipt));
      expect((await snapshot(service, original.directory)).status).toBe("failed");
    }
  });

  it("will not audit missing, changed, symlinked or oversized inventory evidence", async () => {
    for (const kind of ["missing", "modified", "link", "oversized"]) {
      const { directory, manifest } = await fixture();
      const file = path.join(directory, "dependency-inventory.json");
      if (kind === "missing") await rm(file);
      if (kind === "modified") await writeFile(file, '{"full":{"current-workspace":["99.0.0"]}}');
      if (kind === "link") {
        await rm(file);
        await symlink(path.join(directory, "manifest.json"), file);
      }
      if (kind === "oversized") await writeFile(file, " ".repeat(4 * 1024 * 1024 + 1));
      const fetcher = cleanFetch();
      const service = createWindowsSecurityService({ fetcher });
      expect((await service.refresh(directory)).status).toBe("failed");
      expect(fetcher).not.toHaveBeenCalled();
      expect(hash(await readFile(path.join(directory, manifest.fileName)))).toBe(manifest.sha256);
    }
  });

  it("does not touch package evidence or call the registry by default under Vitest", async () => {
    const { directory } = await fixture();
    const fetcher = vi.spyOn(globalThis, "fetch");
    expect((await createWindowsSecurityService().refresh(directory)).status).toBe("not_checked");
    expect(fetcher).not.toHaveBeenCalled();
    await expect(readFile(path.join(directory, WINDOWS_SECURITY_RESULT_FILE))).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("advisory response boundary", () => {
  it("keeps exact public advisories but drops credentialed/untrusted URLs and duplicate counts", () => {
    const result = evaluateWindowsAdvisories({
      "test-package": [
        advisory(), advisory(),
        { ...advisory("critical"), id: 12346, url: "https://user:password@github.com/advisories/GHSA-aaaa-bbbb-cccc" },
      ],
    }, { "test-package": ["1.0.0"] }, "production");
    expect(result.counts).toMatchObject({ total: 2, high: 1, critical: 1 });
    expect(result.findings[1].url).toBeNull();
    expect(JSON.stringify(result)).not.toContain("password");
  });

  it("caps displayed findings without hiding the total", () => {
    const result = evaluateWindowsAdvisories({
      "test-package": Array.from({ length: 30 }, (_, id) => ({ ...advisory(), id })),
    }, { "test-package": ["1.0.0"] }, "full");
    expect(result.counts.total).toBe(30);
    expect(result.findings).toHaveLength(20);
  });
});

describe("download identity at the stream boundary", () => {
  it("refuses bytes swapped after availability inspection", async () => {
    const { directory, manifest } = await fixture({ receipt: undefined });
    const release = await inspectWindowsRelease(directory);
    expect(release.info.available).toBe(true);
    await writeFile(path.join(directory, manifest.fileName), Buffer.alloc(manifest.sizeBytes, 65));
    await expect(openVerifiedWindowsArchive(release)).rejects.toThrow("Archive changed");
  });

  it("pins verified bytes when the operator replaces the path after opening", async () => {
    const { directory, manifest, bytes } = await fixture({ receipt: undefined });
    const release = await inspectWindowsRelease(directory);
    const stream = await openVerifiedWindowsArchive(release);
    const file = path.join(directory, manifest.fileName);
    await rename(file, `${file}.old`);
    await writeFile(file, Buffer.alloc(bytes.length, 65));
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks)).toEqual(bytes);
    expect(hash(Buffer.concat(chunks))).toBe(release.info.sha256);
  });
});