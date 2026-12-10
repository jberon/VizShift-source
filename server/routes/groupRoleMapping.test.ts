/**
 * Task #137 — integration test for /api/admin/group-role-mapping
 * routes. Locks response shape, validates the audit-stamping contract
 * (every save emits `group_role_mapping_changed` with the structured
 * diff payload), and exercises the effective-permissions resolver
 * against an in-memory merged map.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";
import express from "express";
import request from "supertest";

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock("../middleware/errorHandler", () => ({
  asyncHandler:
    (fn: (req: Request, res: Response, next: NextFunction) => unknown) =>
    (req: Request, res: Response, next: NextFunction) =>
      Promise.resolve(fn(req, res, next)).catch(next),
}));

const auditCalls: Array<{ action: string; details: Record<string, unknown> | null }> = [];
vi.mock("../audit/chain", () => ({
  appendAuditLog: vi.fn().mockImplementation((row: { action: string; details: Record<string, unknown> | null }) => {
    auditCalls.push({ action: row.action, details: row.details });
    return Promise.resolve(undefined);
  }),
}));

let storedConfig: { map: Record<string, string>; defaultRole: string | null } | null = null;
let storedMeta: { updatedAt: Date; updatedBy: string | null } = {
  updatedAt: new Date("2026-05-10T00:00:00Z"),
  updatedBy: null,
};

vi.mock("../services/groupRoleMappingSettings", async () => {
  const actual = await vi.importActual<
    typeof import("./../services/groupRoleMappingSettings")
  >("../services/groupRoleMappingSettings");
  return {
    ...actual,
    loadGroupRoleMappingMeta: vi.fn().mockImplementation(async () => ({
      configured: storedConfig !== null,
      config: storedConfig ?? { map: {}, defaultRole: null },
      updatedAt: storedConfig ? storedMeta.updatedAt.toISOString() : null,
      updatedBy: storedConfig ? storedMeta.updatedBy : null,
    })),
    loadMergedRoleMap: vi.fn().mockImplementation(async () => ({
      map: { ...(storedConfig?.map ?? {}), env_only_group: "viewer" },
      defaultRole: (storedConfig?.defaultRole as "admin" | "analyst" | "viewer") ?? "viewer",
      sources: { env: { env_only_group: "viewer" }, stored: storedConfig?.map ?? {} },
    })),
    saveGroupRoleMappingConfig: vi.fn().mockImplementation(async (cfg, who) => {
      storedConfig = cfg;
      storedMeta = { updatedAt: new Date(), updatedBy: who };
    }),
    clearGroupRoleMappingConfig: vi.fn().mockImplementation(async () => {
      storedConfig = null;
    }),
  };
});

let auditRows: Array<Record<string, unknown>> = [];
function resetAuditRows() {
  auditRows = [
    {
      id: "h1",
      action: "group_role_mapping_changed",
      username: "alice",
      ipAddress: "10.0.0.1",
      details: { op: "saved", diff: { added: { x: "admin" }, removed: {}, changed: {}, defaultRoleBefore: null, defaultRoleAfter: null } },
      createdAt: new Date("2026-05-10T01:00:00Z"),
    },
    {
      id: "h2",
      action: "ad_domain_updated",
      username: "bob",
      ipAddress: "10.0.0.2",
      details: {},
      createdAt: new Date("2026-05-09T01:00:00Z"),
    },
  ];
}
resetAuditRows();
vi.mock("../storage", () => ({
  storage: {
    getAuditLogs: vi.fn().mockImplementation(
      async (opts?: { limit?: number; offset?: number; action?: string; createdBefore?: Date }) => {
        let rows = [...auditRows].sort(
          (a, b) =>
            new Date(b.createdAt as string | Date).getTime() -
            new Date(a.createdAt as string | Date).getTime(),
        );
        if (opts?.action) rows = rows.filter((r) => r.action === opts.action);
        if (opts?.createdBefore) {
          const cutoff = opts.createdBefore.getTime();
          rows = rows.filter(
            (r) => new Date(r.createdAt as string | Date).getTime() <= cutoff,
          );
        }
        const offset = opts?.offset ?? 0;
        if (opts?.limit != null) rows = rows.slice(offset, offset + opts.limit);
        return rows;
      },
    ),
    getUserByUsername: vi.fn().mockImplementation(async (u: string) =>
      u === "jdoe" ? { id: "u-1", username: "jdoe", role: "viewer" } : null,
    ),
  },
}));

import { registerGroupRoleMappingRoutes } from "./groupRoleMapping";

beforeEach(() => {
  storedConfig = null;
  storedMeta = { updatedAt: new Date("2026-05-10T00:00:00Z"), updatedBy: null };
  auditCalls.length = 0;
  resetAuditRows();
});

function makeApp() {
  const app = express();
  app.use(express.json());
  registerGroupRoleMappingRoutes(app);
  return app;
}

describe("/api/admin/group-role-mapping routes", () => {
  it("GET returns env-only state when no override is saved", async () => {
    const app = makeApp();
    const res = await request(app).get("/api/admin/group-role-mapping").expect(200);
    expect(res.body.configured).toBe(false);
    expect(res.body.merged.sources.env).toEqual({ env_only_group: "viewer" });
    expect(res.body.merged.sources.stored).toEqual({});
  });

  it("PUT saves the override and audits the diff", async () => {
    const app = makeApp();
    const res = await request(app)
      .put("/api/admin/group-role-mapping")
      .send({ map: { admins: "admin" }, defaultRole: "viewer" })
      .expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.diff.added).toEqual({ admins: "admin" });
    expect(res.body.merged.sources.stored).toEqual({ admins: "admin" });
    expect(auditCalls).toHaveLength(1);
    expect(auditCalls[0].action).toBe("group_role_mapping_changed");
    expect(auditCalls[0].details).toMatchObject({
      op: "saved",
      diff: { added: { admins: "admin" } },
    });
  });

  it("PUT rejects an invalid role", async () => {
    const app = makeApp();
    await request(app)
      .put("/api/admin/group-role-mapping")
      .send({ map: { admins: "superuser" } })
      .expect(400);
    expect(auditCalls).toHaveLength(0);
  });

  it("DELETE clears the override and audits", async () => {
    storedConfig = { map: { admins: "admin" }, defaultRole: null };
    const app = makeApp();
    const res = await request(app).delete("/api/admin/group-role-mapping").expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.diff.removed).toEqual({ admins: "admin" });
    expect(auditCalls[0].action).toBe("group_role_mapping_changed");
    expect(auditCalls[0].details).toMatchObject({ op: "cleared" });
  });

  it("history endpoint filters audit rows for our action only", async () => {
    const app = makeApp();
    const res = await request(app).get("/api/admin/group-role-mapping/history").expect(200);
    expect(res.body.history).toHaveLength(1);
    expect(res.body.history[0].id).toBe("h1");
    expect(res.body.history[0].username).toBe("alice");
  });

  it("effective endpoint resolves a role and reports drift", async () => {
    storedConfig = { map: { admins: "admin" }, defaultRole: null };
    const app = makeApp();
    const res = await request(app)
      .post("/api/admin/group-role-mapping/effective")
      .send({ groups: ["admins"], username: "jdoe" })
      .expect(200);
    expect(res.body.resolved).toBe("admin");
    expect(res.body.matchedGroup).toBe("admins");
    expect(res.body.defaultRoleApplied).toBe(false);
    expect(res.body.storedRole).toBe("viewer");
    expect(res.body.drift).toBe(true);
  });

  it("effective endpoint falls back to default when nothing matches", async () => {
    const app = makeApp();
    const res = await request(app)
      .post("/api/admin/group-role-mapping/effective")
      .send({ groups: ["nonexistent"] })
      .expect(200);
    expect(res.body.resolved).toBe("viewer");
    expect(res.body.matchedGroup).toBeNull();
    expect(res.body.defaultRoleApplied).toBe(true);
    expect(res.body.drift).toBe(false);
  });

  it("effective endpoint validates the input shape", async () => {
    const app = makeApp();
    await request(app)
      .post("/api/admin/group-role-mapping/effective")
      .send({ groups: "not-an-array" })
      .expect(400);
  });

  it("effective endpoint with asOf reconstructs the historical map from the audit chain", async () => {
    // Audit chain: at T1 someone saved {ops_team: 'analyst'}; at T2 someone
    // saved {ops_team: 'admin'}. Querying asOf between T1 and T2 must
    // resolve ops_team → analyst, NOT the current admin.
    auditRows = [
      {
        id: "ha1",
        action: "group_role_mapping_changed",
        username: "alice",
        details: { op: "saved", after: { map: { ops_team: "analyst" }, defaultRole: null } },
        createdAt: new Date("2026-05-01T00:00:00Z"),
      },
      {
        id: "ha2",
        action: "group_role_mapping_changed",
        username: "alice",
        details: { op: "saved", after: { map: { ops_team: "admin" }, defaultRole: null } },
        createdAt: new Date("2026-05-09T00:00:00Z"),
      },
    ];
    const app = makeApp();
    const res = await request(app)
      .post("/api/admin/group-role-mapping/effective")
      .send({ groups: ["ops_team"], asOf: "2026-05-05T00:00:00Z" })
      .expect(200);
    expect(res.body.historical).toBe(true);
    expect(res.body.asOf).toBe("2026-05-05T00:00:00.000Z");
    expect(res.body.resolved).toBe("analyst");
    expect(res.body.matchedGroup).toBe("ops_team");
    expect(res.body.drift).toBe(false); // historical never reports drift
  });

  it("history + asOf survive high-volume unrelated audit traffic", async () => {
    // Simulate 5000 unrelated audit rows interleaved with two real
    // mapping events. Storage filtering must keep both paths correct
    // even when an unfiltered LIMIT 500 / 5000 sweep would lose the
    // mapping events entirely.
    const noise = Array.from({ length: 5000 }, (_, i) => ({
      id: `noise-${i}`,
      action: "user_login",
      username: "noise",
      details: {},
      createdAt: new Date(Date.UTC(2026, 4, 6, 0, 0, i % 60)),
    }));
    auditRows = [
      ...noise,
      {
        id: "ha1",
        action: "group_role_mapping_changed",
        username: "alice",
        details: { op: "saved", after: { map: { ops_team: "analyst" }, defaultRole: null } },
        createdAt: new Date("2026-05-01T00:00:00Z"),
      },
      {
        id: "ha2",
        action: "group_role_mapping_changed",
        username: "alice",
        details: { op: "saved", diff: { added: { ops_team: "admin" }, removed: {}, changed: {}, defaultRoleBefore: null, defaultRoleAfter: null }, after: { map: { ops_team: "admin" }, defaultRole: null } },
        createdAt: new Date("2026-05-09T00:00:00Z"),
      },
    ];
    const app = makeApp();
    const histRes = await request(app).get("/api/admin/group-role-mapping/history").expect(200);
    expect(histRes.body.history).toHaveLength(2);
    expect(histRes.body.history.map((h: { id: string }) => h.id)).toEqual(["ha2", "ha1"]);
    const effRes = await request(app)
      .post("/api/admin/group-role-mapping/effective")
      .send({ groups: ["ops_team"], asOf: "2026-05-05T00:00:00Z" })
      .expect(200);
    expect(effRes.body.resolved).toBe("analyst");
  });

  it("effective endpoint with asOf rejects an invalid timestamp", async () => {
    const app = makeApp();
    await request(app)
      .post("/api/admin/group-role-mapping/effective")
      .send({ groups: ["x"], asOf: "not-a-date" })
      .expect(400);
  });
});
