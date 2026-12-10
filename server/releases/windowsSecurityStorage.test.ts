import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs/promises";
import path from "node:path";
import { WINDOWS_SECURITY_MIN_INTERVAL_MS } from "@shared/windowsRelease";
import { createWindowsSecurityService, WINDOWS_SECURITY_RESULT_FILE } from "./windowsSecurity";
import { createWindowsAttempt, readLatestWindowsAttempt, WINDOWS_ATTEMPT_DIRECTORY, WINDOWS_ATTEMPT_SCAN_LIMIT } from "./windowsAttemptJournal";
import * as files from "./windowsReleaseFiles";
import { inspectWindowsArtifact } from "./windowsArtifact";
import { inspectWindowsRelease } from "./windows";
import { makeWindowsFixture } from "./windowsFixture";

// Keep real filesystem behavior, exposing only a configurable namespace for the
// one injected marker-fsync failure (native ESM exports cannot be spied on).
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...await importOriginal<typeof import("node:fs/promises")>(),
}));

const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(directories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});
async function fixture() {
  const result = await makeWindowsFixture({ receipt: null });
  directories.push(result.directory);
  return result;
}
const cleanFetch = () => vi.fn<typeof fetch>(async () => new Response("{}"));
const snapshot = async (service: ReturnType<typeof createWindowsSecurityService>, directory: string) =>
  service.get(await inspectWindowsArtifact(directory));

