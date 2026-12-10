import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Task #412 — route wiring for collision endpoints: auth gates in the right
 * order, dismissal validation (404 unknown file, 409 stale signature), and
 * the audit trail on both mutations.
 */

vi.mock("../middleware/auth", () => {
  const adminGate = vi.fn((_req: any, _res: any, next: any) => next());
  return {
    requireAuth: vi.fn((_req: any, _res: any, next: any) => next()),
    requireMinRole: vi.fn(() => adminGate),
    __adminGate: adminGate,
  };
});

vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: any) => fn,
}));

vi.mock("../services/qvdCollisionDetector", () => ({
  buildQvdCollisionGroups: vi.fn(),
}));

vi.mock("../storage", () => ({
  storage: {
    upsertQvdCollisionDismissal: vi.fn(),
    deleteQvdCollisionDismissal: vi.fn(),
  },
}));

vi.mock("../audit/chain", () => ({
  appendAuditLog: vi.fn(),
}));

vi.mock("../lib/reqContext", () => ({
  safeReqIp: vi.fn(() => "10.0.0.1"),
  safeReqHeader: vi.fn(() => "vitest-agent"),
}));

import { registerQvdCollisionRoutes } from "./qvdCollisions";
import { buildQvdCollisionGroups } from "../services/qvdCollisionDetector";
import { storage } from "../storage";
import { appendAuditLog } from "../audit/chain";
import * as authModule from "../middleware/auth";

const mockBuild = vi.mocked(buildQvdCollisionGroups);
const mockUpsert = vi.mocked(storage.upsertQvdCollisionDismissal);
const mockDelete = vi.mocked(storage.deleteQvdCollisionDismissal);
const mockAudit = vi.mocked(appendAuditLog);
const requireAuth = authModule.requireAuth;
const requireMinRole = vi.mocked(authModule.requireMinRole);
const adminGate = (authModule as any).__adminGate;

const SIGNATURE = "f".repeat(64);

function group(over: Record<string, unknown> = {}) {
  return {
    basename: "Sales.qvd",
    basenameLower: "sales.qvd",
    reasons: ["directories"],
    dirs: [{ dirPath: "finance/data", jobCount: 2 }],
    dirsOmitted: 0,
    uploads: [],
    uploadsOmitted: 0,
    signature: SIGNATURE,
    dismissed: false,
    previouslyDismissed: false,
    dismissedBy: null,
    dismissedAt: null,
    dismissalNote: null,
    matchingRegistryEntryIds: ["entry-1"],
    ...over,
  } as any;
}

function collectRoutes() {
  const routes: Record<string, any[]> = {};
  const app = {
    get: (path: string, ...handlers: any[]) => {
      routes[`GET ${path}`] = handlers;
    },
    post: (path: string, ...handlers: any[]) => {
      routes[`POST ${path}`] = handlers;
    },
    delete: (path: string, ...handlers: any[]) => {
      routes[`DELETE ${path}`] = handlers;
    },
  } as any;
  registerQvdCollisionRoutes(app);
  return routes;
}

function fakeRes() {
  const res: any = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  return res;
}

const adminReq = (body: unknown, params: Record<string, string> = {}) => ({
  body,
  params,
  user: { id: "admin-id", username: "admin-user" },
});

beforeEach(() => {
  vi.clearAllMocks();
  mockBuild.mockResolvedValue([group()]);
  mockUpsert.mockResolvedValue(undefined as any);
  mockDelete.mockResolvedValue(true);
});

describe("GET /api/qvd-collisions", () => {
  it("requires auth first and returns the computed groups", async () => {
    const routes = collectRoutes();
    const chain = routes["GET /api/qvd-collisions"];
    expect(chain[0]).toBe(requireAuth);
    const res = fakeRes();
    await chain[chain.length - 1]({}, res);
    expect(res.json).toHaveBeenCalledWith({ collisions: [group()] });
  });
});

