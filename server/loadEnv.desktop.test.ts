import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadEnvFile } from "./loadEnv";

const originalCwd = process.cwd();
let fixture: string | null = null;

afterEach(() => {
  process.chdir(originalCwd);
  if (fixture) rmSync(fixture, { recursive: true, force: true });
  fixture = null;
  delete process.env.DESKTOP_DOTENV_SENTINEL;
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("packaged desktop dotenv boundary", () => {
  it("rejects an app dotenv before merging any value", async () => {
    fixture = mkdtempSync(join(tmpdir(), "vizshift-desktop-dotenv-"));
    writeFileSync(
      join(fixture, ".env"),
      "DESKTOP_DOTENV_SENTINEL=must-not-load\nSESSION_SECRET=must-not-read\n",
    );
    process.chdir(fixture);
    vi.stubEnv("VIZSHIFT_DESKTOP", "1");

    expect(() => loadEnvFile()).toThrow(
      "Refusing packaged desktop startup because an application .env file exists",
    );
    expect(process.env.DESKTOP_DOTENV_SENTINEL).toBeUndefined();
  });

  it("keeps source-install dotenv loading behavior", async () => {
    fixture = mkdtempSync(join(tmpdir(), "vizshift-source-dotenv-"));
    writeFileSync(join(fixture, ".env"), "DESKTOP_DOTENV_SENTINEL=source-value\n");
    process.chdir(fixture);
    vi.stubEnv("VIZSHIFT_DESKTOP", "");

    loadEnvFile();
    expect(process.env.DESKTOP_DOTENV_SENTINEL).toBe("source-value");
  });
});