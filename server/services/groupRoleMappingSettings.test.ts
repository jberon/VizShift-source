/**
 * Task #137 — unit tests for the AD/Entra group → role mapping
 * settings service. Covers the env parser, the merge precedence
 * (DB overrides env on a per-key basis; default role: DB > env >
 * "viewer"), the diff helper, and the resolver (highest privilege
 * wins, default fallback when nothing matches).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../storage", () => ({
  storage: {
    getAppSetting: vi.fn(),
    setAppSetting: vi.fn(),
    deleteAppSetting: vi.fn(),
  },
}));
vi.mock("./secretCrypto", () => ({
  encryptSecret: (s: string) => `enc:${s}`,
  decryptSecret: (s: string) => s.replace(/^enc:/, ""),
}));

import { storage } from "../storage";
import {
  readEnvRoleMap,
  loadGroupRoleMappingMeta,
  loadMergedRoleMap,
  saveGroupRoleMappingConfig,
  diffMappings,
  resolveRoleFromGroups,
  validateGroupRoleMappingConfig,
  type GroupRoleMappingConfig,
  type MergedRoleMap,
} from "./groupRoleMappingSettings";

const mockStorage = storage as unknown as {
  getAppSetting: ReturnType<typeof vi.fn>;
  setAppSetting: ReturnType<typeof vi.fn>;
  deleteAppSetting: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  mockStorage.getAppSetting.mockReset();
  mockStorage.setAppSetting.mockReset();
  mockStorage.deleteAppSetting.mockReset();
});

describe("readEnvRoleMap", () => {
  it("pulls OIDC_ROLE_MAP_* and SAML_ROLE_MAP_* into one map", () => {
    const env = {
      OIDC_ROLE_MAP_admins: "admin",
      OIDC_ROLE_MAP_analysts: "analyst",
      SAML_ROLE_MAP_viewers: "viewer",
      OIDC_DEFAULT_ROLE: "viewer",
      UNRELATED: "ignored",
    } as NodeJS.ProcessEnv;
    const result = readEnvRoleMap(env);
    expect(result.map).toEqual({ admins: "admin", analysts: "analyst", viewers: "viewer" });
    expect(result.defaultRole).toBe("viewer");
  });

  it("rejects non-role values and missing default", () => {
    const env = {
      OIDC_ROLE_MAP_bogus: "superuser",
      OIDC_ROLE_MAP_legit: "admin",
    } as NodeJS.ProcessEnv;
    const result = readEnvRoleMap(env);
    expect(result.map).toEqual({ legit: "admin" });
    expect(result.defaultRole).toBeNull();
  });
});

describe("validateGroupRoleMappingConfig", () => {
  it("accepts a valid config", () => {
    const r = validateGroupRoleMappingConfig({
      map: { "vizshift-admins": "admin" },
      defaultRole: "viewer",
    });
    expect(r.ok).toBe(true);
  });

  it("rejects an invalid role", () => {
    const r = validateGroupRoleMappingConfig({ map: { g: "superuser" }, defaultRole: null });
    expect(r.ok).toBe(false);
  });

  it("defaults map and defaultRole when omitted", () => {
    const r = validateGroupRoleMappingConfig({});
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.map).toEqual({});
      expect(r.config.defaultRole).toBeNull();
    }
  });
});

describe("loadGroupRoleMappingMeta", () => {
  it("returns the env-only fallback when no row is stored", async () => {
    mockStorage.getAppSetting.mockResolvedValue(undefined);
    const meta = await loadGroupRoleMappingMeta();
    expect(meta.configured).toBe(false);
    expect(meta.config).toEqual({ map: {}, defaultRole: null });
    expect(meta.updatedAt).toBeNull();
  });

  it("decrypts and validates a stored row", async () => {
    const cfg = { map: { admins: "admin" }, defaultRole: "viewer" };
    mockStorage.getAppSetting.mockResolvedValue({
      key: "groupRoleMapping.config",
      value: `enc:${JSON.stringify(cfg)}`,
      updatedAt: new Date("2026-05-10T00:00:00Z"),
      updatedBy: "alice",
    });
    const meta = await loadGroupRoleMappingMeta();
    expect(meta.configured).toBe(true);
    expect(meta.config.map).toEqual({ admins: "admin" });
    expect(meta.updatedBy).toBe("alice");
  });

  it("falls back to default when stored payload is corrupt", async () => {
    mockStorage.getAppSetting.mockResolvedValue({
      key: "groupRoleMapping.config",
      value: "enc:{not json",
      updatedAt: new Date("2026-05-10T00:00:00Z"),
      updatedBy: "alice",
    });
    const meta = await loadGroupRoleMappingMeta();
    expect(meta.configured).toBe(false);
    expect(meta.config.map).toEqual({});
  });
});

describe("loadMergedRoleMap", () => {
  it("merges env + stored with stored taking precedence per key", async () => {
    mockStorage.getAppSetting.mockResolvedValue({
      key: "groupRoleMapping.config",
      value: `enc:${JSON.stringify({
        map: { admins: "viewer" }, // overrides env "admin" → "viewer"
        defaultRole: "analyst",
      })}`,
      updatedAt: new Date(),
      updatedBy: null,
    });
    const merged = await loadMergedRoleMap({
      OIDC_ROLE_MAP_admins: "admin",
      OIDC_ROLE_MAP_viewers: "viewer",
      OIDC_DEFAULT_ROLE: "viewer",
    } as NodeJS.ProcessEnv);
    expect(merged.map).toEqual({ admins: "viewer", viewers: "viewer" });
    expect(merged.defaultRole).toBe("analyst");
    expect(merged.sources.env).toEqual({ admins: "admin", viewers: "viewer" });
    expect(merged.sources.stored).toEqual({ admins: "viewer" });
  });

  it("falls back to viewer when neither env nor DB sets a default", async () => {
    mockStorage.getAppSetting.mockResolvedValue(undefined);
    const merged = await loadMergedRoleMap({} as NodeJS.ProcessEnv);
    expect(merged.defaultRole).toBe("viewer");
  });
});

describe("diffMappings", () => {
  it("captures added / removed / changed and default-role transitions", () => {
    const before: GroupRoleMappingConfig = {
      map: { kept: "viewer", changed: "viewer", removed: "analyst" },
      defaultRole: "viewer",
    };
    const after: GroupRoleMappingConfig = {
      map: { kept: "viewer", changed: "admin", added: "analyst" },
      defaultRole: "analyst",
    };
    const diff = diffMappings(before, after);
    expect(diff.added).toEqual({ added: "analyst" });
    expect(diff.removed).toEqual({ removed: "analyst" });
    expect(diff.changed).toEqual({ changed: { from: "viewer", to: "admin" } });
    expect(diff.defaultRoleBefore).toBe("viewer");
    expect(diff.defaultRoleAfter).toBe("analyst");
  });

  it("emits empty buckets when configs are identical", () => {
    const cfg: GroupRoleMappingConfig = { map: { a: "admin" }, defaultRole: "viewer" };
    const diff = diffMappings(cfg, cfg);
    expect(diff.added).toEqual({});
    expect(diff.removed).toEqual({});
    expect(diff.changed).toEqual({});
    expect(diff.defaultRoleBefore).toBe(diff.defaultRoleAfter);
  });
});

describe("resolveRoleFromGroups", () => {
  const merged: MergedRoleMap = {
    map: { admins: "admin", analysts: "analyst", viewers: "viewer" },
    defaultRole: "viewer",
    sources: { env: {}, stored: {} },
  };

  it("picks the highest-privilege match", () => {
    const r = resolveRoleFromGroups(["analysts", "admins", "viewers"], merged);
    expect(r.role).toBe("admin");
    expect(r.matchedGroup).toBe("admins");
  });

  it("falls back to default when nothing matches", () => {
    const r = resolveRoleFromGroups(["nonexistent"], merged);
    expect(r.role).toBe("viewer");
    expect(r.matchedGroup).toBeNull();
  });

  it("ignores groups with no mapping when others match", () => {
    const r = resolveRoleFromGroups(["unknown", "analysts"], merged);
    expect(r.role).toBe("analyst");
    expect(r.matchedGroup).toBe("analysts");
  });
});

describe("saveGroupRoleMappingConfig", () => {
  it("encrypts the payload and writes via setAppSetting", async () => {
    await saveGroupRoleMappingConfig(
      { map: { a: "admin" }, defaultRole: null },
      "alice",
    );
    expect(mockStorage.setAppSetting).toHaveBeenCalledTimes(1);
    const [key, ciphertext, who] = mockStorage.setAppSetting.mock.calls[0];
    expect(key).toBe("groupRoleMapping.config");
    expect(ciphertext.startsWith("enc:")).toBe(true);
    expect(who).toBe("alice");
  });
});
