/**
 * Task #493 — movement-gate policy endpoints on the AI & PHI governance
 * surface: GET exposes the movement policy + defaults alongside the
 * outbound policy; PUT /movement swaps the consequence policy, audits
 * under the existing phi_outbound_policy_changed action with a
 * distinguishing field, and invalidates the movement gate's cache.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

const mocks = vi.hoisted(() => ({
  appSettings: new Map<string, string>(),
  createAuditLog: vi.fn(),
  invalidateMovementPhiCache: vi.fn(),
  user: null as null | { id: string; role: string },
}));

vi.mock("../storage", () => ({
  storage: {
    getAppSetting: vi.fn(async (key: string) => {
      const value = mocks.appSettings.get(key);
      return value === undefined
        ? undefined
        : { key, value, updatedAt: new Date(), updatedBy: null };
    }),
    setAppSetting: vi.fn(async (key: string, value: string) => {
      mocks.appSettings.set(key, value);
    }),
    deleteAppSetting: vi.fn(async (key: string) => {
      mocks.appSettings.delete(key);
    }),
    createAuditLog: mocks.createAuditLog,
  },
}));

vi.mock("../services/secretCrypto", () => ({
  encryptSecret: (plaintext: string) => `enc:${plaintext}`,
  decryptSecret: (payload: string) => {
    if (!payload.startsWith("enc:")) throw new Error("cannot decrypt");
    return payload.slice(4);
  },
}));

// The movement gate module drags in the movement store/db — the PUT only
// needs its cache invalidator, so stub the module.
vi.mock("../services/movementPhiGate", () => ({
  invalidateMovementPhiCache: mocks.invalidateMovementPhiCache,
}));

vi.mock("../middleware/auth", () => {
  const gateAdmin = (req: Request, res: Response, next: NextFunction) => {
    if (!mocks.user) return res.status(401).json({ error: "Authentication required" });
    if (mocks.user.role !== "admin") return res.status(403).json({ error: "Forbidden" });
    (req as any).user = mocks.user;
    next();
  };
  return {
    getEffectiveUser: (req: Request) => (req as any).user ?? null,
    requireAuth: gateAdmin,
    requireMinRole: (_minRole: string) => gateAdmin,
    requireRole:
      (..._roles: string[]) =>
      (req: Request, res: Response, next: NextFunction) =>
        gateAdmin(req, res, next),
  };
});

import { registerAiGovernanceRoutes } from "./aiGovernance";
import { resetPolicyForTest } from "../services/phiPolicyStore";

function buildApp() {
  const app = express();
  app.use(express.json());
  registerAiGovernanceRoutes(app);
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: err.message });
  });
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.appSettings.clear();
  mocks.user = { id: "u-1", role: "admin" };
  mocks.createAuditLog.mockResolvedValue(undefined);
  resetPolicyForTest();
});

describe("GET /api/admin/phi-policy (movement section)", () => {
  it("includes the movement policy and its defaults", async () => {
    const res = await request(buildApp()).get("/api/admin/phi-policy");
    expect(res.status).toBe(200);
    expect(res.body.movement).toEqual({ mode: "warn_and_acknowledge", ackMinRole: "admin" });
    expect(res.body.movement_defaults).toEqual({
      mode: "warn_and_acknowledge",
      ackMinRole: "admin",
    });
    // The outbound policy snapshot is untouched by the new section.
    expect(res.body.mode).toBeDefined();
    expect(res.body.defaults).toBeDefined();
  });
});

describe("PUT /api/admin/phi-policy/movement", () => {
  it("saves, audits with previous/next, invalidates the gate cache, echoes the stored policy", async () => {
    const app = buildApp();
    const res = await request(app)
      .put("/api/admin/phi-policy/movement")
      .send({ mode: "block", ackMinRole: "analyst" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ mode: "block", ackMinRole: "analyst" });
    expect(mocks.invalidateMovementPhiCache).toHaveBeenCalled();
    expect(mocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "phi_outbound_policy_changed",
        details: expect.objectContaining({
          field: "movement_gate",
          previous: { mode: "warn_and_acknowledge", ackMinRole: "admin" },
          next: { mode: "block", ackMinRole: "analyst" },
        }),
      }),
    );
    // Round-trip through GET.
    const get = await request(app).get("/api/admin/phi-policy");
    expect(get.body.movement).toEqual({ mode: "block", ackMinRole: "analyst" });
  });

  it("rejects unknown enum values", async () => {
    const res = await request(buildApp())
      .put("/api/admin/phi-policy/movement")
      .send({ mode: "maybe", ackMinRole: "admin" });
    expect(res.status).toBe(400);
  });

  it("admin only", async () => {
    mocks.user = { id: "u-2", role: "analyst" };
    const res = await request(buildApp())
      .put("/api/admin/phi-policy/movement")
      .send({ mode: "block", ackMinRole: "admin" });
    expect(res.status).toBe(403);
  });
});

// ─── Task #495 — audited "previous" under replica cache staleness ───────
//
// Cache invalidation is process-local. An admin saving the policy on
// ANOTHER replica changes the stored row but cannot clear this process's
// 60s cache — the audit trail's "previous" must reflect storage, not the
// stale cached copy, or the compliance record misstates the prior policy.
// Mirror of the replica-freshness tests in
// services/openaiClient.chokepoint.test.ts and routes/fabricMovement.test.ts.
describe("Task #495 — policy saved on ANOTHER replica before this PUT", () => {
  it("movement PUT audits the STORED prior policy, not this replica's cached copy", async () => {
    const app = buildApp();
    // Prime this replica's cache with the default (no stored row yet).
    const primed = await request(app).get("/api/admin/phi-policy");
    expect(primed.body.movement).toEqual({ mode: "warn_and_acknowledge", ackMinRole: "admin" });
    // Another replica saves block/analyst: the stored setting changes but
    // NOTHING invalidates this process's cache.
    mocks.appSettings.set(
      "phi.movement.policy",
      `enc:${JSON.stringify({ mode: "block", ackMinRole: "analyst" })}`,
    );
    const res = await request(app)
      .put("/api/admin/phi-policy/movement")
      .send({ mode: "warn_and_acknowledge", ackMinRole: "admin" });
    expect(res.status).toBe(200);
    expect(mocks.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "phi_outbound_policy_changed",
        details: expect.objectContaining({
          field: "movement_gate",
          // Storage truth — NOT the cached default this replica primed.
          previous: { mode: "block", ackMinRole: "analyst" },
          next: { mode: "warn_and_acknowledge", ackMinRole: "admin" },
        }),
      }),
    );
  });

  it("outbound-policy PUT audits the STORED prior policy, not this replica's cached copy", async () => {
    const app = buildApp();
    // Prime this replica's cache with the default policy (mode=block).
    await request(app).get("/api/admin/phi-policy");
    // Another replica saved a different policy — stored row only, no
    // local invalidation.
    mocks.appSettings.set(
      "phi.outbound.policy",
      `enc:${JSON.stringify({
        mode: "redact_then_send",
        classes: {
          mrn: true,
          ssn: false,
          dob: true,
          us_phone: true,
          email: true,
          name_allowlist: true,
          inline_load_rows: true,
        },
        mrnPatterns: ["ZZZ\\d{4}"],
        inlineLoadMaxRows: 7,
      })}`,
    );
    const res = await request(app)
      .put("/api/admin/phi-policy")
      .send({
        mode: "block",
        classes: {
          mrn: true,
          ssn: true,
          dob: true,
          us_phone: true,
          email: true,
          name_allowlist: true,
          inline_load_rows: true,
        },
        mrnPatterns: ["MRN\\d{6}", "PAT\\d{8}"],
        inlineLoadMaxRows: 25,
      });
    expect(res.status).toBe(200);
    const policyCall = mocks.createAuditLog.mock.calls
      .map((c) => c[0])
      .find((c) => c.details?.field === "policy");
    expect(policyCall).toBeDefined();
    // Storage truth from the other replica's save — not the cached default.
    expect(policyCall.details.previous).toEqual({
      mode: "redact_then_send",
      classes: expect.objectContaining({ ssn: false }),
      inlineLoadMaxRows: 7,
      mrnPatternCount: 1,
    });
    expect(policyCall.details.next).toMatchObject({
      mode: "block",
      inlineLoadMaxRows: 25,
      mrnPatternCount: 2,
    });
  });
});

// ─── Task #496 — name-allowlist audit "previous" under replica staleness ─
//
// Same replica rule as Task #495: the stored Bloom row may have been
// replaced or cleared by ANOTHER replica within this process's 60 s cache
// TTL — the audited "previous" must reflect storage. Only the Bloom
// PARAMETERS (configured/bits/hashes) may appear; the bit vector stays
// encrypted at rest and out of audit rows.
describe("Task #496 — Bloom saved on ANOTHER replica before names PUT/DELETE", () => {
  const storedBloom = { m: 4096, k: 5, bits: "b3BhcXVlLXZlY3Rvcg==" };

  function nameBloomAuditCall() {
    return mocks.createAuditLog.mock.calls
      .map((c) => c[0])
      .find((c) => c.details?.field === "nameBloom");
  }

  it("names PUT audits the STORED prior Bloom parameters, never the bit vector", async () => {
    const app = buildApp();
    // Prime this replica's cache: no allowlist configured.
    const primed = await request(app).get("/api/admin/phi-policy");
    expect(primed.body.nameAllowlistConfigured).toBe(false);
    // Another replica uploads an allowlist — stored row only, nothing
    // invalidates this process's cache.
    mocks.appSettings.set("phi.outbound.nameBloom", `enc:${JSON.stringify(storedBloom)}`);
    const res = await request(app)
      .put("/api/admin/phi-policy/names")
      .send({ names: ["alice smith", "bob jones"], bloomBits: 2048, bloomHashes: 3 });
    expect(res.status).toBe(200);
    const call = nameBloomAuditCall();
    expect(call).toBeDefined();
    // Storage truth — NOT the cached "not configured" this replica primed.
    expect(call.details.previous).toEqual({
      configured: true,
      bloomBits: 4096,
      bloomHashes: 5,
    });
    expect(call.details).toMatchObject({ nameCount: 2, bloomBits: 2048, bloomHashes: 3 });
    // The encrypted-at-rest bit vector must never land in an audit row.
    expect(JSON.stringify(call.details)).not.toContain(storedBloom.bits);
  });

  it("names DELETE audits the STORED prior Bloom parameters alongside cleared:true", async () => {
    const app = buildApp();
    // Prime the cache with "not configured", then seed storage directly.
    await request(app).get("/api/admin/phi-policy");
    mocks.appSettings.set("phi.outbound.nameBloom", `enc:${JSON.stringify(storedBloom)}`);
    const res = await request(app).delete("/api/admin/phi-policy/names");
    expect(res.status).toBe(200);
    const call = nameBloomAuditCall();
    expect(call).toBeDefined();
    expect(call.details.cleared).toBe(true);
    expect(call.details.previous).toEqual({
      configured: true,
      bloomBits: 4096,
      bloomHashes: 5,
    });
    expect(JSON.stringify(call.details)).not.toContain(storedBloom.bits);
    // The stored row is actually gone.
    expect(mocks.appSettings.has("phi.outbound.nameBloom")).toBe(false);
  });

  it("records previous.configured=false when no allowlist was stored", async () => {
    const res = await request(buildApp()).delete("/api/admin/phi-policy/names");
    expect(res.status).toBe(200);
    const call = nameBloomAuditCall();
    expect(call).toBeDefined();
    expect(call.details.previous).toEqual({ configured: false });
  });
});

describe("PUT /api/admin/phi-policy (detector policy) — movement coupling", () => {
  it("saving the detector policy also drops the movement snapshot cache", async () => {
    mocks.invalidateMovementPhiCache.mockClear();
    const res = await request(buildApp())
      .put("/api/admin/phi-policy")
      .send({
        mode: "block",
        classes: {
          mrn: true,
          ssn: true,
          dob: true,
          us_phone: true,
          email: true,
          name_allowlist: true,
          inline_load_rows: true,
        },
        mrnPatterns: ["MRN\\d{6}"],
        inlineLoadMaxRows: 25,
      });
    expect(res.status).toBe(200);
    expect(mocks.invalidateMovementPhiCache).toHaveBeenCalled();
  });
});
