/**
 * Sprint #15 turn 8 — coverage push for the OIDC setup path.
 *
 * Existing oidc.test.ts only exercises the pure helpers (resolveRoleFromClaims,
 * readOidcConfigFromEnv). This file covers the previously untested ~60% of the
 * module: provisionUserFromOidc (JIT create + role sync) and setupOidc
 * (strategy registration, verify callback, route mounting).
 *
 * The dynamic import of `passport-openidconnect` is mocked so we can capture
 * the verify callback and drive it directly with synthetic profiles, exactly
 * the way the real strategy would after a successful token exchange.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import passport from "passport";
import request from "supertest";

const { capture, storageMock } = vi.hoisted(() => ({
  capture: {} as {
    options?: any;
    verify?: any;
    authenticateCalls: number;
    nextResult: "success" | "fail" | "error" | "redirect";
    nextUser: any;
  },
  storageMock: {
    getUserByUsername: vi.fn(),
    updateUserRole: vi.fn(),
    createUser: vi.fn(),
    getUser: vi.fn(),
  },
}));
capture.authenticateCalls = 0;
capture.nextResult = "redirect";

vi.mock("passport-openidconnect", () => {
  class FakeOidcStrategy {
    name = "oidc";
    constructor(options: any, verify: any) {
      capture.options = options;
      capture.verify = verify;
    }
    authenticate(this: any, _req: any) {
      capture.authenticateCalls += 1;
      switch (capture.nextResult) {
        case "success":
          return this.success(capture.nextUser);
        case "fail":
          return this.fail("no_user", 401);
        case "error":
          return this.error(new Error("idp_unreachable"));
        case "redirect":
        default:
          return this.redirect("https://login.example.com/authorize?client_id=id");
      }
    }
  }
  return { Strategy: FakeOidcStrategy };
});

vi.mock("../storage", () => ({ storage: storageMock }));

import { provisionUserFromOidc, setupOidc, type OidcConfig } from "./oidc";

const cfg: OidcConfig = {
  issuerUrl: "https://login.example.com",
  authorizationURL: "https://login.example.com/authorize",
  tokenURL: "https://login.example.com/token",
  userInfoURL: "https://login.example.com/userinfo",
  clientId: "id",
  clientSecret: "secret",
  callbackURL: "https://app/cb",
  scope: ["openid", "profile", "email"],
  rolesClaim: "groups",
  roleMap: { "qsh-admins": "admin", "qsh-analysts": "analyst" },
  defaultRole: "viewer",
};

beforeEach(() => {
  Object.values(storageMock).forEach((fn) => fn.mockReset());
  capture.options = undefined;
  capture.verify = undefined;
  capture.authenticateCalls = 0;
  capture.nextResult = "redirect";
  capture.nextUser = undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("provisionUserFromOidc", () => {
  it("creates a new user with a random hashed password on first login", async () => {
    storageMock.getUserByUsername.mockResolvedValue(undefined);
    storageMock.createUser.mockImplementation(async (u: any) => ({ id: "u1", ...u }));

    const result = await provisionUserFromOidc(
      { id: "sub-123", username: "alice@example.com", email: "alice@example.com", displayName: "Alice" },
      "analyst",
    );

    expect(storageMock.createUser).toHaveBeenCalledOnce();
    const created = storageMock.createUser.mock.calls[0][0];
    expect(created.username).toBe("alice@example.com");
    expect(created.role).toBe("analyst");
    expect(created.email).toBe("alice@example.com");
    // Password must be hashed (scrypt format: hex.salt) and never stored plain.
    expect(created.password).toMatch(/^[0-9a-f]+\.[0-9a-f]+$/);
    expect(result.id).toBe("u1");
  });

  it("falls back to oidc:<id> when no username/email is supplied", async () => {
    storageMock.getUserByUsername.mockResolvedValue(undefined);
    storageMock.createUser.mockImplementation(async (u: any) => ({ id: "u2", ...u }));

    await provisionUserFromOidc({ id: "sub-only" }, "viewer");

    expect(storageMock.getUserByUsername).toHaveBeenCalledWith("oidc:sub-only");
    expect(storageMock.createUser.mock.calls[0][0].username).toBe("oidc:sub-only");
  });

  it("syncs role on subsequent login when IdP claims have changed", async () => {
    storageMock.getUserByUsername.mockResolvedValue({
      id: "u1",
      username: "alice",
      role: "viewer",
      email: null,
      department: null,
    });
    storageMock.updateUserRole.mockResolvedValue(undefined);

    const result = await provisionUserFromOidc(
      { id: "sub", username: "alice", email: null },
      "admin",
    );

    expect(storageMock.updateUserRole).toHaveBeenCalledWith("u1", "admin");
    expect(result.role).toBe("admin");
    expect(storageMock.createUser).not.toHaveBeenCalled();
  });

  it("does NOT call updateUserRole when the role already matches (idempotent login)", async () => {
    storageMock.getUserByUsername.mockResolvedValue({
      id: "u1",
      username: "alice",
      role: "admin",
      email: null,
      department: null,
    });

    await provisionUserFromOidc({ id: "sub", username: "alice" }, "admin");

    expect(storageMock.updateUserRole).not.toHaveBeenCalled();
  });
});

describe("setupOidc", () => {
  it("registers the strategy with the configured options", async () => {
    const app = express();
    await setupOidc(app, cfg);

    expect(capture.options.issuer).toBe(cfg.issuerUrl);
    expect(capture.options.clientID).toBe(cfg.clientId);
    expect(capture.options.clientSecret).toBe(cfg.clientSecret);
    expect(capture.options.callbackURL).toBe(cfg.callbackURL);
    expect(capture.options.scope).toEqual(cfg.scope);
  });

  it("verify callback resolves role from _json claims and provisions the user", async () => {
    const app = express();
    await setupOidc(app, cfg);

    storageMock.getUserByUsername.mockResolvedValue(undefined);
    storageMock.createUser.mockImplementation(async (u: any) => ({ id: "u-new", ...u }));

    const done = vi.fn();
    await capture.verify(
      "https://login.example.com",
      {
        id: "sub-1",
        username: "bob",
        emails: [{ value: "bob@x.com" }],
        displayName: "Bob",
        _json: { groups: ["qsh-admins"] },
      },
      done,
    );

    expect(done).toHaveBeenCalledWith(null, expect.objectContaining({
      id: "u-new",
      username: "bob",
      role: "admin",
      email: "bob@x.com",
    }));
  });

  it("verify callback surfaces errors via done(err)", async () => {
    const app = express();
    await setupOidc(app, cfg);

    storageMock.getUserByUsername.mockRejectedValue(new Error("db down"));
    const done = vi.fn();
    await capture.verify("issuer", { id: "x", username: "x", emails: [], _json: {} }, done);

    expect(done).toHaveBeenCalledWith(expect.any(Error));
    expect(done.mock.calls[0][0].message).toBe("db down");
  });

  it("wraps non-Error throws into Error so passport always sees an Error instance", async () => {
    const app = express();
    await setupOidc(app, cfg);

    storageMock.getUserByUsername.mockImplementation(() => { throw "string-thrown"; });
    const done = vi.fn();
    await capture.verify("issuer", { id: "x", username: "x", emails: [], _json: {} }, done);

    expect(done.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(done.mock.calls[0][0].message).toBe("string-thrown");
  });

  it("GET /api/auth/oidc/login invokes the OIDC strategy and redirects to the IdP", async () => {
    const app = express();
    app.use(passport.initialize());
    await setupOidc(app, cfg);

    capture.nextResult = "redirect";
    const res = await request(app).get("/api/auth/oidc/login");
    expect(capture.authenticateCalls).toBe(1);
    expect(res.status).toBe(302);
    expect(res.headers.location).toContain("login.example.com/authorize");
  });

  it("GET /api/auth/oidc/callback redirects to /login?sso_error=1 when no user is returned", async () => {
    const app = express();
    app.use(passport.initialize());
    await setupOidc(app, cfg);

    capture.nextResult = "fail";
    const res = await request(app).get("/api/auth/oidc/callback");
    expect(capture.authenticateCalls).toBe(1);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/login?sso_error=1");
  });

  it("GET /api/auth/oidc/callback forwards strategy errors to next() (becomes 500 by default)", async () => {
    const app = express();
    app.use(passport.initialize());
    await setupOidc(app, cfg);
    // Surface the next(err) into a status code we can assert on.
    app.use((err: any, _req: any, res: any, _next: any) => {
      res.status(500).json({ error: String(err?.message || err) });
    });

    capture.nextResult = "error";
    const res = await request(app).get("/api/auth/oidc/callback");
    expect(res.status).toBe(500);
    expect(res.body.error).toBe("idp_unreachable");
  });

  it("GET /api/auth/oidc/callback logs the user in and redirects to / on success", async () => {
    // Need real session middleware so req.login can serialize.
    const sessionMod = await import("express-session");
    const app = express();
    app.use(sessionMod.default({ secret: "t", resave: false, saveUninitialized: false }));
    app.use(passport.initialize());
    app.use(passport.session());
    passport.serializeUser((user: any, done) => done(null, user.id));
    passport.deserializeUser((id: string, done) => done(null, { id, username: "x", role: "viewer", email: null, department: null }));
    await setupOidc(app, cfg);

    capture.nextResult = "success";
    capture.nextUser = { id: "u-cb", username: "cb", role: "viewer", email: null, department: null };
    const res = await request(app).get("/api/auth/oidc/callback");
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/");
  });
});
