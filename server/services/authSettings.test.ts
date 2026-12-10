import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../storage", () => ({
  storage: {
    getAppSetting: vi.fn(),
    setAppSetting: vi.fn(),
  },
}));

const ssoState = vi.hoisted(() => ({ oidc: false, saml: false }));
vi.mock("../auth/oidc", () => ({ isOidcReady: () => ssoState.oidc }));
vi.mock("../auth/saml", () => ({ isSamlReady: () => ssoState.saml }));

import { storage } from "../storage";
import { encryptSecret } from "./secretCrypto";
import {
  AUTH_SETTINGS_KEY,
  localAuthEnvOverride,
  loadAuthSettingsMeta,
  saveAuthSettings,
  isLocalLoginEnabled,
} from "./authSettings";

const origEnv = { ...process.env };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.SESSION_SECRET = "a".repeat(32);
  delete process.env.LOCAL_AUTH_ENABLED;
  ssoState.oidc = false;
  ssoState.saml = false;
  vi.mocked(storage.getAppSetting).mockResolvedValue(undefined);
});

afterEach(() => {
  process.env = { ...origEnv };
});

function storedRow(value: unknown) {
  return {
    key: AUTH_SETTINGS_KEY,
    value: encryptSecret(JSON.stringify(value)),
    updatedAt: new Date("2026-07-09T00:00:00Z"),
    updatedBy: "11111111-2222-3333-4444-555555555555",
  };
}

describe("localAuthEnvOverride", () => {
  it("returns null when unset", () => {
    expect(localAuthEnvOverride()).toBeNull();
  });

  it.each([["true"], ["1"], ["yes"], ["TRUE"]])("'%s' → enabled", (v) => {
    process.env.LOCAL_AUTH_ENABLED = v;
    expect(localAuthEnvOverride()).toBe("enabled");
  });

  it.each([["false"], ["0"], ["no"], ["FALSE"]])("'%s' → disabled", (v) => {
    process.env.LOCAL_AUTH_ENABLED = v;
    expect(localAuthEnvOverride()).toBe("disabled");
  });

  it("ignores unrecognized values (no override)", () => {
    process.env.LOCAL_AUTH_ENABLED = "maybe";
    expect(localAuthEnvOverride()).toBeNull();
  });
});

describe("loadAuthSettingsMeta", () => {
  it("returns the enabled default when no row exists", async () => {
    const meta = await loadAuthSettingsMeta();
    expect(meta).toEqual({
      settings: { localLoginDisabled: false },
      updatedAt: null,
      updatedBy: null,
    });
  });

  it("round-trips a stored setting", async () => {
    vi.mocked(storage.getAppSetting).mockResolvedValue(storedRow({ localLoginDisabled: true }));
    const meta = await loadAuthSettingsMeta();
    expect(meta.settings.localLoginDisabled).toBe(true);
    expect(meta.updatedBy).toBe("11111111-2222-3333-4444-555555555555");
  });

  it("falls back to enabled on an undecryptable blob", async () => {
    vi.mocked(storage.getAppSetting).mockResolvedValue({
      key: AUTH_SETTINGS_KEY,
      value: "garbage-not-encrypted",
      updatedAt: new Date(),
      updatedBy: null,
    });
    const meta = await loadAuthSettingsMeta();
    expect(meta.settings.localLoginDisabled).toBe(false);
  });

  it("falls back to enabled on a schema-invalid payload", async () => {
    vi.mocked(storage.getAppSetting).mockResolvedValue(storedRow({ wrongKey: 1 }));
    const meta = await loadAuthSettingsMeta();
    expect(meta.settings.localLoginDisabled).toBe(false);
  });
});

describe("saveAuthSettings", () => {
  it("persists a GUID updatedBy as-is", async () => {
    await saveAuthSettings(
      { localLoginDisabled: true },
      "11111111-2222-3333-4444-555555555555",
    );
    expect(storage.setAppSetting).toHaveBeenCalledWith(
      AUTH_SETTINGS_KEY,
      expect.any(String),
      "11111111-2222-3333-4444-555555555555",
    );
  });

  it("nulls out non-GUID principals (app_settings.updated_by is UNIQUEIDENTIFIER)", async () => {
    await saveAuthSettings({ localLoginDisabled: false }, "anonymous");
    expect(storage.setAppSetting).toHaveBeenCalledWith(
      AUTH_SETTINGS_KEY,
      expect.any(String),
      null,
    );
  });
});

describe("isLocalLoginEnabled", () => {
  it("defaults to enabled with no stored setting", async () => {
    await expect(isLocalLoginEnabled()).resolves.toBe(true);
  });

  it("break-glass env override forces enabled without consulting the DB", async () => {
    process.env.LOCAL_AUTH_ENABLED = "true";
    vi.mocked(storage.getAppSetting).mockRejectedValue(new Error("must not be called"));
    await expect(isLocalLoginEnabled()).resolves.toBe(true);
    expect(storage.getAppSetting).not.toHaveBeenCalled();
  });

  it("DB-disabled + SSO ready → disabled", async () => {
    ssoState.oidc = true;
    vi.mocked(storage.getAppSetting).mockResolvedValue(storedRow({ localLoginDisabled: true }));
    await expect(isLocalLoginEnabled()).resolves.toBe(false);
  });

  it("DB-disabled but NO SSO ready → force-enabled (no-lockout fail-safe)", async () => {
    vi.mocked(storage.getAppSetting).mockResolvedValue(storedRow({ localLoginDisabled: true }));
    await expect(isLocalLoginEnabled()).resolves.toBe(true);
  });

  it("env-disabled + SSO ready → disabled", async () => {
    process.env.LOCAL_AUTH_ENABLED = "false";
    ssoState.saml = true;
    await expect(isLocalLoginEnabled()).resolves.toBe(false);
  });

  it("env-disabled but NO SSO ready → force-enabled (fail-safe beats env)", async () => {
    process.env.LOCAL_AUTH_ENABLED = "false";
    await expect(isLocalLoginEnabled()).resolves.toBe(true);
  });

  it("fails OPEN (enabled) when the settings read throws", async () => {
    ssoState.oidc = true;
    vi.mocked(storage.getAppSetting).mockRejectedValue(new Error("db down"));
    await expect(isLocalLoginEnabled()).resolves.toBe(true);
  });
});
