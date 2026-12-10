import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  MAX_FUTURE_SKEW_MS,
  SESSION_ACTIVITY_STORAGE_KEY,
  SESSION_ENDED_STORAGE_KEY,
  onCrossTabSessionActivity,
  onCrossTabSessionEnded,
  publishSessionActivity,
  publishSessionEnded,
  readSessionActivity,
} from "./crossTabActivity";

/**
 * Task #298 — unit coverage for the shared-stamp parsing rules. The
 * component-level behavior (idle math, dialog dismissal, pre-logout final
 * check) is covered in SessionTimeoutWarning.test.tsx; the real two-tab
 * `storage`-event propagation is covered in e2e/session-timeout-crosstab
 * .spec.ts (jsdom cannot deliver genuine cross-tab events).
 */
describe("crossTabActivity", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("publish → read roundtrips a millisecond stamp", () => {
    publishSessionActivity(1_000_000);
    expect(readSessionActivity(1_000_500)).toBe(1_000_000);
  });

  it("read returns null when no stamp exists", () => {
    expect(readSessionActivity(Date.now())).toBeNull();
  });

  it("rejects garbage, zero, and negative stamps", () => {
    for (const raw of ["not-a-number", "", "NaN", "Infinity", "0", "-5"]) {
      window.localStorage.setItem(SESSION_ACTIVITY_STORAGE_KEY, raw);
      expect(readSessionActivity(1_000_000), `raw=${JSON.stringify(raw)}`).toBeNull();
    }
  });

  it("clamps a small-future stamp (write/read races) to now", () => {
    const now = 1_000_000;
    window.localStorage.setItem(SESSION_ACTIVITY_STORAGE_KEY, String(now + 10_000));
    expect(readSessionActivity(now)).toBe(now);
  });

  it("rejects a far-future stamp instead of clamping it (corruption must fail toward sign-out)", () => {
    const now = 1_000_000;
    window.localStorage.setItem(
      SESSION_ACTIVITY_STORAGE_KEY,
      String(now + MAX_FUTURE_SKEW_MS + 1),
    );
    expect(readSessionActivity(now)).toBeNull();
  });

  it("publish never throws when localStorage is unavailable", () => {
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("QuotaExceededError");
      });
    expect(() => publishSessionActivity(Date.now())).not.toThrow();
    setItem.mockRestore();

    const getItem = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("SecurityError");
      });
    expect(readSessionActivity(Date.now())).toBeNull();
    getItem.mockRestore();
  });

  describe("onCrossTabSessionActivity", () => {
    it("delivers valid stamps for the session key and ignores other keys / removals / garbage", () => {
      const seen: number[] = [];
      const unsubscribe = onCrossTabSessionActivity((ts) => seen.push(ts));

      const stamp = Date.now() - 1_000;
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SESSION_ACTIVITY_STORAGE_KEY,
          newValue: String(stamp),
        }),
      );
      window.dispatchEvent(
        new StorageEvent("storage", { key: "vizshift-favorites", newValue: String(Date.now()) }),
      );
      window.dispatchEvent(
        new StorageEvent("storage", { key: SESSION_ACTIVITY_STORAGE_KEY, newValue: null }),
      );
      window.dispatchEvent(
        new StorageEvent("storage", { key: SESSION_ACTIVITY_STORAGE_KEY, newValue: "junk" }),
      );
      // localStorage.clear() in another tab fires a null-key event.
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));

      expect(seen).toEqual([stamp]);
      unsubscribe();

      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SESSION_ACTIVITY_STORAGE_KEY,
          newValue: String(Date.now()),
        }),
      );
      expect(seen).toEqual([stamp]); // no deliveries after unsubscribe
    });

    it("clamps small-future stamps and drops far-future ones", () => {
      const seen: number[] = [];
      const unsubscribe = onCrossTabSessionActivity((ts) => seen.push(ts));
      const now = Date.now();

      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SESSION_ACTIVITY_STORAGE_KEY,
          newValue: String(now + MAX_FUTURE_SKEW_MS + 60_000),
        }),
      );
      expect(seen).toEqual([]);

      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SESSION_ACTIVITY_STORAGE_KEY,
          newValue: String(now + 1_000),
        }),
      );
      expect(seen).toHaveLength(1);
      // Clamped to "now at delivery" — never a future value.
      expect(seen[0]).toBeGreaterThanOrEqual(now);
      expect(seen[0]).toBeLessThanOrEqual(Date.now());
      unsubscribe();
    });

    it("never fires for session-ended events — the two keys stay distinct", () => {
      const seen: number[] = [];
      const unsubscribe = onCrossTabSessionActivity((ts) => seen.push(ts));
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SESSION_ENDED_STORAGE_KEY,
          newValue: String(Date.now()),
        }),
      );
      expect(seen).toEqual([]);
      unsubscribe();
    });
  });

  describe("session-ended broadcast (Task #531)", () => {
    it("publishes under its own DISTINCT key without touching the activity stamp", () => {
      publishSessionActivity(1_000_000);
      publishSessionEnded(2_000_000);
      expect(window.localStorage.getItem(SESSION_ENDED_STORAGE_KEY)).toBe("2000000");
      // The activity stamp is untouched — ending a session must not look
      // like activity, and vice versa.
      expect(readSessionActivity(2_000_500)).toBe(1_000_000);
    });

    it("publish never throws when localStorage is unavailable", () => {
      const setItem = vi
        .spyOn(Storage.prototype, "setItem")
        .mockImplementation(() => {
          throw new Error("QuotaExceededError");
        });
      expect(() => publishSessionEnded(Date.now())).not.toThrow();
      setItem.mockRestore();
    });

    it("delivers valid ended stamps and ignores other keys / removals / clears / garbage", () => {
      let fired = 0;
      const unsubscribe = onCrossTabSessionEnded(() => {
        fired += 1;
      });

      // Valid broadcast → fires.
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SESSION_ENDED_STORAGE_KEY,
          newValue: String(Date.now() - 250),
        }),
      );
      expect(fired).toBe(1);

      // Activity stamps, unrelated keys, key removal, whole-storage clear
      // (null key), and garbage values must all be ignored — a false
      // sign-out is exactly what this signal must never produce.
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SESSION_ACTIVITY_STORAGE_KEY,
          newValue: String(Date.now()),
        }),
      );
      window.dispatchEvent(
        new StorageEvent("storage", { key: "vizshift-favorites", newValue: "1" }),
      );
      window.dispatchEvent(
        new StorageEvent("storage", { key: SESSION_ENDED_STORAGE_KEY, newValue: null }),
      );
      window.dispatchEvent(new StorageEvent("storage", { key: null, newValue: null }));
      for (const junk of ["junk", "", "NaN", "Infinity", "0", "-5"]) {
        window.dispatchEvent(
          new StorageEvent("storage", { key: SESSION_ENDED_STORAGE_KEY, newValue: junk }),
        );
      }
      // Far-future stamps are corruption, not a real end.
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SESSION_ENDED_STORAGE_KEY,
          newValue: String(Date.now() + MAX_FUTURE_SKEW_MS + 60_000),
        }),
      );
      expect(fired).toBe(1);

      unsubscribe();
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SESSION_ENDED_STORAGE_KEY,
          newValue: String(Date.now()),
        }),
      );
      expect(fired).toBe(1); // no deliveries after unsubscribe
    });
  });
});
