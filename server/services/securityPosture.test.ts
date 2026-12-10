/**
 * Task #250 — security-posture unit tests.
 *
 * Covers: provider classification (local/env = operator-pending,
 * azure/thales + vault/cyberark = enforced), mixed posture, the coarse
 * secret-free health projection, and strict-mode enforcement toggle.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  computeSecurityPosture,
  postureEnforcementIsStrict,
  securityPostureForHealth,
} from "./securityPosture";

const ENV_KEYS = [
  "KEK_PROVIDER",
  "SECRETS_PROVIDER",
  "SECURITY_POSTURE_ENFORCEMENT",
  "NODE_ENV",
] as const;

let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = {};
  for (const k of ENV_KEYS) saved[k] = process.env[k];
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("computeSecurityPosture — classification", () => {
  it("defaults (no KEK/secrets provider set) are operator-pending", () => {
    delete process.env.KEK_PROVIDER;
    delete process.env.SECRETS_PROVIDER;
    const p = computeSecurityPosture();
    expect(p.status).toBe("operator_action_required");
    expect(p.operatorPending.map((i) => i.id).sort()).toEqual([
      "kek-provider",
      "secrets-provider",
    ]);
    const kek = p.items.find((i) => i.id === "kek-provider")!;
    expect(kek.provider).toBe("local");
    expect(kek.status).toBe("operator_pending");
  });

  it("azure KEK + vault secrets are enforced → hardened", () => {
    process.env.KEK_PROVIDER = "azure";
    process.env.SECRETS_PROVIDER = "vault";
    const p = computeSecurityPosture();
    expect(p.status).toBe("hardened");
    expect(p.operatorPending).toHaveLength(0);
    expect(p.enforced.map((i) => i.id).sort()).toEqual([
      "kek-provider",
      "secrets-provider",
    ]);
  });

  it("thales KEK + cyberark secrets are enforced", () => {
    process.env.KEK_PROVIDER = "thales";
    process.env.SECRETS_PROVIDER = "cyberark";
    const p = computeSecurityPosture();
    expect(p.status).toBe("hardened");
  });

  it("classification is case-insensitive and trims whitespace", () => {
    process.env.KEK_PROVIDER = "  Azure ";
    process.env.SECRETS_PROVIDER = "VAULT";
    const p = computeSecurityPosture();
    expect(p.status).toBe("hardened");
  });

  it("mixed posture: strong KEK but env secrets", () => {
    process.env.KEK_PROVIDER = "thales";
    process.env.SECRETS_PROVIDER = "env";
    const p = computeSecurityPosture();
    expect(p.status).toBe("operator_action_required");
    expect(p.enforced.map((i) => i.id)).toEqual(["kek-provider"]);
    expect(p.operatorPending.map((i) => i.id)).toEqual(["secrets-provider"]);
  });

  it("environment reflects NODE_ENV", () => {
    process.env.NODE_ENV = "production";
    expect(computeSecurityPosture().environment).toBe("production");
    process.env.NODE_ENV = "development";
    expect(computeSecurityPosture().environment).toBe("development");
  });
});

describe("securityPostureForHealth — coarse projection", () => {
  it("exposes id+title+status only, never the secret-narrative detail", () => {
    delete process.env.KEK_PROVIDER;
    delete process.env.SECRETS_PROVIDER;
    const h = securityPostureForHealth();
    expect(h.status).toBe("operator_action_required");
    expect(h.operatorPending).toHaveLength(2);
    for (const item of [...h.enforced, ...h.operatorPending]) {
      expect(Object.keys(item).sort()).toEqual(["id", "title"]);
      // Must NOT leak the SESSION_SECRET-derivation narrative publicly.
      expect(item).not.toHaveProperty("detail");
      expect(item).not.toHaveProperty("remediation");
      expect(item).not.toHaveProperty("provider");
    }
  });
});

describe("postureEnforcementIsStrict", () => {
  it("defaults to warn (false) when unset", () => {
    delete process.env.SECURITY_POSTURE_ENFORCEMENT;
    expect(postureEnforcementIsStrict()).toBe(false);
  });

  it("is true only for 'strict' (case-insensitive)", () => {
    process.env.SECURITY_POSTURE_ENFORCEMENT = "strict";
    expect(postureEnforcementIsStrict()).toBe(true);
    process.env.SECURITY_POSTURE_ENFORCEMENT = "STRICT";
    expect(postureEnforcementIsStrict()).toBe(true);
    process.env.SECURITY_POSTURE_ENFORCEMENT = "warn";
    expect(postureEnforcementIsStrict()).toBe(false);
    process.env.SECURITY_POSTURE_ENFORCEMENT = "anything-else";
    expect(postureEnforcementIsStrict()).toBe(false);
  });
});
