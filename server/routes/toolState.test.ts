/**
 * Task #286 — unit tests for the per-user tool-state routes.
 *
 * Hermetic: storage / auth middleware are mocked, mirroring
 * invitations.test.ts. What we verify is the ROUTE contract:
 *   • `userKey` is derived from the session ONLY — a client-supplied
 *     userId in body/query can never widen access (per-user isolation).
 *   • toolKey validation (400), payload shape (400), size cap (413).
 *   • Corrupt persisted JSON degrades to `state: null` instead of 500.
 *   • The AUTH_DISABLED synthetic id "anonymous" is a valid user key.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

vi.mock("../storage", () => ({
  storage: {
    getUserToolState: vi.fn(),
    upsertUserToolState: vi.fn(),
  },
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) => next(),
}));

vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));

import { storage } from "../storage";
import { registerToolStateRoutes } from "./toolState";
import { TOOL_STATE_MAX_BYTES } from "@shared/schema";

function captureHandlers() {
  const handlers: Record<string, Function> = {};
  const app: any = {};
  for (const method of ["get", "post", "put", "patch", "delete"]) {
    app[method] = (path: string, ...fns: Function[]) => {
      handlers[`${method.toUpperCase()} ${path}`] = fns[fns.length - 1];
    };
  }
  registerToolStateRoutes(app);
  return handlers;
}

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response & { status: any; json: any };
}

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    params: {},
    query: {},
    body: {},
    user: { id: "11111111-1111-1111-1111-111111111111", role: "analyst" },
    ...overrides,
  } as unknown as Request;
}

const SESSION_USER = "11111111-1111-1111-1111-111111111111";

describe("tool-state routes", () => {
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    handlers = captureHandlers();
  });

  it("registers exactly the GET and PUT routes", () => {
    expect(Object.keys(handlers).sort()).toEqual([
      "GET /api/tool-state/:toolKey",
      "PUT /api/tool-state/:toolKey",
    ]);
  });

  describe("GET /api/tool-state/:toolKey", () => {
    it("400s on an invalid tool key (uppercase / underscore / traversal)", async () => {
      for (const bad of ["BAD_KEY", "has_underscore", "../etc", "-leading", "a".repeat(65), ""]) {
        const res = createMockRes();
        await handlers["GET /api/tool-state/:toolKey"](
          makeReq({ params: { toolKey: bad } }),
          res,
        );
        expect(res.status).toHaveBeenCalledWith(400);
      }
      expect(storage.getUserToolState).not.toHaveBeenCalled();
    });

    it("401s when the session has no usable user id", async () => {
      const res = createMockRes();
      await handlers["GET /api/tool-state/:toolKey"](
        makeReq({ params: { toolKey: "tco-calculator" }, user: undefined }),
        res,
      );
      expect(res.status).toHaveBeenCalledWith(401);
      expect(storage.getUserToolState).not.toHaveBeenCalled();
    });

    it("derives userKey from the session, never from query/body", async () => {
      vi.mocked(storage.getUserToolState).mockResolvedValue(undefined);
      const res = createMockRes();
      await handlers["GET /api/tool-state/:toolKey"](
        makeReq({
          params: { toolKey: "tco-calculator" },
          query: { userId: "someone-else" },
          body: { userKey: "someone-else" },
        }),
        res,
      );
      expect(storage.getUserToolState).toHaveBeenCalledWith(SESSION_USER, "tco-calculator");
    });

    it("returns state:null when nothing is saved", async () => {
      vi.mocked(storage.getUserToolState).mockResolvedValue(undefined);
      const res = createMockRes();
      await handlers["GET /api/tool-state/:toolKey"](
        makeReq({ params: { toolKey: "tco-calculator" } }),
        res,
      );
      expect(res.json).toHaveBeenCalledWith({
        toolKey: "tco-calculator",
        state: null,
        revision: 0,
        updatedAt: null,
      });
    });

    it("parses and returns saved JSON state", async () => {
      const updatedAt = new Date("2026-07-08T12:00:00Z");
      vi.mocked(storage.getUserToolState).mockResolvedValue({
        userKey: SESSION_USER,
        toolKey: "tco-calculator",
        state: JSON.stringify({ qlikUsers: 300 }),
        revision: 4,
        updatedAt,
      });
      const res = createMockRes();
      await handlers["GET /api/tool-state/:toolKey"](
        makeReq({ params: { toolKey: "tco-calculator" } }),
        res,
      );
      expect(res.json).toHaveBeenCalledWith({
        toolKey: "tco-calculator",
        state: { qlikUsers: 300 },
        revision: 4,
        updatedAt,
      });
    });

    it("degrades corrupt persisted JSON to state:null instead of 500", async () => {
      vi.mocked(storage.getUserToolState).mockResolvedValue({
        userKey: SESSION_USER,
        toolKey: "tco-calculator",
        state: "{not json",
        revision: 2,
        updatedAt: new Date(),
      });
      const res = createMockRes();
      await handlers["GET /api/tool-state/:toolKey"](
        makeReq({ params: { toolKey: "tco-calculator" } }),
        res,
      );
      expect(res.json).toHaveBeenCalledWith({
        toolKey: "tco-calculator",
        state: null,
        revision: 2,
        updatedAt: expect.any(Date),
      });
    });

    it('accepts the AUTH_DISABLED synthetic "anonymous" id as a user key', async () => {
      vi.mocked(storage.getUserToolState).mockResolvedValue(undefined);
      const res = createMockRes();
      await handlers["GET /api/tool-state/:toolKey"](
        makeReq({
          params: { toolKey: "guided-migration" },
          user: { id: "anonymous", role: "admin" },
        }),
        res,
      );
      expect(storage.getUserToolState).toHaveBeenCalledWith("anonymous", "guided-migration");
    });
  });

  describe("PUT /api/tool-state/:toolKey", () => {
    it("400s on an invalid tool key", async () => {
      const res = createMockRes();
      await handlers["PUT /api/tool-state/:toolKey"](
        makeReq({ params: { toolKey: "Not-Valid!" }, body: { state: {} } }),
        res,
      );
      expect(res.status).toHaveBeenCalledWith(400);
      expect(storage.upsertUserToolState).not.toHaveBeenCalled();
    });

    it("401s when the session has no usable user id", async () => {
      const res = createMockRes();
      await handlers["PUT /api/tool-state/:toolKey"](
        makeReq({ params: { toolKey: "tco-calculator" }, user: { id: "" }, body: { state: {} } }),
        res,
      );
      expect(res.status).toHaveBeenCalledWith(401);
      expect(storage.upsertUserToolState).not.toHaveBeenCalled();
    });

    it("400s when state is missing or not a plain object", async () => {
      for (const body of [{}, { state: [] }, { state: "str" }, { state: 42 }, { state: null }]) {
        const res = createMockRes();
        await handlers["PUT /api/tool-state/:toolKey"](
          makeReq({ params: { toolKey: "tco-calculator" }, body }),
          res,
        );
        expect(res.status).toHaveBeenCalledWith(400);
      }
      expect(storage.upsertUserToolState).not.toHaveBeenCalled();
    });

    it("413s when the serialized state exceeds TOOL_STATE_MAX_BYTES", async () => {
      const res = createMockRes();
      await handlers["PUT /api/tool-state/:toolKey"](
        makeReq({
          params: { toolKey: "tco-calculator" },
          body: { state: { blob: "x".repeat(TOOL_STATE_MAX_BYTES) }, expectedRevision: 0 },
        }),
        res,
      );
      expect(res.status).toHaveBeenCalledWith(413);
      expect(storage.upsertUserToolState).not.toHaveBeenCalled();
    });

    it("upserts under the SESSION user key even if the body smuggles one", async () => {
      vi.mocked(storage.upsertUserToolState).mockResolvedValue({
        saved: {
          userKey: SESSION_USER,
          toolKey: "tco-calculator",
          state: "{}",
          revision: 1,
          updatedAt: new Date("2026-07-08T12:00:00Z"),
        },
      });
      const res = createMockRes();
      await handlers["PUT /api/tool-state/:toolKey"](
        makeReq({
          params: { toolKey: "tco-calculator" },
          body: {
            state: { a: 1 },
            expectedRevision: 0,
            userKey: "victim-user",
            userId: "victim-user",
          },
        }),
        res,
      );
      expect(storage.upsertUserToolState).toHaveBeenCalledWith(
        SESSION_USER,
        "tco-calculator",
        JSON.stringify({ a: 1 }),
        0,
      );
      expect(res.json).toHaveBeenCalledWith({
        toolKey: "tco-calculator",
        state: { a: 1 },
        revision: 1,
        updatedAt: new Date("2026-07-08T12:00:00Z"),
      });
    });

    it("only persists the `state` document — extra body fields are dropped", async () => {
      vi.mocked(storage.upsertUserToolState).mockResolvedValue({
        saved: {
          userKey: SESSION_USER,
          toolKey: "guided-migration",
          state: "{}",
          revision: 3,
          updatedAt: new Date(),
        },
      });
      const res = createMockRes();
      await handlers["PUT /api/tool-state/:toolKey"](
        makeReq({
          params: { toolKey: "guided-migration" },
          body: { state: { step: 2 }, expectedRevision: 2, role: "admin" },
        }),
        res,
      );
      const serialized = vi.mocked(storage.upsertUserToolState).mock.calls[0][2];
      expect(JSON.parse(serialized)).toEqual({ step: 2 });
    });

    it("returns 409 with current state and revision on a stale write", async () => {
      const updatedAt = new Date("2026-07-08T12:00:00Z");
      vi.mocked(storage.upsertUserToolState).mockResolvedValue({
        conflict: {
          userKey: SESSION_USER,
          toolKey: "guided-migration",
          state: JSON.stringify({ step: 4 }),
          revision: 7,
          updatedAt,
        },
      });
      const res = createMockRes();
      await handlers["PUT /api/tool-state/:toolKey"](
        makeReq({
          params: { toolKey: "guided-migration" },
          body: { state: { step: 2 }, expectedRevision: 6 },
        }),
        res,
      );
      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith({
        error: "Tool state revision conflict",
        toolKey: "guided-migration",
        state: { step: 4 },
        revision: 7,
        updatedAt,
      });
    });
  });
});
