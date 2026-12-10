import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("../db/dataDir", () => ({
  resolveDataDir: vi.fn(() => "/tmp/does-not-matter"),
}));

import { localBackupTick, _resetFailureBackoff } from "./localBackupScheduler";
import { resolveDataDir } from "../db/dataDir";

function deps(overrides: Parameters<typeof localBackupTick>[0] = {}) {
  return {
    provider: () => "sqlite",
    loadSchedule: vi.fn(async () => ({
      configured: true,
      enabled: true,
      updatedAt: null,
      updatedBy: null,
    })),
    run: vi.fn(async () => ({
      backupDir: "/data/backups/b-new",
      sizeBytes: 4,
      includedSessionSecret: true,
      createdAt: new Date().toISOString(),
      pruned: [],
      pruneErrors: [],
    })),
    recordStatus: vi.fn(async () => {}),
    log: vi.fn(),
    logError: vi.fn(),
    ...overrides,
  };
}

describe("localBackupTick", () => {
  let dataDir: string;

  beforeEach(() => {
    _resetFailureBackoff();
    dataDir = mkdtempSync(join(tmpdir(), "vizshift-sched-"));
    vi.mocked(resolveDataDir).mockReturnValue(dataDir);
  });
  afterEach(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  function makeBackup(name: string, at: Date) {
    const dir = join(dataDir, "backups", name);
    mkdirSync(dir, { recursive: true });
    const dbFile = join(dir, "vizshift.db");
    writeFileSync(dbFile, "aaaa");
    utimesSync(dbFile, at, at);
  }

  it("no-ops honestly on non-sqlite installs without touching settings", async () => {
    const d = deps({ provider: () => "mssql" });
    expect(await localBackupTick(d)).toBe("not-sqlite");
    expect(d.loadSchedule).not.toHaveBeenCalled();
    expect(d.run).not.toHaveBeenCalled();
  });

  it("does nothing when the schedule is disabled (the default)", async () => {
    const d = deps({
      loadSchedule: vi.fn(async () => ({
        configured: false,
        enabled: false,
        updatedAt: null,
        updatedBy: null,
      })),
    });
    expect(await localBackupTick(d)).toBe("disabled");
    expect(d.run).not.toHaveBeenCalled();
  });

  it("skips when the newest backup (manual or auto) is younger than 24h", async () => {
    makeBackup("recent", new Date(Date.now() - 2 * 60 * 60 * 1000));
    const d = deps();
    expect(await localBackupTick(d)).toBe("fresh");
    expect(d.run).not.toHaveBeenCalled();
  });

  it("runs and records success when the newest backup is older than 24h", async () => {
    makeBackup("stale", new Date(Date.now() - 25 * 60 * 60 * 1000));
    const d = deps();
    expect(await localBackupTick(d)).toBe("ran");
    expect(d.run).toHaveBeenCalledOnce();
    expect(d.recordStatus).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, backupDir: "/data/backups/b-new" }),
    );
  });

  it("runs when there are no backups at all", async () => {
    const d = deps();
    expect(await localBackupTick(d)).toBe("ran");
  });

  it("records failures (never silent) and backs off for an hour", async () => {
    const d = deps({
      run: vi.fn(async () => {
        throw new Error("integrity_check failed");
      }),
    });
    expect(await localBackupTick(d)).toBe("failed");
    expect(d.logError).toHaveBeenCalledWith(
      expect.stringContaining("integrity_check failed"),
    );
    expect(d.recordStatus).toHaveBeenCalledWith(
      expect.objectContaining({ ok: false, error: "integrity_check failed" }),
    );
    // Immediately after a failure the next tick backs off…
    expect(await localBackupTick(deps())).toBe("backoff");
    // …but a tick an hour later retries.
    const later = deps({
      now: () => new Date(Date.now() + 61 * 60 * 1000),
    });
    expect(await localBackupTick(later)).toBe("ran");
  });

  it("survives a failure-status write that itself fails", async () => {
    const d = deps({
      run: vi.fn(async () => {
        throw new Error("disk full");
      }),
      recordStatus: vi.fn(async () => {
        throw new Error("db unavailable");
      }),
    });
    expect(await localBackupTick(d)).toBe("failed");
    expect(d.logError).toHaveBeenCalledWith(
      expect.stringContaining("could not record failure status"),
    );
  });
});
