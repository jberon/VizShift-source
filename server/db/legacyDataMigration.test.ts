import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  carryForwardLegacyDataDir,
  __resetLegacyCarryForwardForTests,
} from "./legacyDataMigration";
import { __resetDataDirWarningsForTests } from "./dataDir";

/**
 * Locks in the ONE precedence rule for the 2026-08-20 rename carry-over:
 * MIGRATE (move + rename), never read-through — and the new location always
 * wins when both exist. Runs on real temp directories; the linux/XDG branch
 * is used because the suite host is linux.
 */

let tmpRoot: string;

function legacyDirPath(): string {
  return join(tmpRoot, "qlikshift");
}

function newDirPath(): string {
  return join(tmpRoot, "vizshift");
}

function seedLegacyDir(
  dir: string,
  opts: { sidecars?: boolean } = { sidecars: true },
): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "qlikshift.db"), "main-db-bytes");
  if (opts.sidecars) {
    writeFileSync(join(dir, "qlikshift.db-wal"), "wal-bytes");
    writeFileSync(join(dir, "qlikshift.db-shm"), "shm-bytes");
  }
  writeFileSync(join(dir, "session-secret"), "feedface\n");
  mkdirSync(join(dir, "backups", "2026-08-01"), { recursive: true });
}

beforeEach(() => {
  tmpRoot = mkdtempSync(join(tmpdir(), "qs-legacy-migration-"));
  // Per-OS resolution in play: production, no explicit overrides, XDG → tmp.
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("XDG_DATA_HOME", tmpRoot);
  vi.stubEnv("VIZSHIFT_DATA_DIR", "");
  vi.stubEnv("QLIKSHIFT_DATA_DIR", "");
  vi.stubEnv("SQLITE_DB_PATH", "");
  __resetLegacyCarryForwardForTests();
  __resetDataDirWarningsForTests();
  // Keep test output quiet; the notice/problem text is asserted via result.
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  __resetLegacyCarryForwardForTests();
  __resetDataDirWarningsForTests();
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("carryForwardLegacyDataDir — directory level", () => {
  it("moves the legacy per-OS dir and renames qlikshift.db* when the new dir doesn't exist", () => {
    seedLegacyDir(legacyDirPath());

    const result = carryForwardLegacyDataDir();

    expect(result.movedDir).toEqual({
      from: legacyDirPath(),
      to: newDirPath(),
      copied: false,
    });
    expect(result.renamedFiles).toEqual([
      "qlikshift.db-wal",
      "qlikshift.db-shm",
      "qlikshift.db",
    ]);
    expect(result.problems).toEqual([]);
    // Legacy dir is gone; everything lives under the new name.
    expect(existsSync(legacyDirPath())).toBe(false);
    expect(readFileSync(join(newDirPath(), "vizshift.db"), "utf8")).toBe("main-db-bytes");
    expect(readFileSync(join(newDirPath(), "vizshift.db-wal"), "utf8")).toBe("wal-bytes");
    expect(readFileSync(join(newDirPath(), "vizshift.db-shm"), "utf8")).toBe("shm-bytes");
    // Unrenamed companions (session secret, backups) moved with the dir.
    expect(readFileSync(join(newDirPath(), "session-secret"), "utf8")).toBe("feedface\n");
    expect(existsSync(join(newDirPath(), "backups", "2026-08-01"))).toBe(true);
    expect(existsSync(join(newDirPath(), "qlikshift.db"))).toBe(false);
  });

  it("handles a legacy dir without WAL sidecars (clean shutdown)", () => {
    seedLegacyDir(legacyDirPath(), { sidecars: false });

    const result = carryForwardLegacyDataDir();

    expect(result.renamedFiles).toEqual(["qlikshift.db"]);
    expect(existsSync(join(newDirPath(), "vizshift.db"))).toBe(true);
  });

  it("the new dir wins when both exist — legacy left untouched, notice printed", () => {
    seedLegacyDir(legacyDirPath());
    mkdirSync(newDirPath(), { recursive: true });
    writeFileSync(join(newDirPath(), "vizshift.db"), "post-rename-db");

    const result = carryForwardLegacyDataDir();

    expect(result.movedDir).toBeNull();
    expect(result.renamedFiles).toEqual([]);
    expect(result.notices.join("\n")).toContain("left untouched");
    // Neither side was modified.
    expect(readFileSync(join(legacyDirPath(), "qlikshift.db"), "utf8")).toBe("main-db-bytes");
    expect(readFileSync(join(newDirPath(), "vizshift.db"), "utf8")).toBe("post-rename-db");
  });

  it("does nothing on a fresh install (no legacy dir)", () => {
    const result = carryForwardLegacyDataDir();
    expect(result.movedDir).toBeNull();
    expect(result.renamedFiles).toEqual([]);
    expect(result.notices).toEqual([]);
    expect(result.problems).toEqual([]);
    // Detection never creates the new directory as a side effect.
    expect(existsSync(newDirPath())).toBe(false);
  });
});

describe("carryForwardLegacyDataDir — file level inside explicit dirs", () => {
  it("renames qlikshift.db* inside an explicit VIZSHIFT_DATA_DIR (no dir move)", () => {
    const dataDir = join(tmpRoot, "operator-choice");
    seedLegacyDir(dataDir);
    vi.stubEnv("VIZSHIFT_DATA_DIR", dataDir);

    const result = carryForwardLegacyDataDir();

    expect(result.movedDir).toBeNull();
    expect(result.renamedFiles).toContain("qlikshift.db");
    expect(existsSync(join(dataDir, "vizshift.db"))).toBe(true);
    expect(existsSync(join(dataDir, "qlikshift.db"))).toBe(false);
  });

  it("renames qlikshift.db* inside a deprecated QLIKSHIFT_DATA_DIR fallback dir", () => {
    const dataDir = join(tmpRoot, "old-env-choice");
    seedLegacyDir(dataDir);
    vi.stubEnv("QLIKSHIFT_DATA_DIR", dataDir);

    const result = carryForwardLegacyDataDir();

    expect(result.movedDir).toBeNull();
    expect(result.renamedFiles).toContain("qlikshift.db");
    expect(existsSync(join(dataDir, "vizshift.db"))).toBe(true);
  });

  it("keeps vizshift.db when both database files exist — legacy file untouched", () => {
    const dataDir = join(tmpRoot, "operator-choice");
    seedLegacyDir(dataDir, { sidecars: false });
    writeFileSync(join(dataDir, "vizshift.db"), "post-rename-db");
    vi.stubEnv("VIZSHIFT_DATA_DIR", dataDir);

    const result = carryForwardLegacyDataDir();

    expect(result.renamedFiles).toEqual([]);
    expect(result.notices.join("\n")).toContain("vizshift.db");
    expect(readFileSync(join(dataDir, "qlikshift.db"), "utf8")).toBe("main-db-bytes");
    expect(readFileSync(join(dataDir, "vizshift.db"), "utf8")).toBe("post-rename-db");
  });

  it("refuses the whole rename set when an orphaned target sidecar exists", () => {
    const dataDir = join(tmpRoot, "operator-choice");
    seedLegacyDir(dataDir);
    // vizshift.db absent, but a stale foreign -wal is squatting on the target.
    writeFileSync(join(dataDir, "vizshift.db-wal"), "stale-foreign-wal");
    vi.stubEnv("VIZSHIFT_DATA_DIR", dataDir);

    const result = carryForwardLegacyDataDir();

    expect(result.renamedFiles).toEqual([]);
    expect(result.problems.join("\n")).toContain("vizshift.db-wal");
    // Nothing was partially renamed: the legacy set is fully intact.
    expect(existsSync(join(dataDir, "qlikshift.db"))).toBe(true);
    expect(existsSync(join(dataDir, "qlikshift.db-wal"))).toBe(true);
    expect(existsSync(join(dataDir, "qlikshift.db-shm"))).toBe(true);
    expect(existsSync(join(dataDir, "vizshift.db"))).toBe(false);
  });
});

describe("carryForwardLegacyDataDir — guards", () => {
  it("is inert when SQLITE_DB_PATH is pinned (that path predates the rename unchanged)", () => {
    seedLegacyDir(legacyDirPath());
    vi.stubEnv("SQLITE_DB_PATH", join(tmpRoot, "pinned", "app.db"));

    const result = carryForwardLegacyDataDir();

    expect(result.movedDir).toBeNull();
    expect(result.renamedFiles).toEqual([]);
    expect(existsSync(legacyDirPath())).toBe(true);
    expect(existsSync(newDirPath())).toBe(false);
  });

  it("runs once per process — later calls are no-ops until the test seam resets", () => {
    const first = carryForwardLegacyDataDir();
    expect(first.movedDir).toBeNull(); // nothing seeded yet

    // Conditions become favorable AFTER the first run: still a no-op.
    seedLegacyDir(legacyDirPath());
    const second = carryForwardLegacyDataDir();
    expect(second.movedDir).toBeNull();
    expect(existsSync(legacyDirPath())).toBe(true);

    __resetLegacyCarryForwardForTests();
    const third = carryForwardLegacyDataDir();
    expect(third.movedDir).not.toBeNull();
    expect(existsSync(legacyDirPath())).toBe(false);
  });
});
