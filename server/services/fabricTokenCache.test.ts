/**
 * Task #492 — unit tests for the polling-path token cache.
 *
 * Contracts proven here:
 *  - a cache hit serves the SAME token without minting again;
 *  - failures are never cached (a broken credential keeps failing loudly);
 *  - the key is the credential MATERIAL — re-saving a credential (any
 *    field change) misses the cache by construction;
 *  - a token within the expiry safety window is refused and re-minted;
 *  - no reported expiry → conservative fallback TTL;
 *  - clearFabricTokenCache() empties everything (route tests call it in
 *    beforeEach so cached tokens can never mask per-test mocks).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  acquire: vi.fn(),
}));

vi.mock("./fabricApi", async (importOriginal) => {
  const original = await importOriginal<typeof import("./fabricApi")>();
  return { ...original, acquireFabricApiToken: mocks.acquire };
});

import {
  getCachedFabricApiToken,
  clearFabricTokenCache,
  TOKEN_EXPIRY_SAFETY_MS,
  TOKEN_FALLBACK_TTL_MS,
} from "./fabricTokenCache";

const CRED = {
  authMode: "client_secret" as const,
  tenantId: "t1",
  clientId: "c1",
  clientSecret: "s3cret",
};

const NOW = 1_750_000_000_000;

describe("getCachedFabricApiToken", () => {
  beforeEach(() => {
    clearFabricTokenCache();
    mocks.acquire.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("mints on miss, serves from cache on hit (no second mint)", async () => {
    mocks.acquire.mockResolvedValue({
      token: "tok-1",
      expiresOnTimestamp: NOW + 60 * 60_000,
    });
    const first = await getCachedFabricApiToken(CRED, 1000);
    const second = await getCachedFabricApiToken(CRED, 1000);
    expect(first).toEqual({ token: "tok-1" });
    expect(second).toEqual({ token: "tok-1" });
    expect(mocks.acquire).toHaveBeenCalledTimes(1);
  });

  it("never caches failures — the next call tries again", async () => {
    mocks.acquire
      .mockResolvedValueOnce({ error: "AADSTS7000215: invalid client secret" })
      .mockResolvedValueOnce({ token: "tok-2", expiresOnTimestamp: NOW + 60 * 60_000 });
    const first = await getCachedFabricApiToken(CRED, 1000);
    expect("error" in first).toBe(true);
    const second = await getCachedFabricApiToken(CRED, 1000);
    expect(second).toEqual({ token: "tok-2" });
    expect(mocks.acquire).toHaveBeenCalledTimes(2);
  });

  it("keys by credential material — a re-saved secret misses the cache", async () => {
    mocks.acquire
      .mockResolvedValueOnce({ token: "old", expiresOnTimestamp: NOW + 60 * 60_000 })
      .mockResolvedValueOnce({ token: "new", expiresOnTimestamp: NOW + 60 * 60_000 });
    expect(await getCachedFabricApiToken(CRED, 1000)).toEqual({ token: "old" });
    const rotated = { ...CRED, clientSecret: "rotated" };
    expect(await getCachedFabricApiToken(rotated, 1000)).toEqual({ token: "new" });
    // The ORIGINAL material still hits its own entry.
    expect(await getCachedFabricApiToken(CRED, 1000)).toEqual({ token: "old" });
    expect(mocks.acquire).toHaveBeenCalledTimes(2);
  });

  it("refuses tokens inside the expiry safety window and re-mints", async () => {
    mocks.acquire
      .mockResolvedValueOnce({
        // Expires in LESS than the safety window — never servable.
        token: "short",
        expiresOnTimestamp: NOW + TOKEN_EXPIRY_SAFETY_MS - 1000,
      })
      .mockResolvedValueOnce({ token: "fresh", expiresOnTimestamp: NOW + 60 * 60_000 });
    expect(await getCachedFabricApiToken(CRED, 1000)).toEqual({ token: "short" });
    expect(await getCachedFabricApiToken(CRED, 1000)).toEqual({ token: "fresh" });
    expect(mocks.acquire).toHaveBeenCalledTimes(2);
  });

  it("expires a cached token as its reported expiry approaches", async () => {
    mocks.acquire
      .mockResolvedValueOnce({ token: "a", expiresOnTimestamp: NOW + 10 * 60_000 })
      .mockResolvedValueOnce({ token: "b", expiresOnTimestamp: NOW + 70 * 60_000 });
    expect(await getCachedFabricApiToken(CRED, 1000)).toEqual({ token: "a" });
    // Still comfortably before expiry-minus-safety → served.
    vi.setSystemTime(NOW + 4 * 60_000);
    expect(await getCachedFabricApiToken(CRED, 1000)).toEqual({ token: "a" });
    // Inside the safety window → re-mint.
    vi.setSystemTime(NOW + 6 * 60_000);
    expect(await getCachedFabricApiToken(CRED, 1000)).toEqual({ token: "b" });
    expect(mocks.acquire).toHaveBeenCalledTimes(2);
  });

  it("applies the conservative fallback TTL when no expiry is reported", async () => {
    mocks.acquire
      .mockResolvedValueOnce({ token: "no-expiry" })
      .mockResolvedValueOnce({ token: "reminted" });
    expect(await getCachedFabricApiToken(CRED, 1000)).toEqual({ token: "no-expiry" });
    // Before fallbackTTL - safety → served.
    vi.setSystemTime(NOW + TOKEN_FALLBACK_TTL_MS - TOKEN_EXPIRY_SAFETY_MS - 1000);
    expect(await getCachedFabricApiToken(CRED, 1000)).toEqual({ token: "no-expiry" });
    // Past it → re-mint.
    vi.setSystemTime(NOW + TOKEN_FALLBACK_TTL_MS - TOKEN_EXPIRY_SAFETY_MS + 1000);
    expect(await getCachedFabricApiToken(CRED, 1000)).toEqual({ token: "reminted" });
    expect(mocks.acquire).toHaveBeenCalledTimes(2);
  });

  it("clearFabricTokenCache forces the next call to mint", async () => {
    mocks.acquire.mockResolvedValue({ token: "t", expiresOnTimestamp: NOW + 60 * 60_000 });
    await getCachedFabricApiToken(CRED, 1000);
    clearFabricTokenCache();
    await getCachedFabricApiToken(CRED, 1000);
    expect(mocks.acquire).toHaveBeenCalledTimes(2);
  });

  it("singleflight: concurrent cold-key callers share ONE mint", async () => {
    mocks.acquire.mockResolvedValue({ token: "tok-1", expiresOnTimestamp: NOW + 60 * 60_000 });
    const [a, b, c] = await Promise.all([
      getCachedFabricApiToken(CRED, 1000),
      getCachedFabricApiToken(CRED, 1000),
      getCachedFabricApiToken(CRED, 1000),
    ]);
    expect(a).toEqual({ token: "tok-1" });
    expect(b).toEqual({ token: "tok-1" });
    expect(c).toEqual({ token: "tok-1" });
    expect(mocks.acquire).toHaveBeenCalledTimes(1);
  });

  it("singleflight failures are shared by concurrent callers but never cached", async () => {
    mocks.acquire.mockResolvedValueOnce({ error: "AADSTS7000215: invalid client secret" });
    const [a, b] = await Promise.all([
      getCachedFabricApiToken(CRED, 1000),
      getCachedFabricApiToken(CRED, 1000),
    ]);
    // Both concurrent callers see the SAME failure, one Entra round-trip.
    expect("error" in a).toBe(true);
    expect("error" in b).toBe(true);
    expect(mocks.acquire).toHaveBeenCalledTimes(1);
    // The failure was not cached — the next call mints fresh.
    mocks.acquire.mockResolvedValueOnce({ token: "tok-2", expiresOnTimestamp: NOW + 60 * 60_000 });
    expect(await getCachedFabricApiToken(CRED, 1000)).toEqual({ token: "tok-2" });
    expect(mocks.acquire).toHaveBeenCalledTimes(2);
  });
});
