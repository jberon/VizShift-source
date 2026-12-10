/**
 * Task #75 — Chokepoint integration tests for `applyPhiGate`.
 *
 * Verifies:
 *   * Pass: clean payload returns the original messages unchanged
 *     and writes NO audit row.
 *   * Block: PHI under policy=block throws PhiBlockedError AND writes
 *     `ai_outbound_blocked` to the audit chain.
 *   * Redact: PHI under policy=redact_then_send returns rewritten
 *     messages AND writes `ai_outbound_redacted`.
 *   * Audit-chain failure on the chokepoint write does NOT wedge
 *     the gate decision.
 *   * Replica freshness (Task #494): the send decision reads the
 *     policy from STORAGE — a policy tightened on another replica
 *     (no local cache invalidation) is honored on the very next send.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../storage", () => {
  const audit: any[] = [];
  const appSettings = new Map<string, string>();
  return {
    storage: {
      createAuditLog: vi.fn(async (entry: any) => {
        audit.push(entry);
        return { id: "x", ...entry };
      }),
      getAppSetting: vi.fn(async (key: string) => {
        const value = appSettings.get(key);
        return value === undefined ? undefined : { key, value };
      }),
      __auditCalls: audit,
      __appSettings: appSettings,
    },
  };
});

// Reversible fake so tests can write the policy row exactly the way an
// admin PUT on ANY replica persists it (phiPolicyStore encrypts at rest).
vi.mock("./secretCrypto", () => ({
  encryptSecret: (plaintext: string) => `enc:${plaintext}`,
  decryptSecret: (payload: string) => {
    if (!payload.startsWith("enc:")) throw new Error("cannot decrypt");
    return payload.slice(4);
  },
}));

import { applyPhiGate } from "./openaiClient";
import { PhiBlockedError, type PhiPolicy, defaultPhiPolicy } from "./phiClassifier";
import { resetPolicyForTest } from "./phiPolicyStore";
import { storage } from "../storage";

const audit = (storage as any).__auditCalls as any[];
const appSettings = (storage as any).__appSettings as Map<string, string>;

/**
 * Seed the STORED policy row (defaults + overrides). Deliberately does
 * NOT touch this process's in-memory cache — the send gate must read
 * through to storage (Task #494), so priming the cache would hide the
 * exact bug this suite guards against.
 */
function seedStoredPolicy(overrides: Partial<Omit<PhiPolicy, "nameBloom">>): void {
  const { nameBloom: _bloom, ...base } = defaultPhiPolicy();
  appSettings.set(
    "phi.outbound.policy",
    `enc:${JSON.stringify({ ...base, ...overrides })}`,
  );
}

beforeEach(() => {
  audit.length = 0;
  appSettings.clear();
  resetPolicyForTest();
});
afterEach(() => {
  resetPolicyForTest();
  vi.clearAllMocks();
});

