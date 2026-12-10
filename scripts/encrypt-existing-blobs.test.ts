import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { promises as fsp } from "node:fs";
import path from "node:path";
import os from "node:os";
import { backfillBlobs } from "./encrypt-existing-blobs";
import { resetKekProviderForTests } from "../server/services/kek/provider";

vi.mock("../server/audit/chain.js", () => ({
  appendAuditLog: vi.fn(async () => "fake-row-hash"),
}));

const TEST_SECRET = "test-session-secret-at-least-16-chars-long";

async function mkTmpStorage(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "qs-encrypt-test-"));
  await fsp.mkdir(path.join(dir, "uploads"), { recursive: true });
  return dir;
}

function uuid(): string {
  // deterministic-shape uuid placeholder; the script only matches /^[a-f0-9-]{36}$/
  return "00000000-0000-0000-0000-" + Math.random().toString(16).slice(2, 14).padEnd(12, "0");
}

describe("encrypt-existing-blobs backfill", () => {
  beforeEach(() => {
    vi.stubEnv("SESSION_SECRET", TEST_SECRET);
    resetKekProviderForTests();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    resetKekProviderForTests();
  });

  it("encrypts unencrypted blobs and skips already-encrypted ones", async () => {
    const dir = await mkTmpStorage();
    const a = uuid();
    const b = uuid();
    await fsp.writeFile(path.join(dir, "uploads", a), Buffer.from("plain-a-payload"));
    await fsp.writeFile(path.join(dir, "uploads", b), Buffer.from("plain-b-payload"));
    // pre-encrypt b by writing a fake sidecar so the backfill skips it
    await fsp.writeFile(
      path.join(dir, "uploads", `${b}.env.json`),
      JSON.stringify({
        v: 1,
        alg: "AES-256-GCM",
        wrappedDek: "x",
        kekProvider: "local",
        kekVersion: "v1",
        iv: "x",
        authTag: "x",
        plainSize: 0,
        encryptedAt: "now",
      }),
    );
    const result = await backfillBlobs({ limit: null, dryRun: false, storageDir: dir }, () => undefined);
    expect(result.scanned).toBe(2);
    expect(result.alreadyEncrypted).toBe(1);
    expect(result.encrypted).toBe(1);
    // sidecar should now exist for a
    const sidecarA = JSON.parse(await fsp.readFile(path.join(dir, "uploads", `${a}.env.json`), "utf8"));
    expect(sidecarA.alg).toBe("AES-256-GCM");
    expect(sidecarA.plainSize).toBe("plain-a-payload".length);
  });

  it("dry-run does not modify disk", async () => {
    const dir = await mkTmpStorage();
    const a = uuid();
    await fsp.writeFile(path.join(dir, "uploads", a), Buffer.from("dry-payload"));
    const result = await backfillBlobs({ limit: null, dryRun: true, storageDir: dir }, () => undefined);
    expect(result.encrypted).toBe(1);
    await expect(fsp.access(path.join(dir, "uploads", `${a}.env.json`))).rejects.toThrow();
  });

  it("respects --limit", async () => {
    const dir = await mkTmpStorage();
    for (let i = 0; i < 5; i++) {
      await fsp.writeFile(path.join(dir, "uploads", uuid()), Buffer.from(`p${i}`));
    }
    const result = await backfillBlobs({ limit: 2, dryRun: false, storageDir: dir }, () => undefined);
    expect(result.encrypted).toBe(2);
    expect(result.remainingUnencrypted).toBe(3);
  });

  it("returns gracefully when uploads dir does not exist", async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "qs-encrypt-empty-"));
    const result = await backfillBlobs({ limit: null, dryRun: false, storageDir: dir }, () => undefined);
    expect(result.scanned).toBe(0);
    expect(result.encrypted).toBe(0);
  });

  it("sweeps stale .tmp files from a prior crashed run", async () => {
    const dir = await mkTmpStorage();
    const stale = path.join(dir, "uploads", `${uuid()}.tmp`);
    await fsp.writeFile(stale, Buffer.from("partial"));
    await backfillBlobs({ limit: null, dryRun: false, storageDir: dir }, () => undefined);
    await expect(fsp.access(stale)).rejects.toThrow();
  });
});
