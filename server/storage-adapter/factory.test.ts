import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { getStorageAdapter, resetStorageAdapterForTests } from "./index";
import { LocalFilesystemAdapter } from "./local";

describe("storage-adapter factory", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetStorageAdapterForTests();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetStorageAdapterForTests();
  });

  it("defaults to LocalFilesystemAdapter when STORAGE_DRIVER unset", () => {
    delete process.env.STORAGE_DRIVER;
    const a = getStorageAdapter();
    expect(a).toBeInstanceOf(LocalFilesystemAdapter);
    expect(a.driver).toBe("local");
  });

  it("returns LocalFilesystemAdapter when STORAGE_DRIVER=local", () => {
    process.env.STORAGE_DRIVER = "local";
    expect(getStorageAdapter()).toBeInstanceOf(LocalFilesystemAdapter);
  });

  it("throws on unknown STORAGE_DRIVER value", () => {
    process.env.STORAGE_DRIVER = "azure";
    expect(() => getStorageAdapter()).toThrow(/Unknown STORAGE_DRIVER/);
  });

  it("throws helpful message when s3 driver missing config", () => {
    process.env.STORAGE_DRIVER = "s3";
    delete process.env.S3_ENDPOINT;
    expect(() => getStorageAdapter()).toThrow(/S3_ENDPOINT is required/);
  });
});