describe("openaiClient.applyPhiGate", () => {
  it("passes clean payloads with NO audit row", async () => {
    seedStoredPolicy({ mode: "block" });
    const out = await applyPhiGate(
      [{ role: "user", content: "Translate SUM(Revenue) to DAX" }],
      { caller: "test" },
    );
    expect(out).toHaveLength(1);
    expect(out[0].content).toContain("SUM(Revenue)");
    expect(audit.length).toBe(0);
  });

  it("blocks under policy=block AND writes ai_outbound_blocked", async () => {
    seedStoredPolicy({ mode: "block" });
    await expect(
      applyPhiGate(
        [{ role: "user", content: "MRN: 1234567 follow up" }],
        { caller: "test", userId: "user-1" },
      ),
    ).rejects.toBeInstanceOf(PhiBlockedError);
    expect(audit.length).toBe(1);
    expect(audit[0].action).toBe("ai_outbound_blocked");
    expect(audit[0].userId).toBe("user-1");
    // Audit details must carry classes but NOT PHI substrings.
    expect(JSON.stringify(audit[0].details)).not.toContain("1234567");
    expect(audit[0].details.matches.some((m: any) => m.class === "mrn")).toBe(true);
  });

  it("redacts under policy=redact_then_send AND writes ai_outbound_redacted", async () => {
    seedStoredPolicy({ mode: "redact_then_send" });
    const out = await applyPhiGate(
      [{ role: "user", content: "SSN 123-45-6789 noted" }],
      { caller: "test", userId: "user-2" },
    );
    expect(out[0].content).toContain("<PHI:SSN>");
    expect(out[0].content).not.toContain("123-45-6789");
    expect(audit.length).toBe(1);
    expect(audit[0].action).toBe("ai_outbound_redacted");
  });

  it("BLOCKS allow_with_consent path when caller did not attest", async () => {
    seedStoredPolicy({ mode: "allow_with_consent" });
    await expect(
      applyPhiGate(
        [{ role: "user", content: "MRN: 1234567 needs review" }],
        { caller: "test", userId: "user-x" /* no consentAttested */ },
      ),
    ).rejects.toMatchObject({
      code: "PHI_BLOCKED",
      reason: "consent_required",
    });
    // The refusal MUST land in the audit chain as ai_outbound_blocked
    // with reason consent_required so the SHA-256 chain captures the
    // attempted egress.
    expect(audit.length).toBe(1);
    expect(audit[0].action).toBe("ai_outbound_blocked");
    expect(audit[0].details.reason).toBe("consent_required");
    expect(JSON.stringify(audit[0].details)).not.toContain("1234567");
  });

  it("emits ai_outbound_consented when policy=allow_with_consent and PHI present", async () => {
    seedStoredPolicy({ mode: "allow_with_consent" });
    const out = await applyPhiGate(
      [{ role: "user", content: "MRN: 1234567 needs review" }],
      { caller: "test", userId: "user-3", consentAttested: true },
    );
    // Pass-through: messages unchanged.
    expect(out[0].content).toContain("1234567");
    // But the audit chain MUST record that PHI flowed.
    expect(audit.length).toBe(1);
    expect(audit[0].action).toBe("ai_outbound_consented");
    expect(audit[0].details.consentAttested).toBe(true);
    expect(audit[0].details.matches.some((m: any) => m.class === "mrn")).toBe(true);
    // Audit details still must NOT contain the PHI substring.
    expect(JSON.stringify(audit[0].details)).not.toContain("1234567");
  });

  it("writes NO audit row on consent path when no PHI present", async () => {
    seedStoredPolicy({ mode: "allow_with_consent" });
    await applyPhiGate(
      [{ role: "user", content: "Translate SUM(Sales) to DAX" }],
      { caller: "test" },
    );
    expect(audit.length).toBe(0);
  });

  it("does not wedge when audit-chain write fails", async () => {
    seedStoredPolicy({ mode: "redact_then_send" });
    const original = (storage.createAuditLog as any).getMockImplementation();
    (storage.createAuditLog as any).mockImplementationOnce(async () => {
      throw new Error("simulated audit-chain blip");
    });
    const out = await applyPhiGate(
      [{ role: "user", content: "DOB: 01/15/1980" }],
      { caller: "test" },
    );
    // The verdict still propagates — caller gets the redacted payload.
    expect(out[0].content).toContain("<PHI:");
    if (original) (storage.createAuditLog as any).mockImplementation(original);
  });
});

// ─── Task #494 — replica freshness of the SEND decision ───────────
//
// Cache invalidation is process-local. An admin tightening the policy
// on ANOTHER replica changes the stored row but cannot clear this
// process's 60s cache — the send gate must read storage on every
// decision. Mirror of the movement-gate test "a policy flipped to
// block on ANOTHER replica…" in routes/fabricMovement.test.ts.
describe("Task #494 — policy tightened on ANOTHER replica", () => {
  it("honors a mode flip to block on the very next send decision", async () => {
    // Permissive policy active; a first send applies it AND primes this
    // replica's in-process cache with the permissive state.
    seedStoredPolicy({ mode: "redact_then_send" });
    const first = await applyPhiGate(
      [{ role: "user", content: "SSN 123-45-6789 noted" }],
      { caller: "test", userId: "user-a" },
    );
    expect(first[0].content).toContain("<PHI:SSN>");
    expect(audit[audit.length - 1].action).toBe("ai_outbound_redacted");
    // Another replica saves mode=block: the stored setting changes but
    // NOTHING invalidates this process's cache.
    seedStoredPolicy({ mode: "block" });
    // The very next send decision must refuse — not keep redacting
    // under the stale cached policy for up to 60 s.
    await expect(
      applyPhiGate(
        [{ role: "user", content: "SSN 123-45-6789 noted" }],
        { caller: "test", userId: "user-b" },
      ),
    ).rejects.toBeInstanceOf(PhiBlockedError);
    expect(audit[audit.length - 1].action).toBe("ai_outbound_blocked");
  });

  it("honors a detector class re-enabled on ANOTHER replica", async () => {
    // SSN detector off: the payload passes clean and primes the cache.
    seedStoredPolicy({
      mode: "block",
      classes: { ...defaultPhiPolicy().classes, ssn: false },
    });
    const first = await applyPhiGate(
      [{ role: "user", content: "SSN 123-45-6789 noted" }],
      { caller: "test" },
    );
    expect(first[0].content).toContain("123-45-6789");
    // Another replica re-enables the SSN detector — stored row changes
    // only; no local invalidation.
    seedStoredPolicy({ mode: "block" });
    await expect(
      applyPhiGate(
        [{ role: "user", content: "SSN 123-45-6789 noted" }],
        { caller: "test" },
      ),
    ).rejects.toBeInstanceOf(PhiBlockedError);
  });
});
