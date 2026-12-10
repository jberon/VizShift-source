import { describe, it, expect, beforeEach } from "vitest";
import { randomBytes } from "node:crypto";
import {
  encryptBuffer,
  decryptBuffer,
  createStreamingEncryptor,
  isEnvelopeMetadata,
  ENVELOPE_CONSTANTS,
  envelopeEncryptionEnabled,
} from "./envelopeCrypto";
import { LocalKekProvider, resetKekProviderForTests } from "./kek/provider";

const TEST_SECRET = "test-session-secret-at-least-16-chars-long";

function provider(version = "v1"): LocalKekProvider {
  return new LocalKekProvider({ sessionSecret: TEST_SECRET, version });
}

describe("envelopeCrypto.encryptBuffer / decryptBuffer", () => {
  beforeEach(() => resetKekProviderForTests());

  it("round-trips a small buffer", async () => {
    const p = provider();
    const plain = Buffer.from("hello world — PHI fragment", "utf8");
    const { ciphertext, metadata } = await encryptBuffer(plain, p);
    expect(ciphertext.length).toBeGreaterThan(plain.length);
    expect(metadata.alg).toBe("AES-256-GCM");
    expect(metadata.kekProvider).toBe("local");
    expect(metadata.kekVersion).toBe("v1");
    expect(metadata.plainSize).toBe(plain.length);
    const decoded = await decryptBuffer(ciphertext, metadata, p);
    expect(decoded.toString("utf8")).toBe(plain.toString("utf8"));
  });

  it("round-trips a multi-MB buffer (QVD-sized)", async () => {
    const p = provider();
    const plain = randomBytes(2 * 1024 * 1024);
    const { ciphertext, metadata } = await encryptBuffer(plain, p);
    const decoded = await decryptBuffer(ciphertext, metadata, p);
    expect(decoded.equals(plain)).toBe(true);
  });

  it("each encrypt produces a distinct ciphertext (fresh DEK + IV)", async () => {
    const p = provider();
    const plain = Buffer.from("identical input");
    const a = await encryptBuffer(plain, p);
    const b = await encryptBuffer(plain, p);
    expect(a.ciphertext.equals(b.ciphertext)).toBe(false);
    expect(a.metadata.iv).not.toBe(b.metadata.iv);
    expect(a.metadata.wrappedDek).not.toBe(b.metadata.wrappedDek);
  });

  it("rejects on auth-tag tamper (single bit flip in ciphertext body)", async () => {
    const p = provider();
    const plain = Buffer.from("must fail closed");
    const { ciphertext, metadata } = await encryptBuffer(plain, p);
    const tampered = Buffer.from(ciphertext);
    // Flip a byte in the ciphertext body (after iv+tag header).
    const bodyOffset = ENVELOPE_CONSTANTS.IV_LEN + ENVELOPE_CONSTANTS.TAG_LEN;
    tampered[bodyOffset] = tampered[bodyOffset] ^ 0xff;
    await expect(decryptBuffer(tampered, metadata, p)).rejects.toThrow();
  });

  it("rejects when sidecar IV does not match ciphertext header (swap attack)", async () => {
    const p = provider();
    const a = await encryptBuffer(Buffer.from("a"), p);
    const b = await encryptBuffer(Buffer.from("b"), p);
    // Swap a's metadata onto b's ciphertext.
    await expect(decryptBuffer(b.ciphertext, a.metadata, p)).rejects.toThrow(
      /sidecar IV\/tag does not match/,
    );
  });

  it("rejects when wrapped DEK was wrapped under a different KEK version", async () => {
    const p1 = provider("v1");
    const p2 = provider("v2");
    const { ciphertext, metadata } = await encryptBuffer(Buffer.from("rotate me"), p1);
    // Force the metadata to claim v2, but the wrappedDek was actually
    // wrapped with v1 — unwrap under v2 must fail.
    const tamperedMeta = { ...metadata, kekVersion: "v2" };
    await expect(decryptBuffer(ciphertext, tamperedMeta, p2)).rejects.toThrow();
  });

  it("rejects unsupported sidecar version", async () => {
    const p = provider();
    const { ciphertext, metadata } = await encryptBuffer(Buffer.from("x"), p);
    await expect(
      decryptBuffer(ciphertext, { ...metadata, v: 99 }, p),
    ).rejects.toThrow(/unsupported sidecar version/);
  });
});

