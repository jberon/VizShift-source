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
  validateThemePayload,
  themePartFilename,
  themePartPath,
  loadBrandingTheme,
  loadBrandingThemeMeta,
  saveBrandingTheme,
  clearBrandingTheme,
  buildThemePreview,
  BRANDING_THEME_KEY,
} from "./brandingTheme";

describe("brandingTheme — validateThemePayload", () => {
  it("rejects null/array/non-object", () => {
    expect(validateThemePayload(null).ok).toBe(false);
    expect(validateThemePayload([]).ok).toBe(false);
    expect(validateThemePayload("x").ok).toBe(false);
  });

  it("requires non-empty name", () => {
    expect(validateThemePayload({}).ok).toBe(false);
    expect(validateThemePayload({ name: "  " }).ok).toBe(false);
  });

  it("rejects names > 80 chars", () => {
    const r = validateThemePayload({ name: "a".repeat(81) });
    expect(r.ok).toBe(false);
  });

  it("rejects payloads > 256 KB", () => {
    const huge = { name: "X", blob: "z".repeat(260 * 1024) };
    const r = validateThemePayload(huge);
    expect(r.ok).toBe(false);
  });

  it("trims name and normalizes the JSON", () => {
    const r = validateThemePayload({ name: "  ExampleHealth  ", dataColors: ["#003B71"] });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.theme.name).toBe("ExampleHealth");
      expect(r.theme.json.name).toBe("ExampleHealth");
    }
  });
});

describe("brandingTheme — themePartFilename / Path", () => {
  it("strips reserved chars and lowers to safe", () => {
    expect(themePartFilename("Example Health/2025!")).toBe("Example_Health_2025.json");
  });
  it("falls back when name normalizes to empty", () => {
    expect(themePartFilename("///")).toBe("Enterprise.json");
  });
  it("path lives under SharedResources", () => {
    expect(themePartPath("X")).toBe("Report/StaticResources/SharedResources/BaseThemes/X.json");
  });
});

describe("brandingTheme — buildThemePreview", () => {
  it("filters dataColors to valid hex and caps at 12", () => {
    const colors = Array.from({ length: 20 }, (_, i) => `#0033${(i % 10)}${(i % 10)}`);
    const p = buildThemePreview({ dataColors: [...colors, "not-a-color", 42] });
    expect(p.dataColors.length).toBe(12);
    expect(p.dataColors.every((c) => c.startsWith("#"))).toBe(true);
  });

  it("returns null background/foreground when missing or invalid", () => {
    expect(buildThemePreview({}).background).toBeNull();
    expect(buildThemePreview({ background: "blueish" }).background).toBeNull();
    expect(buildThemePreview({ background: "#003B71" }).background).toBe("#003B71");
  });

  it("accepts valid hex with alpha or short form", () => {
    expect(buildThemePreview({ foreground: "#FFF" }).foreground).toBe("#FFF");
    expect(buildThemePreview({ foreground: "#003B71AA" }).foreground).toBe("#003B71AA");
  });
});

describe("brandingTheme — storage round-trip", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SESSION_SECRET = "a".repeat(32);
  });

  it("loadBrandingTheme returns null when nothing stored", async () => {
    (storage.getAppSetting as any).mockResolvedValue(undefined);
    expect(await loadBrandingTheme()).toBeNull();
  });

  it("loadBrandingTheme decrypts and validates", async () => {
    const json = { name: "OH", dataColors: ["#003B71"] };
    (storage.getAppSetting as any).mockResolvedValue({
      key: BRANDING_THEME_KEY,
      value: encryptSecret(JSON.stringify(json)),
      updatedAt: new Date("2026-05-09T00:00:00Z"),
      updatedBy: "admin1",
    });
    const t = await loadBrandingTheme();
    expect(t?.name).toBe("OH");
  });

  it("loadBrandingTheme returns null for tampered payload (fails closed)", async () => {
    (storage.getAppSetting as any).mockResolvedValue({
      key: BRANDING_THEME_KEY,
      value: "not-an-encrypted-blob",
      updatedAt: null,
      updatedBy: null,
    });
    expect(await loadBrandingTheme()).toBeNull();
  });

  it("loadBrandingThemeMeta surfaces decrypt errors to admin UI", async () => {
    (storage.getAppSetting as any).mockResolvedValue({
      key: BRANDING_THEME_KEY,
      value: "garbage",
      updatedAt: null,
      updatedBy: null,
    });
    const meta = await loadBrandingThemeMeta();
    expect(meta).toMatchObject({ configured: false });
    expect((meta as any).error).toMatch(/decrypt/i);
  });

  it("loadBrandingThemeMeta returns full meta + preview on success", async () => {
    const json = { name: "OH", dataColors: ["#003B71", "#5BBF21"], background: "#FFFFFF" };
    const blob = encryptSecret(JSON.stringify(json));
    (storage.getAppSetting as any).mockResolvedValue({
      key: BRANDING_THEME_KEY,
      value: blob,
      updatedAt: new Date("2026-05-09T00:00:00Z"),
      updatedBy: "admin1",
    });
    const meta = await loadBrandingThemeMeta();
    expect(meta).toMatchObject({
      configured: true,
      name: "OH",
      updatedBy: "admin1",
      preview: { dataColors: ["#003B71", "#5BBF21"], background: "#FFFFFF", foreground: null },
    });
  });

  it("saveBrandingTheme encrypts before persisting", async () => {
    // Use a plaintext marker that cannot collide with a 2-char base64 substring
    // by chance. The previous assertion checked for "OH" in the ciphertext, but
    // base64 of GCM ciphertext + IV + tag spans the full 64-char alphabet, so
    // any 2-char ASCII substring has a ~1/4096 chance of appearing by coincidence
    // (the test failed in real CI when "OH" landed inside "pzOH"). Use a marker
    // long enough to make a chance collision astronomically unlikely while still
    // proving plaintext is not being persisted verbatim.
    const PLAINTEXT_MARKER = "ORG_BRANDING_PLAINTEXT_MARKER_DO_NOT_PERSIST";
    await saveBrandingTheme(
      { name: PLAINTEXT_MARKER, json: { name: PLAINTEXT_MARKER } },
      "admin1",
    );
    const call = (storage.setAppSetting as any).mock.calls[0];
    expect(call[0]).toBe(BRANDING_THEME_KEY);
    expect(call[1]).not.toContain(PLAINTEXT_MARKER);
    expect(call[2]).toBe("admin1");
  });

  it("clearBrandingTheme deletes the row", async () => {
    await clearBrandingTheme();
    expect(storage.deleteAppSetting).toHaveBeenCalledWith(BRANDING_THEME_KEY);
  });
});
