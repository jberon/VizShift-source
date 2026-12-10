import { describe, it, expect, afterEach, vi } from "vitest";
import { join } from "node:path";
import { homedir } from "node:os";
import {
  legacyDataDirCandidate,
  resolveDataDir,
  __resetDataDirWarningsForTests,
} from "./dataDir";

/**
 * Locks in the per-OS data-directory contract for local installs:
 * VIZSHIFT_DATA_DIR always wins; the pre-rename QLIKSHIFT_DATA_DIR is a
 * deprecated fallback (one boot warning); dev stays project-local;
 * production uses the platform-conventional per-user app data directory.
 * legacyDataDirCandidate() names the pre-rename per-OS dir for the
 * boot-time carry-over — and nothing else.
 */
const realPlatform = process.platform;

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, "platform", { value: platform });
}

afterEach(() => {
  setPlatform(realPlatform);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  __resetDataDirWarningsForTests();
});

describe("resolveDataDir", () => {
  it("VIZSHIFT_DATA_DIR always wins, trimmed", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "  /srv/vizshift-data  ");
    vi.stubEnv("NODE_ENV", "production");
    expect(resolveDataDir()).toBe("/srv/vizshift-data");
  });

  it("development default is project-local .data/", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "");
    vi.stubEnv("QLIKSHIFT_DATA_DIR", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(resolveDataDir()).toBe(join(process.cwd(), ".data"));
  });

  it("production Windows uses %APPDATA%\\VizShift", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "");
    vi.stubEnv("QLIKSHIFT_DATA_DIR", "");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APPDATA", "C:\\Users\\ana\\AppData\\Roaming");
    setPlatform("win32");
    expect(resolveDataDir()).toBe(join("C:\\Users\\ana\\AppData\\Roaming", "VizShift"));
  });

  it("production macOS uses ~/Library/Application Support/VizShift", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "");
    vi.stubEnv("QLIKSHIFT_DATA_DIR", "");
    vi.stubEnv("NODE_ENV", "production");
    setPlatform("darwin");
    expect(resolveDataDir()).toBe(
      join(homedir(), "Library", "Application Support", "VizShift"),
    );
  });

  it("production Linux honors XDG_DATA_HOME", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "");
    vi.stubEnv("QLIKSHIFT_DATA_DIR", "");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("XDG_DATA_HOME", "/home/ana/.local/custom");
    setPlatform("linux");
    expect(resolveDataDir()).toBe(join("/home/ana/.local/custom", "vizshift"));
  });

  it("production Linux falls back to ~/.local/share/vizshift", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "");
    vi.stubEnv("QLIKSHIFT_DATA_DIR", "");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("XDG_DATA_HOME", "");
    setPlatform("linux");
    expect(resolveDataDir()).toBe(join(homedir(), ".local", "share", "vizshift"));
  });

  it("QLIKSHIFT_DATA_DIR is honored as a deprecated fallback, trimmed, with ONE warning", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "");
    vi.stubEnv("QLIKSHIFT_DATA_DIR", "  /srv/qlikshift-data  ");
    vi.stubEnv("NODE_ENV", "production");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(resolveDataDir()).toBe("/srv/qlikshift-data");
    expect(resolveDataDir()).toBe("/srv/qlikshift-data");
    const deprecationLines = warn.mock.calls.filter((c) =>
      String(c[0]).includes("QLIKSHIFT_DATA_DIR is deprecated"),
    );
    expect(deprecationLines).toHaveLength(1);
  });

  it("VIZSHIFT_DATA_DIR beats QLIKSHIFT_DATA_DIR, silently", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "/srv/new-home");
    vi.stubEnv("QLIKSHIFT_DATA_DIR", "/srv/old-home");
    vi.stubEnv("NODE_ENV", "production");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(resolveDataDir()).toBe("/srv/new-home");
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("legacyDataDirCandidate", () => {
  it("is null in development — the dev .data/ dir kept its name across the rename", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "");
    vi.stubEnv("QLIKSHIFT_DATA_DIR", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(legacyDataDirCandidate()).toBeNull();
  });

  it("is null when VIZSHIFT_DATA_DIR is set (explicit dirs kept their paths)", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "/srv/vizshift-data");
    vi.stubEnv("QLIKSHIFT_DATA_DIR", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(legacyDataDirCandidate()).toBeNull();
  });

  it("is null when QLIKSHIFT_DATA_DIR is set (that dir IS the data dir)", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "");
    vi.stubEnv("QLIKSHIFT_DATA_DIR", "/srv/old-home");
    vi.stubEnv("NODE_ENV", "production");
    expect(legacyDataDirCandidate()).toBeNull();
  });

  it("names the per-OS QlikShift dir in production (Windows)", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "");
    vi.stubEnv("QLIKSHIFT_DATA_DIR", "");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APPDATA", "C:\\Users\\ana\\AppData\\Roaming");
    setPlatform("win32");
    expect(legacyDataDirCandidate()).toBe(
      join("C:\\Users\\ana\\AppData\\Roaming", "QlikShift"),
    );
  });

  it("names the per-OS QlikShift dir in production (macOS)", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "");
    vi.stubEnv("QLIKSHIFT_DATA_DIR", "");
    vi.stubEnv("NODE_ENV", "production");
    setPlatform("darwin");
    expect(legacyDataDirCandidate()).toBe(
      join(homedir(), "Library", "Application Support", "QlikShift"),
    );
  });

  it("names the per-OS qlikshift dir in production (Linux, XDG)", () => {
    vi.stubEnv("VIZSHIFT_DATA_DIR", "");
    vi.stubEnv("QLIKSHIFT_DATA_DIR", "");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("XDG_DATA_HOME", "/home/ana/.local/custom");
    setPlatform("linux");
    expect(legacyDataDirCandidate()).toBe(join("/home/ana/.local/custom", "qlikshift"));
  });
});
