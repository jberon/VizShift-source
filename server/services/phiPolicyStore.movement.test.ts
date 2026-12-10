/**
 * Task #493 — movement-gate policy storage. The consequential branch is
 * the FAIL-CLOSED one: a missing row means "use the default", but a row
 * that exists and cannot be read or parsed must land on block mode —
 * never silently fall back to warn-and-acknowledge.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  appSettings: new Map<string, string>(),
}));

vi.mock("../storage", () => ({
  storage: {
    getAppSetting: vi.fn(async (key: string) => {
      const value = mocks.appSettings.get(key);
      return value === undefined
        ? undefined
        : { key, value, updatedAt: new Date(), updatedBy: null };
    }),
    setAppSetting: vi.fn(async (key: string, value: string) => {
      mocks.appSettings.set(key, value);
    }),
  },
}));

vi.mock("./secretCrypto", () => ({
  encryptSecret: (plaintext: string) => `enc:${plaintext}`,
  decryptSecret: (payload: string) => {
    if (!payload.startsWith("enc:")) throw new Error("cannot decrypt");
    return payload.slice(4);
  },
}));

import {
  loadMovementPolicy,
  saveMovementPolicy,
  defaultMovementPhiPolicy,
  resetPolicyForTest,
} from "./phiPolicyStore";

const KEY = "phi.movement.policy";

beforeEach(() => {
  mocks.appSettings.clear();
  resetPolicyForTest();
});

describe("loadMovementPolicy", () => {
  it("missing row → the default (warn_and_acknowledge / admin)", async () => {
    expect(await loadMovementPolicy()).toEqual(defaultMovementPhiPolicy());
    expect(defaultMovementPhiPolicy()).toEqual({
      mode: "warn_and_acknowledge",
      ackMinRole: "admin",
    });
  });

  it("undecryptable row → BLOCK mode, fail closed", async () => {
    mocks.appSettings.set(KEY, "garbage-not-encrypted");
    expect(await loadMovementPolicy()).toEqual({ mode: "block", ackMinRole: "admin" });
  });

  it("unparsable JSON → BLOCK mode, fail closed", async () => {
    mocks.appSettings.set(KEY, "enc:{not json");
    expect(await loadMovementPolicy()).toEqual({ mode: "block", ackMinRole: "admin" });
  });

  it("unrecognized shape → BLOCK mode, fail closed", async () => {
    mocks.appSettings.set(KEY, `enc:${JSON.stringify({ mode: "maybe", ackMinRole: "root" })}`);
    expect(await loadMovementPolicy()).toEqual({ mode: "block", ackMinRole: "admin" });
  });

  it("save → load round-trips and invalidates the cache", async () => {
    expect((await loadMovementPolicy()).mode).toBe("warn_and_acknowledge"); // primes cache
    await saveMovementPolicy({ mode: "block", ackMinRole: "analyst" }, "u-1");
    expect(await loadMovementPolicy()).toEqual({ mode: "block", ackMinRole: "analyst" });
    // Stored encrypted, not plaintext.
    expect(mocks.appSettings.get(KEY)!.startsWith("enc:")).toBe(true);
  });
});

describe("fresh reads (multi-replica correctness)", () => {
  it("loadMovementPolicy({ fresh: true }) bypasses the cache so another replica's edit wins", async () => {
    mocks.appSettings.set(
      KEY,
      `enc:${JSON.stringify({ mode: "warn_and_acknowledge", ackMinRole: "admin" })}`,
    );
    expect((await loadMovementPolicy()).mode).toBe("warn_and_acknowledge");
    // Another replica writes block — this process gets no invalidate().
    mocks.appSettings.set(KEY, `enc:${JSON.stringify({ mode: "block", ackMinRole: "admin" })}`);
    // Cached read still serves the stale value (display paths tolerate this)…
    expect((await loadMovementPolicy()).mode).toBe("warn_and_acknowledge");
    // …but a decision-path read goes to storage.
    expect((await loadMovementPolicy({ fresh: true })).mode).toBe("block");
  });
});
