import { describe, it, expect, beforeEach, vi } from "vitest";

// Hoisted in-memory fake for `app_settings`.
const store = new Map<string, { value: string; updatedAt: Date; updatedBy: string | null }>();

vi.mock("../../storage", () => ({
  storage: {
    getAppSetting: async (k: string) => store.get(k) ?? null,
    setAppSetting: async (k: string, v: string, by: string | null) => {
      store.set(k, { value: v, updatedAt: new Date(), updatedBy: by });
    },
    deleteAppSetting: async (k: string) => {
      store.delete(k);
    },
  },
}));

import {
  loadIncrementalRefreshDefaults,
  saveIncrementalRefreshDefaults,
  clearIncrementalRefreshDefaults,
  DEFAULT_POLICY,
  incrementalRefreshDefaultsSchema,
} from "../incrementalRefreshSettings";

describe("Task #132 — incremental refresh defaults", () => {
  beforeEach(() => store.clear());

  it("returns DEFAULT_POLICY when nothing is saved", async () => {
    const meta = await loadIncrementalRefreshDefaults();
    expect(meta.configured).toBe(false);
    expect(meta.policy).toEqual(DEFAULT_POLICY);
  });

  it("round-trips a saved policy (encrypted at rest)", async () => {
    await saveIncrementalRefreshDefaults({ historyYears: 7, incrementalDays: 14 }, "user-1");
    const row = store.get("incrementalRefresh.defaultPolicy");
    expect(row).toBeDefined();
    // Encrypted (AES-256-GCM via secretCrypto): NOT plain JSON
    expect(row!.value).not.toContain("historyYears");
    const meta = await loadIncrementalRefreshDefaults();
    expect(meta.configured).toBe(true);
    expect(meta.policy).toEqual({ historyYears: 7, incrementalDays: 14 });
    expect(meta.updatedBy).toBe("user-1");
  });

  it("falls back to DEFAULT_POLICY on corrupt stored payload", async () => {
    store.set("incrementalRefresh.defaultPolicy", {
      value: "not-encrypted-garbage",
      updatedAt: new Date(),
      updatedBy: null,
    });
    const meta = await loadIncrementalRefreshDefaults();
    expect(meta.configured).toBe(false);
    expect(meta.policy).toEqual(DEFAULT_POLICY);
  });

  it("rejects out-of-range values via the zod schema", () => {
    expect(() =>
      incrementalRefreshDefaultsSchema.parse({ historyYears: 0, incrementalDays: 7 }),
    ).toThrow();
    expect(() =>
      incrementalRefreshDefaultsSchema.parse({ historyYears: 5, incrementalDays: 99999 }),
    ).toThrow();
  });

  it("clearIncrementalRefreshDefaults removes the stored row", async () => {
    await saveIncrementalRefreshDefaults({ historyYears: 3, incrementalDays: 10 }, null);
    await clearIncrementalRefreshDefaults();
    expect(store.has("incrementalRefresh.defaultPolicy")).toBe(false);
  });
});
