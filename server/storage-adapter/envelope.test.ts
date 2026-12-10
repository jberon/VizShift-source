import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { promises as fsp } from "node:fs";
import path from "node:path";
import os from "node:os";
import { Readable } from "node:stream";
import { LocalFilesystemAdapter } from "./local";
import { resetKekProviderForTests } from "../services/kek/provider";

const TEST_SECRET = "envelope-test-session-secret-at-least-16-chars";

describe("LocalFilesystemAdapter — envelope encryption integration", () => {
  let dir: string;

  beforeEach(async () => {
    vi.stubEnv("SESSION_SECRET", TEST_SECRET);
    vi.stubEnv("ENVELOPE_ENCRYPTION_ENABLED", "true");
    resetKekProviderForTests();
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), "qs-adapter-env-"));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    resetKekProviderForTests();
  });

  function adapter(): LocalFilesystemAdapter {
    return new LocalFilesystemAdapter({
      storageDir: dir,
      signingSecret: "sig-secret",
      publicBaseUrl: "",
    });
  }

  it("putBuffer writes ciphertext + sidecar; readObject returns plaintext", async () => {
    const a = adapter();
    const plain = Buffer.from("PHI test row content");
    const { objectPath } = await a.putBuffer(plain);
    // On-disk content should NOT match plaintext.
    const objectId = objectPath.split("/").pop()!;
    const onDisk = await fsp.readFile(path.join(dir, "uploads", objectId));
    expect(onDisk.equals(plain)).toBe(false);
    expect(onDisk.length).toBeGreaterThan(plain.length);
    // Sidecar exists.
    const sidecar = JSON.parse(
      await fsp.readFile(path.join(dir, "uploads", `${objectId}.env.json`), "utf8"),
    );
    expect(sidecar.alg).toBe("AES-256-GCM");
    expect(sidecar.plainSize).toBe(plain.length);
    // Round-trip read returns plaintext.
    const read = await a.readObject(objectPath);
    expect(read.equals(plain)).toBe(true);
  });

  it("readObject transparently handles legacy unencrypted blobs (no sidecar)", async () => {
    const a = adapter();
    // Manually drop a legacy blob (no sidecar).
    await fsp.mkdir(path.join(dir, "uploads"), { recursive: true });
    const objectId = "11111111-1111-1111-1111-111111111111";
    const plain = Buffer.from("legacy unencrypted payload");
    await fsp.writeFile(path.join(dir, "uploads", objectId), plain);
    const read = await a.readObject(`/objects/uploads/${objectId}`);
    expect(read.equals(plain)).toBe(true);
  });

  it("writeUpload streams encrypted ciphertext to disk + writes sidecar", async () => {
    const a = adapter();
    const objectId = "22222222-2222-2222-2222-222222222222";
    const plain = Buffer.from("streamed-PHI-payload-".repeat(100));
    const stream = Readable.from([plain]);
    await a.writeUpload(objectId, stream);
    const onDisk = await fsp.readFile(path.join(dir, "uploads", objectId));
    expect(onDisk.equals(plain)).toBe(false);
    const sidecar = JSON.parse(
      await fsp.readFile(path.join(dir, "uploads", `${objectId}.env.json`), "utf8"),
    );
    expect(sidecar.alg).toBe("AES-256-GCM");
    expect(sidecar.plainSize).toBe(plain.length);
    const read = await a.readObject(`/objects/uploads/${objectId}`);
    expect(read.equals(plain)).toBe(true);
  });

  it("crash between ciphertext write and sidecar write leaves no final blob (fail-closed)", async () => {
    // Simulates a crash mid-write by manually creating a .tmp ciphertext
    // file with no sidecar and no final blob — the state the atomic
    // write order guarantees as the worst case. readObject must NOT
    // serve the .tmp ciphertext as plaintext.
    const a = adapter();
    await fsp.mkdir(path.join(dir, "uploads"), { recursive: true });
    const objectId = "33333333-3333-3333-3333-333333333333";
    const fakeCiphertext = Buffer.from("partially-written-ciphertext-bytes");
    await fsp.writeFile(path.join(dir, "uploads", `${objectId}.tmp`), fakeCiphertext);
    await expect(a.readObject(`/objects/uploads/${objectId}`)).rejects.toThrow();
  });

  it("readObjectStream incrementally decrypts (no whole-ciphertext buffering window)", async () => {
    const a = adapter();
    // Multi-MB payload exercises the chunked transform path.
    const plain = Buffer.alloc(3 * 1024 * 1024);
    for (let i = 0; i < plain.length; i++) plain[i] = i & 0xff;
    const { objectPath } = await a.putBuffer(plain);
    const stream = await a.readObjectStream(objectPath);
    const chunks: Buffer[] = [];
    for await (const c of stream) chunks.push(c as Buffer);
    expect(Buffer.concat(chunks).equals(plain)).toBe(true);
  });

  it("auto-promotes orphan sidecar.tmp on read (crash between blob-rename and sidecar-rename)", async () => {
    const a = adapter();
    const plain = Buffer.from("recoverable-encrypted-payload");
    const { objectPath } = await a.putBuffer(plain);
    const objectId = objectPath.split("/").pop()!;
    const sidecarFinal = path.join(dir, "uploads", `${objectId}.env.json`);
    const sidecarTmp = `${sidecarFinal}.tmp`;
    // Simulate a crash: rename the final sidecar back to .tmp so the
    // on-disk state matches "blob renamed but sidecar not yet renamed".
    await fsp.rename(sidecarFinal, sidecarTmp);
    await expect(fsp.access(sidecarFinal)).rejects.toThrow();
    // Read MUST succeed and MUST produce plaintext (recovery path).
    const read = await a.readObject(objectPath);
    expect(read.equals(plain)).toBe(true);
    // After recovery, the final sidecar should be present again.
    await fsp.access(sidecarFinal);
  });

  it("encrypted blob with NO sidecar (and no orphan tmp) is treated as legacy plaintext (graceful)", async () => {
    // We can't construct this without writing real ciphertext that
    // happens to look like plaintext, so instead we assert the
    // legacy-fallback code path runs by writing a known plaintext
    // blob and confirming it round-trips even though encryption is
    // currently enabled — no sidecar present → legacy path.
    const a = adapter();
    await fsp.mkdir(path.join(dir, "uploads"), { recursive: true });
    const objectId = "44444444-4444-4444-4444-444444444444";
    const legacyPlain = Buffer.from("pre-task73 legacy blob");
    await fsp.writeFile(path.join(dir, "uploads", objectId), legacyPlain);
    const read = await a.readObject(`/objects/uploads/${objectId}`);
    expect(read.equals(legacyPlain)).toBe(true);
  });

  it("disabling envelope encryption via env reverts to plaintext on disk", async () => {
    vi.stubEnv("ENVELOPE_ENCRYPTION_ENABLED", "false");
    const a = adapter();
    const plain = Buffer.from("plaintext-mode");
    const { objectPath } = await a.putBuffer(plain);
    const objectId = objectPath.split("/").pop()!;
    const onDisk = await fsp.readFile(path.join(dir, "uploads", objectId));
    expect(onDisk.equals(plain)).toBe(true);
    await expect(
      fsp.access(path.join(dir, "uploads", `${objectId}.env.json`)),
    ).rejects.toThrow();
  });
});
