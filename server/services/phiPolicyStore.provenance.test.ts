/**
 * Task #546 — provenance classifier for the outbound PHI policy row.
 *
 * getOutboundPhiPolicyProvenance must be driven ONLY by the persisted
 * `phi.outbound.policy` row: `absent` when nothing was ever saved,
 * `configured` (with save metadata) when a readable row exists, and
 * `unreadable` when a row exists but cannot be decrypted or parsed. The
 * readiness check maps these to manual / pass / warn respectively — a
 * fabricated `configured` here would fabricate a green go-live check, so
 * the classifier must never fall back to loadPolicy()'s defaults.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { getOutboundPhiPolicyProvenance } from "./phiPolicyStore";
import { storage } from "../storage";

vi.mock("../storage", () => ({
  storage: {
    getAppSetting: vi.fn(async () => null),
    setAppSetting: vi.fn(async () => undefined),
    deleteAppSetting: vi.fn(async () => undefined),
  },
}));

// Plaintext passthrough — row.value IS the stored JSON in these tests;
// the sentinel "THROW" simulates a row encrypted under a rotated
// SESSION_SECRET that can no longer be decrypted.
vi.mock("./secretCrypto", () => ({
  encryptSecret: vi.fn((v: string) => v),
  decryptSecret: vi.fn((v: string) => {
    if (v === "THROW") throw new Error("bad ciphertext");
    return v;
  }),
}));

const mockedGetAppSetting = vi.mocked(storage.getAppSetting);

function row(overrides: Partial<{
  value: string;
  updatedAt: Date;
  updatedBy: string | null;
}> = {}) {
  return {
    key: "phi.outbound.policy",
    value: JSON.stringify({ mode: "block" }),
    updatedAt: new Date("2026-08-01T10:00:00.000Z"),
    updatedBy: "admin@example.org",
    ...overrides,
  };
}

beforeEach(() => {
  mockedGetAppSetting.mockReset();
  mockedGetAppSetting.mockResolvedValue(null as never);
});

describe("getOutboundPhiPolicyProvenance", () => {
  it("reports absent when no policy row was ever saved", async () => {
    const prov = await getOutboundPhiPolicyProvenance();
    expect(prov.state).toBe("absent");
    expect(mockedGetAppSetting).toHaveBeenCalledWith("phi.outbound.policy");
  });

  it("reports configured with mode + save metadata for a readable row", async () => {
    mockedGetAppSetting.mockResolvedValue(row() as never);
    const prov = await getOutboundPhiPolicyProvenance();
    expect(prov.state).toBe("configured");
    expect(prov.mode).toBe("block");
    expect(prov.updatedAt).toBe("2026-08-01T10:00:00.000Z");
    expect(prov.updatedBy).toBe("admin@example.org");
  });

  it("keeps updatedBy null (never invents an author)", async () => {
    mockedGetAppSetting.mockResolvedValue(row({ updatedBy: null }) as never);
    const prov = await getOutboundPhiPolicyProvenance();
    expect(prov.state).toBe("configured");
    expect(prov.updatedBy).toBeNull();
  });

  it("omits updatedAt when the row timestamp is invalid, but stays configured", async () => {
    mockedGetAppSetting.mockResolvedValue(
      row({ updatedAt: new Date("not-a-date") }) as never,
    );
    const prov = await getOutboundPhiPolicyProvenance();
    expect(prov.state).toBe("configured");
    expect(prov.updatedAt).toBeUndefined();
  });

  it("reports unreadable when decryption fails (rotated SESSION_SECRET)", async () => {
    mockedGetAppSetting.mockResolvedValue(row({ value: "THROW" }) as never);
    const prov = await getOutboundPhiPolicyProvenance();
    expect(prov.state).toBe("unreadable");
  });

  it("reports unreadable when the decrypted payload is not JSON", async () => {
    mockedGetAppSetting.mockResolvedValue(row({ value: "not json {" }) as never);
    const prov = await getOutboundPhiPolicyProvenance();
    expect(prov.state).toBe("unreadable");
  });

  it("reports unreadable when the mode is not a supported policy mode — a corrupt row must not fabricate configured", async () => {
    mockedGetAppSetting.mockResolvedValue(
      row({ value: JSON.stringify({ mode: "bogus" }) }) as never,
    );
    const prov = await getOutboundPhiPolicyProvenance();
    expect(prov.state).toBe("unreadable");
  });

  it("reports unreadable when the JSON parses but carries no mode", async () => {
    mockedGetAppSetting.mockResolvedValue(
      row({ value: JSON.stringify({ classes: ["mrn"] }) }) as never,
    );
    const prov = await getOutboundPhiPolicyProvenance();
    expect(prov.state).toBe("unreadable");
  });
});