describe("POST /api/admin/qvd-collisions/dismiss", () => {
  function dismissHandler() {
    const routes = collectRoutes();
    const chain = routes["POST /api/admin/qvd-collisions/dismiss"];
    expect(requireMinRole).toHaveBeenCalledWith("admin");
    expect(chain[0]).toBe(adminGate);
    return chain[chain.length - 1] as (req: any, res: any) => Promise<void>;
  }

  it("rejects malformed bodies with 400", async () => {
    const handler = dismissHandler();
    const res = fakeRes();
    await handler(adminReq({ signature: "nope" }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockAudit).not.toHaveBeenCalled();
  });

  it("404s when no collision group exists for the file", async () => {
    const handler = dismissHandler();
    const res = fakeRes();
    await handler(adminReq({ basenameLower: "other.qvd" }), res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("409s with the current signature when the evidence changed", async () => {
    const handler = dismissHandler();
    const res = fakeRes();
    await handler(
      adminReq({ basenameLower: "sales.qvd", signature: "0".repeat(64) }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ currentSignature: SIGNATURE }),
    );
    expect(mockUpsert).not.toHaveBeenCalled();
    expect(mockAudit).not.toHaveBeenCalled();
  });

  it("stores the dismissal and audits it (case-insensitive basename + signature)", async () => {
    const handler = dismissHandler();
    const res = fakeRes();
    await handler(
      adminReq({
        basenameLower: "SALES.QVD",
        signature: SIGNATURE.toUpperCase(),
        note: "same extract",
      }),
      res,
    );
    expect(mockUpsert).toHaveBeenCalledWith({
      basenameLower: "sales.qvd",
      signature: SIGNATURE,
      dismissedBy: "admin-id",
      note: "same extract",
    });
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "qvd_registry_changed",
        username: "admin-user",
        details: expect.objectContaining({
          op: "collision_dismissed",
          basenameLower: "sales.qvd",
          note: "same extract",
        }),
        ipAddress: "10.0.0.1",
        userAgent: "vitest-agent",
      }),
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, basenameLower: "sales.qvd" }),
    );
  });

  it("allows dismissal without a signature (no concurrency token)", async () => {
    const handler = dismissHandler();
    const res = fakeRes();
    await handler(adminReq({ basenameLower: "sales.qvd" }), res);
    expect(mockUpsert).toHaveBeenCalledWith(
      expect.objectContaining({ basenameLower: "sales.qvd", signature: SIGNATURE }),
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
  });
});

describe("DELETE /api/admin/qvd-collisions/dismiss/:basenameLower", () => {
  function undismissHandler() {
    const routes = collectRoutes();
    const chain = routes["DELETE /api/admin/qvd-collisions/dismiss/:basenameLower"];
    expect(chain[0]).toBe(adminGate);
    return chain[chain.length - 1] as (req: any, res: any) => Promise<void>;
  }

  it("404s when there is nothing to undo — and does not audit", async () => {
    mockDelete.mockResolvedValue(false);
    const handler = undismissHandler();
    const res = fakeRes();
    await handler(adminReq({}, { basenameLower: "ghost.qvd" }), res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(mockAudit).not.toHaveBeenCalled();
  });

  it("removes the dismissal (trimmed, lowercased) and audits the undo", async () => {
    const handler = undismissHandler();
    const res = fakeRes();
    await handler(adminReq({}, { basenameLower: "  SALES.qvd " }), res);
    expect(mockDelete).toHaveBeenCalledWith("sales.qvd");
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({ op: "collision_undismissed" }),
      }),
    );
    expect(res.json).toHaveBeenCalledWith({ ok: true });
  });

  it("rejects oversized names with 400", async () => {
    const handler = undismissHandler();
    const res = fakeRes();
    await handler(adminReq({}, { basenameLower: "x".repeat(451) }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockDelete).not.toHaveBeenCalled();
  });
});
