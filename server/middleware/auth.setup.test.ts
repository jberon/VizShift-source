/**
 * Sprint #15 turn 8 — coverage push for setupAuth().
 *
 * The pure middleware (requireAuth/requireRole/requireMinRole) and the
 * password helpers are already exercised by auth.test.ts and
 * auth.passwords.test.ts. This file covers the previously-untested setupAuth
 * function: session middleware wiring, the LocalStrategy verify callback
 * (success / wrong-password / unknown-user / thrown-error branches), and
 * passport.serializeUser / deserializeUser.
 *
 * connect-mssql-v2 is mocked so we don't touch a real SQL Server; all
 * coverage targets are pure JS branches inside auth.ts. (The legacy
 * connect-pg-simple mock was retired with the Postgres → SQL Server port.)
 *
 * The MSSQL config loader is also mocked so setupAuth() can construct the
 * (mocked) store without MSSQL_CONNECTION_STRING being set in the test env.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import session from "express-session";
import passport from "passport";
import request from "supertest";

vi.mock("connect-mssql-v2", () => ({
  default: class FakeMSSQLStore extends session.Store {
    private sessions = new Map<string, any>();
    constructor(_config: any, _opts?: any) { super(); }
    get(sid: string, cb: any) { cb(null, this.sessions.get(sid) ?? null); }
    set(sid: string, sess: any, cb: any) { this.sessions.set(sid, sess); cb(null); }
    destroy(sid: string, cb: any) { this.sessions.delete(sid); cb(null); }
    touch(_sid: string, _sess: any, cb: any) { cb(null); }
  },
}));

vi.mock("../db.mssql", () => ({
  loadMssqlConfig: () => ({
    server: "localhost",
    port: 1433,
    user: "test",
    password: "test",
    database: "test",
    encrypt: false,
    trustServerCertificate: true,
  }),
}));

const { storageMock } = vi.hoisted(() => ({
  storageMock: {
    getUserByUsername: vi.fn(),
    getUser: vi.fn(),
  },
}));
vi.mock("../storage", () => ({ storage: storageMock }));

import { setupAuth, hashPassword } from "./auth";

beforeEach(() => {
  Object.values(storageMock).forEach((fn) => fn.mockReset());
  // Wipe only the "local" strategy between tests so each setupAuth call
  // re-registers cleanly. The internal "session" strategy added by
  // passport.session() must be preserved for session-backed routes to work.
  try {
    passport.unuse("local");
  } catch {
    /* not registered yet */
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.SESSION_SECRET;
});

function buildApp() {
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.use(express.json());
  setupAuth(app);
  app.post("/login", (req, res, next) => {
    passport.authenticate("local", (err: any, user: any) => {
      if (err) return res.status(500).json({ error: String(err.message || err) });
      if (!user) return res.status(401).json({ error: "bad creds" });
      req.login(user, (e) => (e ? res.status(500).json({ error: e.message }) : res.json({ ok: true })));
    })(req, res, next);
  });
  app.get("/me", (req, res, next) => {
    // Force deserialization error/false path to be observable as a status code.
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ error: "unauth" });
      res.json({ user: req.user });
    } catch (e) {
      next(e);
    }
  });
  // Express error handler so deserialize errors come back as 500 (not socket hangup).
  app.use((err: any, _req: any, res: any, _next: any) => {
    res.status(500).json({ error: String(err?.message || err) });
  });
  return app;
}

describe("setupAuth — LocalStrategy", () => {
  it("authenticates a valid username/password and serializes/deserializes the user", async () => {
    const password = "correct-horse-battery-staple";
    const hashed = await hashPassword(password);
    storageMock.getUserByUsername.mockResolvedValue({
      id: "user-1",
      username: "alice",
      password: hashed,
      role: "analyst",
      email: "alice@x.com",
      department: "Cardiology",
    });
    storageMock.getUser.mockResolvedValue({
      id: "user-1",
      username: "alice",
      password: hashed,
      role: "analyst",
      email: "alice@x.com",
      department: "Cardiology",
    });

    const app = buildApp();
    const agent = request.agent(app);

    const login = await agent.post("/login").send("username=alice&password=" + password);
    expect(login.status).toBe(200);
    expect(login.body).toEqual({ ok: true });

    // Hitting /me forces deserializeUser to run via the session cookie.
    const me = await agent.get("/me");
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ id: "user-1", username: "alice", role: "analyst" });
    expect(storageMock.getUser).toHaveBeenCalledWith("user-1");
  });

  it("rejects with 401 when the user does not exist", async () => {
    storageMock.getUserByUsername.mockResolvedValue(undefined);
    const app = buildApp();
    const res = await request(app).post("/login").send("username=ghost&password=anything");
    expect(res.status).toBe(401);
  });

  it("rejects with 401 when the password is wrong", async () => {
    const hashed = await hashPassword("correct");
    storageMock.getUserByUsername.mockResolvedValue({
      id: "u1", username: "alice", password: hashed, role: "viewer", email: null, department: null,
    });
    const app = buildApp();
    const res = await request(app).post("/login").send("username=alice&password=wrong");
    expect(res.status).toBe(401);
  });

  it("propagates storage errors through passport so the request fails", async () => {
    storageMock.getUserByUsername.mockRejectedValue(new Error("db unreachable"));
    const app = buildApp();
    // Express's default error handler returns 500.
    const res = await request(app).post("/login").send("username=alice&password=x");
    expect(res.status).toBe(500);
  });

  it("deserializeUser returns 401 when the session references a user that no longer exists", async () => {
    const password = "pw";
    const hashed = await hashPassword(password);
    const userRow = {
      id: "u9", username: "deleted", password: hashed, role: "viewer", email: null, department: null,
    };
    storageMock.getUserByUsername.mockResolvedValue(userRow);
    // Login path uses getUserByUsername; deserialize uses getUser → return
    // undefined to simulate the user being deleted after the session existed.
    storageMock.getUser.mockResolvedValue(undefined);

    const app = buildApp();
    const agent = request.agent(app);
    await agent.post("/login").send("username=deleted&password=" + password);

    // Now simulate the user being deleted between requests.
    const res = await agent.get("/me");
    expect(res.status).toBe(401);
  });

  it("deserializeUser surfaces storage errors", async () => {
    const password = "pw";
    const hashed = await hashPassword(password);
    const userRow = {
      id: "u10", username: "alice", password: hashed, role: "viewer", email: null, department: null,
    };
    storageMock.getUserByUsername.mockResolvedValue(userRow);
    storageMock.getUser.mockRejectedValue(new Error("pg gone"));

    const app = buildApp();
    const agent = request.agent(app);
    await agent.post("/login").send("username=alice&password=" + password);

    const res = await agent.get("/me");
    expect(res.status).toBe(500);
  });
});

describe("setupAuth — session secret handling", () => {
  it("uses SESSION_SECRET when set", () => {
    process.env.SESSION_SECRET = "explicit-secret";
    const app = express();
    expect(() => setupAuth(app)).not.toThrow();
  });

  it("throws when SESSION_SECRET is missing in production", () => {
    delete process.env.SESSION_SECRET;
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const app = express();
      expect(() => setupAuth(app)).toThrow(/SESSION_SECRET/);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("falls back to a dev secret outside production when SESSION_SECRET is unset", () => {
    delete process.env.SESSION_SECRET;
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "development";
    try {
      const app = express();
      expect(() => setupAuth(app)).not.toThrow();
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });
});
