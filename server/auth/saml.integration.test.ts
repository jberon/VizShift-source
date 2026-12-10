/**
 * Sprint #15 turn 8 — coverage push for the SAML setup path.
 *
 * Mirrors oidc.integration.test.ts. The pure helpers (samlProfileToClaims,
 * readSamlConfigFromEnv, samlConfigToOidcShape) are already covered by
 * saml.test.ts; this file covers setupSaml — strategy registration, the
 * verify callback's many branches (nameID/email/username fallbacks, missing
 * profile, displayName picking), and the two mounted routes.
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

vi.mock("@node-saml/passport-saml", () => {
  class FakeSamlStrategy {
    name = "saml";
    constructor(options: any, verify: any) {
      capture.options = options;
      capture.verify = verify;
    }
    authenticate(this: any) {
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
          return this.redirect("https://idp.example.com/saml/sso?SAMLRequest=stub");
      }
    }
  }
  return {
    Strategy: FakeSamlStrategy,
    ValidateInResponseTo: { always: "always", ifPresent: "ifPresent", never: "never" },
  };
});

vi.mock("../storage", () => ({ storage: storageMock }));

vi.mock("./samlCacheProvider", () => ({
  PostgresSamlCacheProvider: class {
    constructor(_opts: any) {}
  },
}));

import { setupSaml, type SamlConfig } from "./saml";

const cfg: SamlConfig = {
  entryPoint: "https://idp.example.com/saml/sso",
  issuer: "https://vizshift.example.com",
  callbackUrl: "https://vizshift.example.com/api/auth/saml/callback",
  idpCert: "PEM",
  rolesAttribute: "groups",
  roleMap: { "vizshift-admins": "admin", "vizshift-analysts": "analyst" },
  defaultRole: "viewer",
  signatureAlgorithm: "sha256",
  wantAssertionsSigned: true,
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

describe("setupSaml — strategy options", () => {
  it("passes config through to passport-saml with InResponseTo always validated", async () => {
    const app = express();
    await setupSaml(app, cfg);

    expect(capture.options.entryPoint).toBe(cfg.entryPoint);
    expect(capture.options.issuer).toBe(cfg.issuer);
    expect(capture.options.callbackUrl).toBe(cfg.callbackUrl);
    // @node-saml v5 expects `idpCert`; we still pass `cert` for back-compat.
    expect(capture.options.idpCert).toBe(cfg.idpCert);
    expect(capture.options.cert).toBe(cfg.idpCert);
    expect(capture.options.signatureAlgorithm).toBe("sha256");
    expect(capture.options.wantAssertionsSigned).toBe(true);
    // Replay protection: must always validate InResponseTo (Sprint #13 contract).
    expect(capture.options.validateInResponseTo).toBe("always");
    expect(capture.options.cacheProvider).toBeDefined();
  });

  it("registers SAML in production now that we're on @node-saml/passport-saml (patched)", async () => {
    const origNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const app = express();
      await expect(setupSaml(app, cfg)).resolves.toBeUndefined();
    } finally {
      process.env.NODE_ENV = origNodeEnv;
    }
  });
});

describe("setupSaml — verify callback", () => {
  it("rejects an empty profile with a clear error", async () => {
    const app = express();
    await setupSaml(app, cfg);
    const done = vi.fn();
    await capture.verify(null, done);
    expect(done).toHaveBeenCalledWith(expect.any(Error));
    expect(done.mock.calls[0][0].message).toMatch(/empty profile/);
  });

  it("provisions a user from nameID when it looks like an email", async () => {
    const app = express();
    await setupSaml(app, cfg);
    storageMock.getUserByUsername.mockResolvedValue(undefined);
    storageMock.createUser.mockImplementation(async (u: any) => ({ id: "uA", ...u }));

    const done = vi.fn();
    await capture.verify(
      { nameID: "carol@example.com", groups: ["vizshift-admins"] },
      done,
    );

    expect(done).toHaveBeenCalledWith(null, expect.objectContaining({
      id: "uA",
      username: "carol@example.com",
      role: "admin",
      email: "carol@example.com",
    }));
  });

  it("falls back to saml:<nameID> username when nameID is opaque (not an email)", async () => {
    const app = express();
    await setupSaml(app, cfg);
    storageMock.getUserByUsername.mockResolvedValue(undefined);
    storageMock.createUser.mockImplementation(async (u: any) => ({ id: "uB", ...u }));

    const done = vi.fn();
    await capture.verify(
      { nameID: "S-1-5-21-9999", attributes: { groups: "vizshift-analysts" } },
      done,
    );

    expect(storageMock.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ username: "saml:S-1-5-21-9999", role: "analyst", email: null }),
    );
    expect(done.mock.calls[0][1].role).toBe("analyst");
  });

  it("prefers the explicit `mail` attribute over nameID heuristics", async () => {
    const app = express();
    await setupSaml(app, cfg);
    storageMock.getUserByUsername.mockResolvedValue(undefined);
    storageMock.createUser.mockImplementation(async (u: any) => ({ id: "uC", ...u }));

    const done = vi.fn();
    await capture.verify(
      { nameID: "S-1-5-21-9999", mail: "dave@example.com", groups: ["unknown"] },
      done,
    );

    // username derives from email when nameID isn't email-shaped
    expect(storageMock.createUser).toHaveBeenCalledWith(
      expect.objectContaining({ username: "dave@example.com", email: "dave@example.com", role: "viewer" }),
    );
  });

  it("rejects when nameID, email, and username are all absent", async () => {
    const app = express();
    await setupSaml(app, cfg);
    const done = vi.fn();
    await capture.verify({ groups: ["x"] }, done);
    expect(done.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(done.mock.calls[0][0].message).toMatch(/missing nameID/);
  });

  it("surfaces storage errors via done(err)", async () => {
    const app = express();
    await setupSaml(app, cfg);
    storageMock.getUserByUsername.mockRejectedValue(new Error("pg down"));
    const done = vi.fn();
    await capture.verify({ nameID: "alice@x.com" }, done);
    expect(done.mock.calls[0][0].message).toBe("pg down");
  });

  it("wraps non-Error throws so passport always receives an Error", async () => {
    const app = express();
    await setupSaml(app, cfg);
    storageMock.getUserByUsername.mockImplementation(() => { throw "boom"; });
    const done = vi.fn();
    await capture.verify({ nameID: "alice@x.com" }, done);
    expect(done.mock.calls[0][0]).toBeInstanceOf(Error);
    expect(done.mock.calls[0][0].message).toBe("boom");
  });
});

describe("setupSaml — routes", () => {
  it("GET /api/auth/saml/login invokes the SAML strategy and redirects to the IdP", async () => {
    const app = express();
    app.use(passport.initialize());
    await setupSaml(app, cfg);
    capture.nextResult = "redirect";
    const res = await request(app).get("/api/auth/saml/login");
    expect(capture.authenticateCalls).toBe(1);
    expect(res.status).toBe(302);
    expect(res.headers.location).toContain("idp.example.com/saml/sso");
  });

  it("POST /api/auth/saml/callback redirects to /login?sso_error=1 when no user is returned", async () => {
    const app = express();
    app.use(express.urlencoded({ extended: false }));
    app.use(passport.initialize());
    await setupSaml(app, cfg);
    capture.nextResult = "fail";
    const res = await request(app).post("/api/auth/saml/callback").send({ SAMLResponse: "stub" });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/login?sso_error=1");
  });

  it("POST /api/auth/saml/callback redirects to /login?sso_error=1 on strategy error (does not 500)", async () => {
    const app = express();
    app.use(express.urlencoded({ extended: false }));
    app.use(passport.initialize());
    await setupSaml(app, cfg);
    capture.nextResult = "error";
    // SAML handler swallows errors and redirects (it logs but never propagates),
    // which is intentional — IdP errors should not leak stack traces to users.
    const res = await request(app).post("/api/auth/saml/callback").send({ SAMLResponse: "stub" });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/login?sso_error=1");
  });

  it("POST /api/auth/saml/callback logs the user in and redirects to / on success", async () => {
    const sessionMod = await import("express-session");
    const app = express();
    app.use(express.urlencoded({ extended: false }));
    app.use(sessionMod.default({ secret: "t", resave: false, saveUninitialized: false }));
    app.use(passport.initialize());
    app.use(passport.session());
    passport.serializeUser((user: any, done) => done(null, user.id));
    passport.deserializeUser((id: string, done) => done(null, { id, username: "x", role: "viewer", email: null, department: null }));
    await setupSaml(app, cfg);
    capture.nextResult = "success";
    capture.nextUser = { id: "u-cb", username: "cb", role: "viewer", email: null, department: null };
    const res = await request(app).post("/api/auth/saml/callback").send({ SAMLResponse: "stub" });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/");
  });
});
