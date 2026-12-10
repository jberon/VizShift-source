import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { encryptSecret, decryptSecret, maskSecret } from "./secretCrypto";

describe("secretCrypto", () => {
  const orig = process.env.SESSION_SECRET;
  beforeEach(() => {
    process.env.SESSION_SECRET = "a".repeat(32);
  });
  afterEach(() => {
    process.env.SESSION_SECRET = orig;
  });

  it("round-trips a value", () => {
    const ct = encryptSecret("sk-test-1234567890");
    expect(ct).not.toContain("sk-test");
    expect(decryptSecret(ct)).toBe("sk-test-1234567890");
  });

  it("produces a different ciphertext each call (random IV)", () => {
    const a = encryptSecret("hello");
    const b = encryptSecret("hello");
    expect(a).not.toBe(b);
    expect(decryptSecret(a)).toBe("hello");
    expect(decryptSecret(b)).toBe("hello");
  });

  it("throws on tampered ciphertext (GCM auth tag)", () => {
    const ct = encryptSecret("payload");
    const buf = Buffer.from(ct, "base64");
    buf[buf.length - 1] ^= 0xff;
    expect(() => decryptSecret(buf.toString("base64"))).toThrow();
  });

  it("derives a different key when SESSION_SECRET changes", () => {
    const ct = encryptSecret("payload");
    process.env.SESSION_SECRET = "b".repeat(32);
    expect(() => decryptSecret(ct)).toThrow();
  });

  it("refuses to encrypt without SESSION_SECRET", () => {
    delete process.env.SESSION_SECRET;
    expect(() => encryptSecret("x")).toThrow(/SESSION_SECRET/);
  });

  it("refuses a short SESSION_SECRET", () => {
    process.env.SESSION_SECRET = "short";
    expect(() => encryptSecret("x")).toThrow(/SESSION_SECRET/);
  });

  it("rejects malformed payload", () => {
    expect(() => decryptSecret("AAAA")).toThrow();
  });

  it("masks secrets for display", () => {
    expect(maskSecret("sk-1234567890ABCDEF")).toBe("••••••••CDEF");
    expect(maskSecret("short")).toContain("••••");
    expect(maskSecret("")).toBe("");
  });
});
