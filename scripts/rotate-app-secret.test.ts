/**
 * Task #416 — unit tests for the SESSION_SECRET app_settings re-wrap CLI.
 *
 * Storage + audit chain are mocked (in-memory settings map); the crypto
 * is REAL (`secretCrypto` explicit-key primitives), so these tests prove
 * actual old-key → new-key re-encryption, not mock choreography.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  deriveKeyFromSecret,
  encryptSecretWithKey,
  decryptSecretWithKey,
} from "../server/services/secretCrypto";

const fake = vi.hoisted(() => {
  const settings = new Map<string, string>();
  return {
    settings,
    setAppSetting: vi.fn(async (key: string, value: string) => {
      settings.set(key, value);
    }),
    appendAuditLog: vi.fn(async () => "fake-row-hash"),
  };
});

vi.mock("../server/loadEnv.js", () => ({}));
vi.mock("../server/storage/index.js", () => ({
  storage: {
    listAppSettingsWithPrefix: async () =>
      Array.from(fake.settings.entries()).map(([key, value]) => ({
        key,
        value,
        updatedAt: new Date(),
        updatedBy: null,
      })),
    setAppSetting: fake.setAppSetting,
  },
}));
vi.mock("../server/audit/chain.js", () => ({
  appendAuditLog: fake.appendAuditLog,
}));

import { rewrapAppSettings } from "./rotate-app-secret";

const OLD_SECRET = "old-session-secret-32-chars-long!!";
const NEW_SECRET = "new-session-secret-32-chars-long!!";
const THIRD_SECRET = "lost-session-secret-32-chars-long!";

const oldKey = deriveKeyFromSecret(OLD_SECRET);
const newKey = deriveKeyFromSecret(NEW_SECRET);
const thirdKey = deriveKeyFromSecret(THIRD_SECRET);

beforeEach(() => {
  fake.settings.clear();
  fake.setAppSetting.mockClear();
  fake.appendAuditLog.mockClear();
});

describe("rewrapAppSettings", () => {
  it("re-wraps old-keyed rows so they decrypt under the new secret", async () => {
    fake.settings.set("openai.apiKey", encryptSecretWithKey(oldKey, "sk-test-123"));
    fake.settings.set("probe.cred.1", encryptSecretWithKey(oldKey, '{"password":"p"}'));

    const result = await rewrapAppSettings({
      oldSecret: OLD_SECRET,
      newSecret: NEW_SECRET,
      dryRun: false,
      log: () => {},
    });

    expect(result.rewrapped).toBe(2);
    expect(result.alreadyCurrent).toBe(0);
    expect(result.unreadableCiphertext).toEqual([]);
    expect(decryptSecretWithKey(newKey, fake.settings.get("openai.apiKey")!)).toBe(
      "sk-test-123",
    );
    expect(
      decryptSecretWithKey(newKey, fake.settings.get("probe.cred.1")!),
    ).toBe('{"password":"p"}');
    // attribution recorded on the row write
    expect(fake.setAppSetting).toHaveBeenCalledWith(
      "openai.apiKey",
      expect.any(String),
      "rotate-app-secret",
    );
  });

  it("dry-run classifies but writes nothing and appends no audit row", async () => {
    fake.settings.set("openai.apiKey", encryptSecretWithKey(oldKey, "sk-test-123"));
    const before = fake.settings.get("openai.apiKey");

    const result = await rewrapAppSettings({
      oldSecret: OLD_SECRET,
      newSecret: NEW_SECRET,
      dryRun: true,
      log: () => {},
    });

    expect(result.dryRun).toBe(true);
    expect(result.rewrapped).toBe(1); // "would re-wrap"
    expect(fake.setAppSetting).not.toHaveBeenCalled();
    expect(fake.appendAuditLog).not.toHaveBeenCalled();
    expect(fake.settings.get("openai.apiKey")).toBe(before);
  });

  it("is idempotent: a second run finds everything already current", async () => {
    fake.settings.set("openai.apiKey", encryptSecretWithKey(oldKey, "sk-test-123"));
    await rewrapAppSettings({
      oldSecret: OLD_SECRET,
      newSecret: NEW_SECRET,
      dryRun: false,
      log: () => {},
    });
    const second = await rewrapAppSettings({
      oldSecret: OLD_SECRET,
      newSecret: NEW_SECRET,
      dryRun: false,
      log: () => {},
    });
    expect(second.alreadyCurrent).toBe(1);
    expect(second.rewrapped).toBe(0);
  });

  it("leaves plaintext rows untouched and counts them", async () => {
    fake.settings.set("measureFidelity.enabled", '{"enabled":true}');
    const result = await rewrapAppSettings({
      oldSecret: OLD_SECRET,
      newSecret: NEW_SECRET,
      dryRun: false,
      log: () => {},
    });
    expect(result.plaintextOrForeign).toBe(1);
    expect(result.rewrapped).toBe(0);
    expect(fake.settings.get("measureFidelity.enabled")).toBe('{"enabled":true}');
    expect(fake.setAppSetting).not.toHaveBeenCalled();
  });

  it("flags GCM-looking rows that neither secret opens, without touching them", async () => {
    const foreign = encryptSecretWithKey(thirdKey, "stranded-value");
    fake.settings.set("stranded.setting", foreign);
    const result = await rewrapAppSettings({
      oldSecret: OLD_SECRET,
      newSecret: NEW_SECRET,
      dryRun: false,
      log: () => {},
    });
    expect(result.unreadableCiphertext).toEqual(["stranded.setting"]);
    expect(fake.settings.get("stranded.setting")).toBe(foreign);
    expect(fake.setAppSetting).not.toHaveBeenCalled();
  });

  it("appends a required secret_rotated audit row on real runs", async () => {
    fake.settings.set("openai.apiKey", encryptSecretWithKey(oldKey, "sk-test-123"));
    fake.settings.set("plain.row", "not-encrypted");
    await rewrapAppSettings({
      oldSecret: OLD_SECRET,
      newSecret: NEW_SECRET,
      dryRun: false,
      log: () => {},
    });
    expect(fake.appendAuditLog).toHaveBeenCalledTimes(1);
    const payload = fake.appendAuditLog.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.action).toBe("secret_rotated");
    expect(payload.username).toBe("rotate-app-secret");
    expect(payload.details).toMatchObject({
      op: "app_settings_rewrap",
      rewrapped: 1,
      plaintextOrForeign: 1,
    });
  });

  it("propagates audit-append failure on real runs (rotation never off the record)", async () => {
    fake.settings.set("openai.apiKey", encryptSecretWithKey(oldKey, "sk-test-123"));
    fake.appendAuditLog.mockRejectedValueOnce(new Error("chain locked"));
    await expect(
      rewrapAppSettings({
        oldSecret: OLD_SECRET,
        newSecret: NEW_SECRET,
        dryRun: false,
        log: () => {},
      }),
    ).rejects.toThrow("chain locked");
    // the row itself was already safely rewrapped before the audit attempt
    expect(decryptSecretWithKey(newKey, fake.settings.get("openai.apiKey")!)).toBe(
      "sk-test-123",
    );
  });

  it("refuses identical old and new secrets", async () => {
    await expect(
      rewrapAppSettings({
        oldSecret: OLD_SECRET,
        newSecret: OLD_SECRET,
        dryRun: true,
        log: () => {},
      }),
    ).rejects.toThrow(/identical/);
  });
});
