import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../storage", () => ({
  storage: {
    getAppSetting: vi.fn(),
    setAppSetting: vi.fn(),
    deleteAppSetting: vi.fn(),
  },
}));

import { storage } from "../storage";
import { encryptSecret } from "./secretCrypto";
import {
  loadMeasureNamingConfig,
  loadMeasureNamingMeta,
  saveMeasureNamingConfig,
  clearMeasureNamingConfig,
  MEASURE_NAMING_KEY,
} from "./measureNamingSettings";
import {
  DEFAULT_MEASURE_NAMING_CONVENTION,
  DEFAULT_CONVENTION_VERSION,
} from "./measureNamingConvention";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("measureNamingSettings", () => {
  it("returns the default convention when nothing is saved", async () => {
    (storage.getAppSetting as any).mockResolvedValue(undefined);
    const meta = await loadMeasureNamingMeta();
    expect(meta.configured).toBe(false);
    expect(meta.version).toBe(DEFAULT_CONVENTION_VERSION);
    expect(meta.config.pattern).toBe(DEFAULT_MEASURE_NAMING_CONVENTION.pattern);
  });

  it("decrypts and returns a saved convention as configured:true", async () => {
    const cfg = { ...DEFAULT_MEASURE_NAMING_CONVENTION, prefix: "PRE_" };
    (storage.getAppSetting as any).mockResolvedValue({
      key: MEASURE_NAMING_KEY,
      value: encryptSecret(JSON.stringify(cfg)),
      updatedAt: new Date("2026-05-09T00:00:00Z"),
      updatedBy: "admin-1",
    });
    const meta = await loadMeasureNamingMeta();
    expect(meta.configured).toBe(true);
    expect(meta.version).toBe("custom");
    expect(meta.config.prefix).toBe("PRE_");
    expect(meta.updatedBy).toBe("admin-1");
  });

  it("falls back to default when stored payload fails to parse", async () => {
    (storage.getAppSetting as any).mockResolvedValue({
      key: MEASURE_NAMING_KEY,
      value: encryptSecret(JSON.stringify({ pattern: 123 })), // invalid type
      updatedAt: new Date(),
      updatedBy: null,
    });
    const meta = await loadMeasureNamingMeta();
    expect(meta.configured).toBe(false);
    expect(meta.config.pattern).toBe(DEFAULT_MEASURE_NAMING_CONVENTION.pattern);
  });

  it("falls back to default when decryption throws", async () => {
    (storage.getAppSetting as any).mockResolvedValue({
      key: MEASURE_NAMING_KEY,
      value: "not-a-valid-ciphertext",
      updatedAt: new Date(),
      updatedBy: null,
    });
    const meta = await loadMeasureNamingMeta();
    expect(meta.configured).toBe(false);
  });

  it("loadMeasureNamingConfig returns just the config", async () => {
    (storage.getAppSetting as any).mockResolvedValue(undefined);
    const cfg = await loadMeasureNamingConfig();
    expect(cfg.pattern).toBe(DEFAULT_MEASURE_NAMING_CONVENTION.pattern);
  });

  it("save encrypts the payload and writes via setAppSetting", async () => {
    const cfg = { ...DEFAULT_MEASURE_NAMING_CONVENTION, suffix: "_X" };
    await saveMeasureNamingConfig(cfg, "admin-2");
    expect(storage.setAppSetting).toHaveBeenCalledTimes(1);
    const [key, ciphertext, who] = (storage.setAppSetting as any).mock.calls[0];
    expect(key).toBe(MEASURE_NAMING_KEY);
    expect(who).toBe("admin-2");
    // Encrypted payload should NOT contain the cleartext suffix
    expect(ciphertext).not.toContain("_X");
  });

  it("clear delegates to deleteAppSetting", async () => {
    await clearMeasureNamingConfig();
    expect(storage.deleteAppSetting).toHaveBeenCalledWith(MEASURE_NAMING_KEY);
  });
});
