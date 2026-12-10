import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

// Public-route stand-in: /api/auth/login and /api/health are public,
// everything else is gated (mirrors the real allowlist shape).
vi.mock("./apiAuthGate", () => ({
  isPublicApiRoute: (_method: string, path: string) =>
    path.startsWith("/api/auth/login") || path.startsWith("/api/health"),
}));

import {
  sessionPolicy,
  getSessionPolicy,
  stampSessionLogin,
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_ABSOLUTE_TIMEOUT_MS,
} from "./sessionPolicy";

function makeRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response & { status: ReturnType<typeof vi.fn>; json: ReturnType<typeof vi.fn> };
}

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    method: "GET",
    path: "/api/jobs",
    isAuthenticated: vi.fn(() => true),
    session: {},
    logout: vi.fn((cb: (err?: Error) => void) => cb()),
    ...overrides,
  } as unknown as Request;
}

const origEnv = { ...process.env };

beforeEach(() => {
  delete process.env.SESSION_IDLE_TIMEOUT_MS;
  delete process.env.SESSION_ABSOLUTE_TIMEOUT_MS;
});

afterEach(() => {
  process.env = { ...origEnv };
  vi.useRealTimers();
});

describe("getSessionPolicy", () => {
  it("defaults to 30 min idle / 12 h absolute", () => {
    expect(getSessionPolicy()).toEqual({
      idleMs: DEFAULT_IDLE_TIMEOUT_MS,
      absoluteMs: DEFAULT_ABSOLUTE_TIMEOUT_MS,
    });
  });

  it("honors explicit values and the 0 opt-out", () => {
    process.env.SESSION_IDLE_TIMEOUT_MS = "60000";
    process.env.SESSION_ABSOLUTE_TIMEOUT_MS = "0";
    expect(getSessionPolicy()).toEqual({ idleMs: 60000, absoluteMs: 0 });
  });

  it("falls back to the safe default on garbage or negative values", () => {
    process.env.SESSION_IDLE_TIMEOUT_MS = "not-a-number";
    process.env.SESSION_ABSOLUTE_TIMEOUT_MS = "-5";
    expect(getSessionPolicy()).toEqual({
      idleMs: DEFAULT_IDLE_TIMEOUT_MS,
      absoluteMs: DEFAULT_ABSOLUTE_TIMEOUT_MS,
    });
  });
});

describe("stampSessionLogin", () => {
  it("stamps loginAt/lastSeenAt/loginMethod on the session", () => {
    const req = makeReq();
    stampSessionLogin(req, "oidc");
    const sess = req.session as any;
    expect(typeof sess.loginAt).toBe("number");
    expect(sess.lastSeenAt).toBe(sess.loginAt);
    expect(sess.loginMethod).toBe("oidc");
  });
});

