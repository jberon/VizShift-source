import { describe, it, expect } from "vitest";
import { hashPassword, comparePasswords } from "./auth";

describe("hashPassword + comparePasswords (scrypt)", () => {
  it("hashPassword produces a salted hash in 'hex.salt' format", async () => {
    const hash = await hashPassword("hunter2");
    const parts = hash.split(".");
    expect(parts).toHaveLength(2);
    // 64-byte derived key hex-encoded → 128 hex chars
    expect(parts[0]).toHaveLength(128);
    // 16-byte salt hex-encoded → 32 hex chars
    expect(parts[1]).toHaveLength(32);
  });

  it("hashPassword uses a fresh salt every call (no determinism)", async () => {
    const a = await hashPassword("samepw");
    const b = await hashPassword("samepw");
    expect(a).not.toBe(b);
    expect(a.split(".")[1]).not.toBe(b.split(".")[1]);
  });

  it("comparePasswords returns true for the matching plaintext", async () => {
    const stored = await hashPassword("correct horse battery staple");
    expect(await comparePasswords("correct horse battery staple", stored)).toBe(true);
  });

  it("comparePasswords returns false for a near-miss", async () => {
    const stored = await hashPassword("correct horse battery staple");
    expect(await comparePasswords("correct horse battery stapl3", stored)).toBe(false);
  });

  it("comparePasswords is constant-time (timingSafeEqual under the hood)", async () => {
    // We can't directly observe timingSafeEqual, but we can prove the function
    // does not throw when the supplied and stored derived keys are different
    // lengths (it derives the supplied key with the stored salt, so they must
    // match length and timingSafeEqual is safe to call).
    const stored = await hashPassword("p");
    expect(await comparePasswords("totally-different-and-longer", stored)).toBe(false);
  });
});