describe("envelopeCrypto.createStreamingEncryptor", () => {
  beforeEach(() => resetKekProviderForTests());

  it("streams a buffer through and produces a decryptable file", async () => {
    const p = provider();
    const plain = randomBytes(64 * 1024);
    const { transform, metadata: metaPromise } = await createStreamingEncryptor(plain.length, p);
    const chunks: Buffer[] = [];
    transform.on("data", (c: Buffer) => chunks.push(c));
    const done = new Promise<void>((res) => transform.on("end", res));
    // Push in 4 KB chunks to exercise the transform path.
    const chunkSize = 4096;
    for (let i = 0; i < plain.length; i += chunkSize) {
      transform.write(plain.subarray(i, Math.min(i + chunkSize, plain.length)));
    }
    transform.end();
    await done;
    const meta = await metaPromise;
    expect(meta.streamLayout).toBe(true);
    const ciphertext = Buffer.concat(chunks);
    // decryptBuffer slices iv|body|tag when streamLayout=true.
    const decoded = await decryptBuffer(ciphertext, meta, p);
    expect(decoded.equals(plain)).toBe(true);
    expect(meta.plainSize).toBe(plain.length);
  });

  it("emits valid metadata even for an empty stream", async () => {
    const p = provider();
    const { transform, metadata: metaPromise } = await createStreamingEncryptor(0, p);
    transform.end();
    const chunks: Buffer[] = [];
    transform.on("data", (c: Buffer) => chunks.push(c));
    await new Promise<void>((res) => transform.on("end", res));
    const meta = await metaPromise;
    expect(meta.plainSize).toBe(0);
    expect(meta.alg).toBe("AES-256-GCM");
  });
});

describe("envelopeCrypto helpers", () => {
  it("isEnvelopeMetadata accepts valid shape", () => {
    expect(
      isEnvelopeMetadata({
        v: 1,
        alg: "AES-256-GCM",
        wrappedDek: "x",
        kekProvider: "local",
        kekVersion: "v1",
        iv: "x",
        authTag: "x",
        plainSize: 0,
        encryptedAt: "x",
      }),
    ).toBe(true);
  });
  it("isEnvelopeMetadata rejects garbage", () => {
    expect(isEnvelopeMetadata(null)).toBe(false);
    expect(isEnvelopeMetadata({})).toBe(false);
    expect(isEnvelopeMetadata({ v: "wrong" })).toBe(false);
  });
  it("envelopeEncryptionEnabled honors common truthy strings", () => {
    const before = process.env.ENVELOPE_ENCRYPTION_ENABLED;
    try {
      process.env.ENVELOPE_ENCRYPTION_ENABLED = "true";
      expect(envelopeEncryptionEnabled()).toBe(true);
      process.env.ENVELOPE_ENCRYPTION_ENABLED = "1";
      expect(envelopeEncryptionEnabled()).toBe(true);
      process.env.ENVELOPE_ENCRYPTION_ENABLED = "yes";
      expect(envelopeEncryptionEnabled()).toBe(true);
      process.env.ENVELOPE_ENCRYPTION_ENABLED = "false";
      expect(envelopeEncryptionEnabled()).toBe(false);
      delete process.env.ENVELOPE_ENCRYPTION_ENABLED;
      expect(envelopeEncryptionEnabled()).toBe(false);
    } finally {
      if (before === undefined) delete process.env.ENVELOPE_ENCRYPTION_ENABLED;
      else process.env.ENVELOPE_ENCRYPTION_ENABLED = before;
    }
  });
});
