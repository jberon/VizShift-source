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
  AD_DOMAIN_KEY,
  loadAdDomainConfig,
  loadAdDomainMeta,
  saveAdDomainConfig,
  clearAdDomainConfig,
  validateAdDomainConfig,
} from "./adDomainSettings";
import { DEFAULT_AD_DOMAIN_CONFIG } from "./sectionAccessTranslator";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("validateAdDomainConfig", () => {
  it("accepts a minimal valid config and uppercases defaultDomain", () => {
    const v = validateAdDomainConfig({ defaultDomain: "corp", aliasMap: {}, upnSuffix: null });
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.config.defaultDomain).toBe("CORP");
  });

  it("uppercases alias keys and values for stable lookup", () => {
    const v = validateAdDomainConfig({
      defaultDomain: "corp",
      aliasMap: { legacy: "corp" },
      upnSuffix: "corp.example",
    });
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.config.aliasMap).toEqual({ LEGACY: "CORP" });
  });

  it("rejects invalid NetBIOS names (>15 chars)", () => {
    const v = validateAdDomainConfig({ defaultDomain: "X".repeat(20), aliasMap: {}, upnSuffix: null });
    expect(v.ok).toBe(false);
  });

  it("rejects invalid UPN suffixes", () => {
    const v = validateAdDomainConfig({ defaultDomain: "OH", aliasMap: {}, upnSuffix: "not a domain!" });
    expect(v.ok).toBe(false);
  });

  it("rejects illegal characters in defaultDomain", () => {
    const v = validateAdDomainConfig({ defaultDomain: "LEGACY\\X", aliasMap: {}, upnSuffix: null });
    expect(v.ok).toBe(false);
  });
});

describe("loadAdDomainMeta", () => {
  it("returns the built-in default when nothing is saved", async () => {
    (storage.getAppSetting as any).mockResolvedValue(undefined);
    const meta = await loadAdDomainMeta();
    expect(meta.configured).toBe(false);
    expect(meta.config.defaultDomain).toBe(DEFAULT_AD_DOMAIN_CONFIG.defaultDomain);
  });

  it("decrypts and returns a saved config as configured:true", async () => {
    const cfg = { defaultDomain: "CORP", aliasMap: { LEGACY: "CORP" }, upnSuffix: "corp.example" };
    (storage.getAppSetting as any).mockResolvedValue({
      key: AD_DOMAIN_KEY,
      value: encryptSecret(JSON.stringify(cfg)),
      updatedAt: new Date("2026-05-09T00:00:00Z"),
      updatedBy: "admin-1",
    });
    const meta = await loadAdDomainMeta();
    expect(meta.configured).toBe(true);
    expect(meta.config.aliasMap).toEqual({ LEGACY: "CORP" });
    expect(meta.updatedBy).toBe("admin-1");
  });

  it("falls back to default when stored payload fails to parse", async () => {
    (storage.getAppSetting as any).mockResolvedValue({
      key: AD_DOMAIN_KEY,
      value: encryptSecret(JSON.stringify({ garbage: true })),
      updatedAt: new Date(),
      updatedBy: null,
    });
    const meta = await loadAdDomainMeta();
    expect(meta.configured).toBe(false);
    expect(meta.config.defaultDomain).toBe(DEFAULT_AD_DOMAIN_CONFIG.defaultDomain);
  });

  it("falls back to default when decryption throws", async () => {
    (storage.getAppSetting as any).mockResolvedValue({
      key: AD_DOMAIN_KEY,
      value: "not-a-valid-ciphertext",
      updatedAt: new Date(),
      updatedBy: null,
    });
    const meta = await loadAdDomainMeta();
    expect(meta.configured).toBe(false);
  });
});

describe("loadAdDomainConfig + save + clear", () => {
  it("loadAdDomainConfig returns just the config", async () => {
    (storage.getAppSetting as any).mockResolvedValue(undefined);
    const cfg = await loadAdDomainConfig();
    expect(cfg.defaultDomain).toBe(DEFAULT_AD_DOMAIN_CONFIG.defaultDomain);
  });

  it("save encrypts and writes via setAppSetting", async () => {
    const cfg = { defaultDomain: "TENANT2", aliasMap: {}, upnSuffix: "tenant2.com" };
    await saveAdDomainConfig(cfg, "admin-2");
    expect(storage.setAppSetting).toHaveBeenCalledTimes(1);
    const [key, ciphertext, who] = (storage.setAppSetting as any).mock.calls[0];
    expect(key).toBe(AD_DOMAIN_KEY);
    expect(who).toBe("admin-2");
    expect(ciphertext).not.toContain("TENANT2");
  });

  it("clear delegates to deleteAppSetting", async () => {
    await clearAdDomainConfig();
    expect(storage.deleteAppSetting).toHaveBeenCalledWith(AD_DOMAIN_KEY);
  });
});