describe("durable Windows advisory invalidation", () => {
  it.each(["pending", "final"] as const)("does not resurrect CLEAN after a %s receipt write failure, including restart and cooldown recovery", async (failurePoint) => {
    const { directory, identity } = await fixture();
    let clock = Date.now() - 3 * WINDOWS_SECURITY_MIN_INTERVAL_MS;
    const fetcher = cleanFetch();
    const deps = { now: () => clock, fetcher };
    const service = createWindowsSecurityService(deps);
    expect((await service.refresh(directory)).status).toBe("clean");
    expect((await inspectWindowsRelease(directory)).info.available).toBe(true);
    const original = await fs.readFile(path.join(directory, WINDOWS_SECURITY_RESULT_FILE), "utf8");
    const oldAttempt = await readLatestWindowsAttempt(directory, identity);
    clock += WINDOWS_SECURITY_MIN_INTERVAL_MS;
    const realWrite = files.writeReleaseResult;
    const writer = vi.spyOn(files, "writeReleaseResult").mockImplementation(async (file, value) => {
      const receipt = value as { status: string };
      if (failurePoint === "pending" || receipt.status === "clean") throw new Error("private-storage-error-sentinel");
      await realWrite(file, value);
    });
    const failed = await service.refresh(directory);
    expect(failed).toMatchObject({ status: "failed", checkedAt: null, attemptedAt: new Date(clock).toISOString() });
    expect(JSON.stringify(failed)).not.toContain("sentinel");
    expect((await readLatestWindowsAttempt(directory, identity))?.attemptId).not.toBe(oldAttempt?.attemptId);
    if (failurePoint === "pending") {
      expect(await fs.readFile(path.join(directory, WINDOWS_SECURITY_RESULT_FILE), "utf8")).toBe(original);
      expect(fetcher).toHaveBeenCalledTimes(2);
    }
    const restarted = createWindowsSecurityService(deps);
    expect((await snapshot(restarted, directory)).status).toBe("failed");
    expect((await inspectWindowsRelease(directory)).info.available).toBe(false);
    const calls = fetcher.mock.calls.length;
    writer.mockRestore();
    clock += WINDOWS_SECURITY_MIN_INTERVAL_MS - 1;
    expect((await restarted.refresh(directory)).status).toBe("failed");
    expect(fetcher).toHaveBeenCalledTimes(calls);
    clock++;
    expect((await restarted.refresh(directory)).status).toBe("clean");
    expect((await inspectWindowsRelease(directory)).info.available).toBe(true);
  });

  it("withholds an old result even if its write slips past preflight while a newer marker is created", async () => {
    const { directory, identity } = await fixture();
    let clock = Date.now() - WINDOWS_SECURITY_MIN_INTERVAL_MS;
    const realWrite = files.writeReleaseResult;
    let newerId = "";
    vi.spyOn(files, "writeReleaseResult").mockImplementation(async (file, value) => {
      if ((value as { status: string }).status === "clean") {
        clock++;
        newerId = (await createWindowsAttempt(directory, identity, clock)).attemptId;
      }
      await realWrite(file, value);
    });
    const service = createWindowsSecurityService({ now: () => clock, fetcher: cleanFetch() });
    expect((await service.refresh(directory)).status).toBe("failed");
    const saved = JSON.parse(await fs.readFile(path.join(directory, WINDOWS_SECURITY_RESULT_FILE), "utf8"));
    expect(saved.status).toBe("clean");
    expect(saved.attemptId).not.toBe(newerId);
    expect((await readLatestWindowsAttempt(directory, identity))?.attemptId).toBe(newerId);
    expect((await snapshot(createWindowsSecurityService(), directory)).status).toBe("failed");
    expect((await inspectWindowsRelease(directory)).info.available).toBe(false);
  });

  it("prevents a stale in-flight network result from overwriting a newer attempt", async () => {
    const { directory, identity } = await fixture();
    let clock = Date.now() - 2 * WINDOWS_SECURITY_MIN_INTERVAL_MS;
    let release!: () => void;
    let started!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const ready = new Promise<void>((resolve) => { started = resolve; });
    const fetcher = vi.fn<typeof fetch>(async () => {
      started();
      await blocked;
      return new Response("{}");
    });
    const older = createWindowsSecurityService({ now: () => clock, fetcher });
    const running = older.refresh(directory);
    await ready;
    clock += WINDOWS_SECURITY_MIN_INTERVAL_MS;
    const newer = createWindowsSecurityService({ now: () => clock, fetcher: cleanFetch() });
    expect((await newer.refresh(directory)).status).toBe("clean");
    const authoritative = await readLatestWindowsAttempt(directory, identity);
    const saved = await fs.readFile(path.join(directory, WINDOWS_SECURITY_RESULT_FILE), "utf8");
    release();
    expect((await running).status).toBe("failed");
    expect(await fs.readFile(path.join(directory, WINDOWS_SECURITY_RESULT_FILE), "utf8")).toBe(saved);
    expect(await readLatestWindowsAttempt(directory, identity)).toEqual(authoritative);
  });

  it("throws a sanitized precondition error before receipt writes or network if marker initialization fails", async () => {
    const { directory } = await fixture();
    await fs.writeFile(path.join(directory, WINDOWS_ATTEMPT_DIRECTORY), "not a directory");
    const fetcher = cleanFetch();
    const writer = vi.spyOn(files, "writeReleaseResult");
    await expect(createWindowsSecurityService({ fetcher }).refresh(directory)).rejects.toThrow("could not be durably initialized");
    expect(writer).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not invent an attempt or registry verdict if storage rejects marker creation before it exists", async () => {
    const { directory, identity } = await fixture();
    let clock = Date.now() - WINDOWS_SECURITY_MIN_INTERVAL_MS;
    const fetcher = cleanFetch();
    const service = createWindowsSecurityService({ fetcher, now: () => clock });
    expect((await service.refresh(directory)).status).toBe("clean");
    const previous = await readLatestWindowsAttempt(directory, identity);
    clock += WINDOWS_SECURITY_MIN_INTERVAL_MS;
    const writer = vi.spyOn(files, "writeReleaseResult");
    const realOpen = fs.open;
    vi.spyOn(fs, "open").mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      if (String(args[0]).includes(`${WINDOWS_ATTEMPT_DIRECTORY}${path.sep}`) && args[1] === "wx") {
        throw new Error("private-permission-error");
      }
      return realOpen(...args);
    });
    await expect(service.refresh(directory)).rejects.toThrow("could not be durably initialized");
    expect(writer).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await readLatestWindowsAttempt(directory, identity)).toEqual(previous);
    // An unwritable disk cannot be durably changed before a marker exists.
    // Existing fresh evidence remains evidence, not a fabricated failed check.
    expect((await snapshot(createWindowsSecurityService(), directory)).status).toBe("clean");
  });

  it("retains an empty marker after its sync fails, blocking prior clean evidence without a receipt write", async () => {
    const { directory, identity } = await fixture();
    let clock = Date.now() - WINDOWS_SECURITY_MIN_INTERVAL_MS;
    const fetcher = cleanFetch();
    const service = createWindowsSecurityService({ fetcher, now: () => clock });
    expect((await service.refresh(directory)).status).toBe("clean");
    clock += WINDOWS_SECURITY_MIN_INTERVAL_MS;
    const writer = vi.spyOn(files, "writeReleaseResult");
    const realOpen = fs.open;
    vi.spyOn(fs, "open").mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const handle = await realOpen(...args);
      if (String(args[0]).includes(`${WINDOWS_ATTEMPT_DIRECTORY}${path.sep}`) && args[1] === "wx") {
        vi.spyOn(handle, "sync").mockRejectedValue(new Error("private-sync-error"));
      }
      return handle;
    });
    await expect(service.refresh(directory)).rejects.toThrow("could not be durably initialized");
    expect(writer).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect((await readLatestWindowsAttempt(directory, identity))?.attemptedAt).toBe(new Date(clock).toISOString());
    expect((await snapshot(createWindowsSecurityService(), directory)).status).toBe("failed");
    expect((await inspectWindowsRelease(directory)).info.available).toBe(false);
  });

  it("fails closed on legacy receipts, links, nonempty markers, and excessive journal entries", async () => {
    const { directory, identity } = await fixture();
    await fs.writeFile(path.join(directory, WINDOWS_SECURITY_RESULT_FILE), JSON.stringify({ schemaVersion: 1, status: "clean" }));
    expect((await inspectWindowsRelease(directory)).info.available).toBe(false);
    const marker = await createWindowsAttempt(directory, identity, Date.now());
    const journal = path.join(directory, WINDOWS_ATTEMPT_DIRECTORY);
    const file = path.join(journal, marker.attemptId);
    await fs.writeFile(file, "unexpected");
    await expect(readLatestWindowsAttempt(directory, identity)).rejects.toThrow();
    expect((await snapshot(createWindowsSecurityService(), directory)).status).toBe("failed");
    await fs.rm(file);
    await fs.symlink(path.join(directory, WINDOWS_SECURITY_RESULT_FILE), file);
    await expect(readLatestWindowsAttempt(directory, identity)).rejects.toThrow();
    expect((await snapshot(createWindowsSecurityService(), directory)).status).toBe("failed");
    await fs.rm(file);
    await Promise.all(Array.from({ length: WINDOWS_ATTEMPT_SCAN_LIMIT + 1 }, (_, index) =>
      fs.writeFile(path.join(journal, `${String(index).padStart(13, "0")}-${marker.attemptId.slice(14)}`), "")));
    await expect(readLatestWindowsAttempt(directory, identity)).rejects.toThrow();
    expect((await snapshot(createWindowsSecurityService(), directory)).status).toBe("failed");
    await expect(createWindowsAttempt(directory, identity, Date.now())).rejects.toThrow("could not be durably initialized");
  });

  it("bounds accumulated state and never prunes markers newer than its own timestamp", async () => {
    const { directory, identity } = await fixture();
    const base = Date.now() - 1000;
    for (let index = 0; index < 70; index++) await createWindowsAttempt(directory, identity, base + index);
    const latest = await readLatestWindowsAttempt(directory, identity);
    expect((await fs.readdir(path.join(directory, WINDOWS_ATTEMPT_DIRECTORY))).length).toBeLessThanOrEqual(64);
    await createWindowsAttempt(directory, identity, base);
    expect(await readLatestWindowsAttempt(directory, identity)).toEqual(latest);
  });

  it.each(["win32", "linux"] as const)("uses mandatory marker sync and platform-appropriate directory sync on %s", async (platform) => {
    const { directory, identity } = await fixture();
    const realOpen = fs.open;
    const synced: string[] = [];
    const directoryOpens: string[] = [];
    vi.spyOn(fs, "open").mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const file = String(args[0]);
      if (args[1] !== "wx") {
        directoryOpens.push(file);
        if (platform === "win32") throw Object.assign(new Error("unsupported directory open"), { code: "EPERM" });
      }
      const handle = await realOpen(...args);
      const realSync = handle.sync.bind(handle);
      vi.spyOn(handle, "sync").mockImplementation(async () => {
        synced.push(file);
        await realSync();
      });
      return handle;
    });
    const attempt = await createWindowsAttempt(directory, identity, Date.now(), platform);
    const journal = path.join(directory, WINDOWS_ATTEMPT_DIRECTORY);
    expect(synced).toEqual(platform === "win32"
      ? [path.join(journal, attempt.attemptId)]
      : [path.join(journal, attempt.attemptId), journal, directory]);
    expect(directoryOpens).toEqual(platform === "win32" ? [] : [journal, directory]);
    expect(await readLatestWindowsAttempt(directory, identity)).toEqual(attempt);
  });

  it.each(["win32", "linux"] as const)("never skips marker sync failures on %s", async (platform) => {
    const { directory, identity } = await fixture();
    const realOpen = fs.open;
    vi.spyOn(fs, "open").mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const handle = await realOpen(...args);
      if (args[1] === "wx") vi.spyOn(handle, "sync").mockRejectedValue(new Error("private-marker-sync-error"));
      return handle;
    });
    await expect(createWindowsAttempt(directory, identity, Date.now(), platform)).rejects.toThrow("could not be durably initialized");
    expect(await readLatestWindowsAttempt(directory, identity)).not.toBeNull();
    expect((await snapshot(createWindowsSecurityService(), directory)).status).toBe("failed");
  });

  it.each(["open", "sync"] as const)("does not swallow Linux directory %s errors", async (failurePoint) => {
    const { directory, identity } = await fixture();
    const realOpen = fs.open;
    vi.spyOn(fs, "open").mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      if (args[1] !== "wx" && failurePoint === "open") {
        throw Object.assign(new Error("private-directory-open-error"), { code: "EPERM" });
      }
      const handle = await realOpen(...args);
      if (args[1] !== "wx") vi.spyOn(handle, "sync").mockRejectedValue(new Error("private-directory-sync-error"));
      return handle;
    });
    await expect(createWindowsAttempt(directory, identity, Date.now(), "linux")).rejects.toThrow("could not be durably initialized");
    vi.mocked(fs.open).mockRestore();
    expect(await readLatestWindowsAttempt(directory, identity)).not.toBeNull();
    expect((await snapshot(createWindowsSecurityService(), directory)).status).toBe("failed");
  });
});