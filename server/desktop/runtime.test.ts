import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assertDesktopConfiguration,
  desktopPaths,
  isDesktopMode,
  isLoopbackPeer,
  readReleaseInfo,
} from "./runtime";

const originalCwd = process.cwd();
const fixtures: string[] = [];

function desktopEnv(root: string): NodeJS.ProcessEnv {
  return {
    VIZSHIFT_DESKTOP: "1",
    VIZSHIFT_DESKTOP_INSTANCE_ID: "928e3366-4b5d-4c65-97cb-d7688f164e0e",
    VIZSHIFT_DESKTOP_WORKSPACE_ID: "b61faed0-d955-41ac-a613-3ee170b13b36",
    VIZSHIFT_DATA_DIR: root,
    SQLITE_DB_PATH: join(root, "vizshift.db"),
    LOCAL_STORAGE_DIR: join(root, "storage"),
    DB_PROVIDER: "sqlite",
    HOST: "127.0.0.1",
    PORT: "5000",
    NODE_ENV: "production",
  };
}

afterEach(() => {
  process.chdir(originalCwd);
  for (const fixture of fixtures.splice(0)) rmSync(fixture, { recursive: true, force: true });
});

describe("desktop runtime boundary", () => {
  it("requires every positive desktop marker and never infers mode from sqlite", () => {
    expect(isDesktopMode({ DB_PROVIDER: "sqlite" })).toBe(false);
    const root = join(tmpdir(), "vizshift-desktop-boundary");
    expect(isDesktopMode(desktopEnv(root))).toBe(true);
    expect(isDesktopMode({ ...desktopEnv(root), HOST: "0.0.0.0" })).toBe(false);
    expect(isDesktopMode({ ...desktopEnv(root), REPLIT_DEPLOYMENT: "1" })).toBe(false);
    expect(isDesktopMode({ ...desktopEnv(root), PORTAL_ONLY: "true" })).toBe(false);
  });

  it("rejects packaged paths outside the private workspace", () => {
    const root = join(tmpdir(), "vizshift-desktop-paths");
    expect(() =>
      assertDesktopConfiguration({
        ...desktopEnv(root),
        LOCAL_STORAGE_DIR: join(tmpdir(), "unrelated-storage"),
      }),
    ).toThrow(/storage must be inside/);
    expect(desktopPaths(desktopEnv(root))).toEqual({
      data: root,
      storage: join(root, "storage"),
      backups: join(root, "backups"),
    });
  });

  it("accepts only actual loopback peers", () => {
    expect(isLoopbackPeer("127.0.0.1")).toBe(true);
    expect(isLoopbackPeer("::ffff:127.12.1.9")).toBe(true);
    expect(isLoopbackPeer("::1")).toBe(true);
    expect(isLoopbackPeer("192.168.1.4")).toBe(false);
    expect(isLoopbackPeer("::ffff:10.0.0.2")).toBe(false);
  });

  it("validates release identity and only permits package fallback in development", () => {
    const root = mkdtempSync(join(tmpdir(), "vizshift-release-"));
    fixtures.push(root);
    writeFileSync(join(root, "release.json"), JSON.stringify({
      version: "2.4.0",
      revision: "a1b2c3d",
    }));
    process.chdir(root);
    expect(readReleaseInfo({ NODE_ENV: "production" })).toEqual({
      version: "2.4.0",
      revision: "a1b2c3d",
    });
    writeFileSync(join(root, "release.json"), '{"version":"bad version","secret":"x"}');
    expect(() => readReleaseInfo({ NODE_ENV: "production" })).toThrow(
      "Invalid release manifest",
    );
    rmSync(join(root, "release.json"));
    writeFileSync(join(root, "package.json"), '{"version":"1.2.3"}');
    expect(readReleaseInfo({ NODE_ENV: "development" })).toEqual({
      version: "1.2.3",
      revision: null,
    });
    expect(() => readReleaseInfo({ NODE_ENV: "production" })).toThrow(
      /release\.json/,
    );
  });
});