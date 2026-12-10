import { describe, it, expect } from "vitest";
import { resolveRoleFromClaims, readOidcConfigFromEnv, sanitizeReturnTo, isOidcReady, type OidcConfig } from "./oidc";

const cfg: OidcConfig = {
  issuerUrl: "https://login.example.com",
  authorizationURL: "https://login.example.com/authorize",
  tokenURL: "https://login.example.com/token",
  userInfoURL: "https://login.example.com/userinfo",
  clientId: "id",
  clientSecret: "secret",
  callbackURL: "https://app.example.com/api/auth/oidc/callback",
  scope: ["openid", "profile", "email"],
  rolesClaim: "groups",
  roleMap: {
    "vizshift-admins": "admin",
    "vizshift-analysts": "analyst",
    "vizshift-viewers": "viewer",
  },
  defaultRole: "viewer",
};

describe("resolveRoleFromClaims", () => {
  it("picks the mapped role from a string array claim", () => {
    expect(resolveRoleFromClaims({ groups: ["vizshift-analysts"] }, cfg)).toBe("analyst");
  });

  it("picks the highest-privilege role when multiple groups map", () => {
    expect(
      resolveRoleFromClaims(
        { groups: ["vizshift-viewers", "vizshift-admins", "vizshift-analysts"] },
        cfg,
      ),
    ).toBe("admin");
  });

  it("falls back to default when no claim matches", () => {
    expect(resolveRoleFromClaims({ groups: ["unrelated-group"] }, cfg)).toBe("viewer");
  });

  it("falls back to default when the claim is absent", () => {
    expect(resolveRoleFromClaims({}, cfg)).toBe("viewer");
  });

  it("accepts a single string claim (not just arrays)", () => {
    expect(resolveRoleFromClaims({ groups: "vizshift-admins" }, cfg)).toBe("admin");
  });
});

describe("readOidcConfigFromEnv", () => {
  const orig = { ...process.env };
  afterEachReset();

  it("returns null when OIDC_ISSUER_URL is unset", () => {
    delete process.env.OIDC_ISSUER_URL;
    expect(readOidcConfigFromEnv()).toBeNull();
  });

  it("throws if partially configured", () => {
    process.env.OIDC_ISSUER_URL = "https://login.example.com";
    delete process.env.OIDC_CLIENT_ID;
    expect(() => readOidcConfigFromEnv()).toThrow(/OIDC_CLIENT_ID/);
  });

  it("reads OIDC_ROLE_MAP_<group>=<role> entries", () => {
    process.env.OIDC_ISSUER_URL = "https://login.example.com";
    process.env.OIDC_CLIENT_ID = "id";
    process.env.OIDC_CLIENT_SECRET = "secret";
    process.env.OIDC_CALLBACK_URL = "https://app/cb";
    process.env.OIDC_ROLE_MAP_qsh_admins = "admin";
    process.env.OIDC_ROLE_MAP_qsh_viewers = "viewer";
    const c = readOidcConfigFromEnv()!;
    expect(c.roleMap).toEqual({ qsh_admins: "admin", qsh_viewers: "viewer" });
  });

  function afterEachReset() {
    afterEach(() => {
      for (const k of Object.keys(process.env)) {
        if (k.startsWith("OIDC_")) delete process.env[k];
      }
      Object.assign(process.env, orig);
    });
  }
});

import { afterEach } from "vitest";

describe("sanitizeReturnTo", () => {
  it("returns / for undefined, null, or empty input", () => {
    expect(sanitizeReturnTo(undefined)).toBe("/");
    expect(sanitizeReturnTo(null)).toBe("/");
    expect(sanitizeReturnTo("")).toBe("/");
  });

  it("rejects absolute URLs (open-redirect protection)", () => {
    expect(sanitizeReturnTo("https://evil.com")).toBe("/");
    expect(sanitizeReturnTo("http://evil.com/path")).toBe("/");
  });

  it("rejects protocol-relative URLs", () => {
    expect(sanitizeReturnTo("//evil.com")).toBe("/");
    expect(sanitizeReturnTo("//evil.com/path")).toBe("/");
  });

  it("rejects /login paths to avoid loops", () => {
    expect(sanitizeReturnTo("/login")).toBe("/");
    expect(sanitizeReturnTo("/login?x=1")).toBe("/");
    expect(sanitizeReturnTo("/login#hash")).toBe("/");
    expect(sanitizeReturnTo("/login/callback")).toBe("/");
  });

  it("preserves valid same-origin paths", () => {
    expect(sanitizeReturnTo("/dashboard")).toBe("/dashboard");
    expect(sanitizeReturnTo("/jobs?filter=active")).toBe("/jobs?filter=active");
    expect(sanitizeReturnTo("/audit-logs#row-7")).toBe("/audit-logs#row-7");
  });
});

describe("isOidcReady", () => {
  const orig = { ...process.env };
  afterEach(() => {
    for (const k of Object.keys(process.env)) {
      if (k.startsWith("OIDC_")) delete process.env[k];
    }
    Object.assign(process.env, orig);
  });

  it("returns false when OIDC is not configured", () => {
    delete process.env.OIDC_ISSUER_URL;
    expect(isOidcReady()).toBe(false);
  });

  it("returns false when OIDC is partially configured (does not throw)", () => {
    process.env.OIDC_ISSUER_URL = "https://login.example.com";
    delete process.env.OIDC_CLIENT_ID;
    expect(isOidcReady()).toBe(false);
  });

  it("returns true only when ALL required vars are present", () => {
    process.env.OIDC_ISSUER_URL = "https://login.example.com";
    process.env.OIDC_CLIENT_ID = "id";
    process.env.OIDC_CLIENT_SECRET = "secret";
    process.env.OIDC_CALLBACK_URL = "https://app/cb";
    expect(isOidcReady()).toBe(true);
  });
});
