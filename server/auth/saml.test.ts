import { describe, it, expect, afterEach } from "vitest";
import {
  readSamlConfigFromEnv,
  samlProfileToClaims,
  samlConfigToOidcShape,
  isSamlReady,
  type SamlConfig,
} from "./saml";
import { resolveRoleFromClaims, type OidcConfig } from "./oidc";

const baseCfg: SamlConfig = {
  entryPoint: "https://idp.example.com/saml/sso",
  issuer: "https://vizshift.example.com",
  callbackUrl: "https://vizshift.example.com/api/auth/saml/callback",
  idpCert: "-----BEGIN CERTIFICATE-----\nMIIB...\n-----END CERTIFICATE-----",
  rolesAttribute: "groups",
  roleMap: {
    "vizshift-admins": "admin",
    "vizshift-analysts": "analyst",
  },
  defaultRole: "viewer",
  signatureAlgorithm: "sha256",
  wantAssertionsSigned: true,
};

describe("samlProfileToClaims", () => {
  it("reads attributes from the top-level profile", () => {
    expect(samlProfileToClaims({ groups: ["vizshift-admins"] }, "groups")).toEqual({
      groups: ["vizshift-admins"],
    });
  });

  it("reads attributes nested under `attributes`", () => {
    expect(
      samlProfileToClaims({ attributes: { groups: "vizshift-analysts" } }, "groups"),
    ).toEqual({ groups: "vizshift-analysts" });
  });

  it("returns empty object when attribute is missing (so default role applies)", () => {
    expect(samlProfileToClaims({ nameID: "alice@x" }, "groups")).toEqual({});
  });

  it("preserves a single-string attribute (resolveRoleFromClaims handles both shapes)", () => {
    const claims = samlProfileToClaims({ groups: "vizshift-admins" }, "groups");
    const role = resolveRoleFromClaims(
      claims,
      samlConfigToOidcShape(baseCfg) as OidcConfig,
    );
    expect(role).toBe("admin");
  });

  it("picks highest privilege when multiple groups map (parity with OIDC)", () => {
    const claims = samlProfileToClaims(
      { groups: ["vizshift-analysts", "vizshift-admins"] },
      "groups",
    );
    expect(
      resolveRoleFromClaims(claims, samlConfigToOidcShape(baseCfg) as OidcConfig),
    ).toBe("admin");
  });

  it("falls back to default when no group matches", () => {
    const claims = samlProfileToClaims({ groups: ["unrelated"] }, "groups");
    expect(
      resolveRoleFromClaims(claims, samlConfigToOidcShape(baseCfg) as OidcConfig),
    ).toBe("viewer");
  });
});

describe("readSamlConfigFromEnv", () => {
  const orig = { ...process.env };
  afterEach(() => {
    for (const k of Object.keys(process.env)) {
      if (k.startsWith("SAML_")) delete process.env[k];
    }
    Object.assign(process.env, orig);
  });

  it("returns null when SAML_ENTRY_POINT is unset", () => {
    delete process.env.SAML_ENTRY_POINT;
    expect(readSamlConfigFromEnv()).toBeNull();
  });

  it("throws if partially configured (missing IdP cert)", () => {
    process.env.SAML_ENTRY_POINT = "https://idp/sso";
    process.env.SAML_ISSUER = "https://app";
    process.env.SAML_CALLBACK_URL = "https://app/cb";
    delete process.env.SAML_IDP_CERT;
    expect(() => readSamlConfigFromEnv()).toThrow(/SAML_IDP_CERT/);
  });

  it("reads SAML_ROLE_MAP_<group>=<role> entries", () => {
    process.env.SAML_ENTRY_POINT = "https://idp/sso";
    process.env.SAML_ISSUER = "https://app";
    process.env.SAML_CALLBACK_URL = "https://app/cb";
    process.env.SAML_IDP_CERT = "PEM";
    process.env.SAML_ROLE_MAP_qsh_admins = "admin";
    process.env.SAML_ROLE_MAP_qsh_viewers = "viewer";
    const c = readSamlConfigFromEnv()!;
    expect(c.roleMap).toEqual({ qsh_admins: "admin", qsh_viewers: "viewer" });
    expect(c.signatureAlgorithm).toBe("sha256");
    expect(c.wantAssertionsSigned).toBe(true);
  });

  it("honors SAML_WANT_ASSERTIONS_SIGNED=false (escape hatch for misbehaving IdPs)", () => {
    process.env.SAML_ENTRY_POINT = "https://idp/sso";
    process.env.SAML_ISSUER = "https://app";
    process.env.SAML_CALLBACK_URL = "https://app/cb";
    process.env.SAML_IDP_CERT = "PEM";
    process.env.SAML_WANT_ASSERTIONS_SIGNED = "false";
    const c = readSamlConfigFromEnv()!;
    expect(c.wantAssertionsSigned).toBe(false);
  });

  it("rejects sha1 by defaulting to sha256 (modern healthcare IdPs require it)", () => {
    process.env.SAML_ENTRY_POINT = "https://idp/sso";
    process.env.SAML_ISSUER = "https://app";
    process.env.SAML_CALLBACK_URL = "https://app/cb";
    process.env.SAML_IDP_CERT = "PEM";
    process.env.SAML_SIGNATURE_ALGORITHM = "sha1";
    const c = readSamlConfigFromEnv()!;
    expect(c.signatureAlgorithm).toBe("sha256");
  });
});

describe("isSamlReady", () => {
  const orig = { ...process.env };
  afterEach(() => {
    for (const k of Object.keys(process.env)) {
      if (k.startsWith("SAML_")) delete process.env[k];
    }
    Object.assign(process.env, orig);
  });

  it("returns false when SAML is not configured", () => {
    delete process.env.SAML_ENTRY_POINT;
    expect(isSamlReady()).toBe(false);
  });

  it("returns false when SAML is partially configured (does not throw)", () => {
    process.env.SAML_ENTRY_POINT = "https://idp.example.com/saml";
    delete process.env.SAML_ISSUER;
    expect(isSamlReady()).toBe(false);
  });

  it("returns true only when ALL required vars are present", () => {
    process.env.SAML_ENTRY_POINT = "https://idp.example.com/saml";
    process.env.SAML_ISSUER = "vizshift";
    process.env.SAML_CALLBACK_URL = "https://app/cb";
    process.env.SAML_IDP_CERT = "-----BEGIN CERT-----abc-----END CERT-----";
    expect(isSamlReady()).toBe(true);
  });
});