describe("sessionPolicy middleware", () => {
  it("is a no-op for unauthenticated requests", () => {
    const req = makeReq({ isAuthenticated: vi.fn(() => false) });
    const res = makeRes();
    const next = vi.fn();
    sessionPolicy(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect((req.session as any).loginAt).toBeUndefined();
  });

  it("is a no-op when both knobs are 0 (documented opt-out)", () => {
    process.env.SESSION_IDLE_TIMEOUT_MS = "0";
    process.env.SESSION_ABSOLUTE_TIMEOUT_MS = "0";
    const req = makeReq();
    const res = makeRes();
    const next = vi.fn();
    sessionPolicy(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect((req.session as any).loginAt).toBeUndefined();
  });

  it("lazily backfills stamps for pre-feature sessions instead of killing them", () => {
    const req = makeReq();
    const res = makeRes();
    const next = vi.fn();
    sessionPolicy(req, res, next);
    expect(next).toHaveBeenCalledOnce();
    expect(typeof (req.session as any).loginAt).toBe("number");
    expect((req.session as any).lastSeenAt).toBe((req.session as any).loginAt);
    expect(res.status).not.toHaveBeenCalled();
  });

  it("expires with SESSION_EXPIRED_ABSOLUTE past the absolute cap even when recently active", () => {
    const now = Date.now();
    const req = makeReq({
      session: {
        loginAt: now - DEFAULT_ABSOLUTE_TIMEOUT_MS - 1000,
        lastSeenAt: now - 1000, // active seconds ago — absolute cap wins anyway
      },
    });
    const res = makeRes();
    const next = vi.fn();
    sessionPolicy(req, res, next);
    expect(req.logout).toHaveBeenCalledOnce();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "SESSION_EXPIRED_ABSOLUTE" }),
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("expires with SESSION_EXPIRED_IDLE past the idle window", () => {
    const now = Date.now();
    const req = makeReq({
      session: {
        loginAt: now - 60_000,
        lastSeenAt: now - DEFAULT_IDLE_TIMEOUT_MS - 1000,
      },
    });
    const res = makeRes();
    const next = vi.fn();
    sessionPolicy(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "SESSION_EXPIRED_IDLE" }),
    );
  });

  it("still logs out but passes through (no 401) on public paths with an expired session", () => {
    const now = Date.now();
    const req = makeReq({
      path: "/api/health",
      session: { loginAt: now - 60_000, lastSeenAt: now - DEFAULT_IDLE_TIMEOUT_MS - 1000 },
    });
    const res = makeRes();
    const next = vi.fn();
    sessionPolicy(req, res, next);
    expect(req.logout).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();
  });

  it("passes through (no 401) on non-API page loads with an expired session", () => {
    const now = Date.now();
    const req = makeReq({
      path: "/settings",
      session: { loginAt: now - 60_000, lastSeenAt: now - DEFAULT_IDLE_TIMEOUT_MS - 1000 },
    });
    const res = makeRes();
    const next = vi.fn();
    sessionPolicy(req, res, next);
    expect(res.status).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledOnce();
  });

  it("still returns the 401 shape even if req.logout errors", () => {
    const now = Date.now();
    const req = makeReq({
      logout: vi.fn((cb: (err?: Error) => void) => cb(new Error("store down"))),
      session: { loginAt: now - 60_000, lastSeenAt: now - DEFAULT_IDLE_TIMEOUT_MS - 1000 },
    });
    const res = makeRes();
    const next = vi.fn();
    sessionPolicy(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it("refreshes lastSeenAt on a mutating non-public /api request (activity)", () => {
    const now = Date.now();
    const stale = now - 60_000;
    const req = makeReq({
      method: "POST",
      path: "/api/jobs",
      session: { loginAt: now - 120_000, lastSeenAt: stale },
    });
    sessionPolicy(req, makeRes(), vi.fn());
    expect((req.session as any).lastSeenAt).toBeGreaterThan(stale);
  });

  it("does NOT refresh lastSeenAt on a GET (polling must not keep sessions alive)", () => {
    const now = Date.now();
    const stale = now - 60_000;
    const req = makeReq({
      method: "GET",
      path: "/api/conversion-jobs",
      session: { loginAt: now - 120_000, lastSeenAt: stale },
    });
    sessionPolicy(req, makeRes(), vi.fn());
    expect((req.session as any).lastSeenAt).toBe(stale);
  });

  it("does NOT refresh lastSeenAt on a public mutating route", () => {
    const now = Date.now();
    const stale = now - 60_000;
    const req = makeReq({
      method: "POST",
      path: "/api/auth/login",
      session: { loginAt: now - 120_000, lastSeenAt: stale },
    });
    sessionPolicy(req, makeRes(), vi.fn());
    expect((req.session as any).lastSeenAt).toBe(stale);
  });

  it("treats the heartbeat as activity (it is a mutating, non-public route)", () => {
    const now = Date.now();
    const stale = now - 60_000;
    const req = makeReq({
      method: "POST",
      path: "/api/auth/heartbeat",
      session: { loginAt: now - 120_000, lastSeenAt: stale },
    });
    sessionPolicy(req, makeRes(), vi.fn());
    expect((req.session as any).lastSeenAt).toBeGreaterThan(stale);
  });

  it("idle check uses loginAt when lastSeenAt is missing", () => {
    const now = Date.now();
    const req = makeReq({
      session: { loginAt: now - DEFAULT_IDLE_TIMEOUT_MS - 1000 },
    });
    const res = makeRes();
    sessionPolicy(req, res, vi.fn());
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "SESSION_EXPIRED_IDLE" }),
    );
  });

  it("disabled idle check (0) still enforces the absolute cap", () => {
    process.env.SESSION_IDLE_TIMEOUT_MS = "0";
    const now = Date.now();
    const req = makeReq({
      session: {
        loginAt: now - DEFAULT_ABSOLUTE_TIMEOUT_MS - 1000,
        lastSeenAt: now - DEFAULT_ABSOLUTE_TIMEOUT_MS - 1000,
      },
    });
    const res = makeRes();
    sessionPolicy(req, res, vi.fn());
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "SESSION_EXPIRED_ABSOLUTE" }),
    );
  });
});
