/**
 * SSO route-registration precedence.
 *
 * Bug this pins down: setupAuth used to register OIDC/SAML via fire-and-forget
 * async IIFEs. registerRoutes() then synchronously mounted the /api catch-all
 * 404 (server/routes/index.ts) before those IIFEs' first `await` ever resumed,
 * so /api/auth/oidc/* and /api/auth/saml/* ALWAYS hit the catch-all — i.e.
 * configured SSO returned 404 on every install. setupAuth now returns a
 * promise that resolves once the optional SSO modules have registered, and
 * registerRoutes awaits it before mounting anything else on /api.
 *
 * The SSO modules themselves are mocked: this file tests mount ORDER, not
 * the OIDC/SAML protocol flows.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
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

vi.mock("../storage", () => ({
  storage: { getUserByUsername: vi.fn(), getUser: vi.fn() },
}));

// Pretend both SSO providers are configured; their setup functions mount a
// recognizable route each, exactly like the real modules mount handshake routes.
vi.mock("../auth/oidc", () => ({
  readOidcConfigFromEnv: () => ({ issuerUrl: "https://idp.example.org" }),
  setupOidc: async (app: any) => {
    app.get("/api/auth/oidc/login", (_req: any, res: any) =>
      res.redirect(302, "https://idp.example.org/authorize"),
    );
  },
}));

vi.mock("../auth/saml", () => ({
  readSamlConfigFromEnv: () => ({ entryPoint: "https://idp.example.org/sso" }),
  setupSaml: async (app: any) => {
    app.post("/api/auth/saml/callback", (_req: any, res: any) =>
      res.json({ saml: true }),
    );
  },
}));

import { setupAuth } from "./auth";

function mountApiCatchAll(app: express.Express) {
  // Mirror of server/routes/index.ts — the last /api route registered.
  app.all(/^\/api\/.*/, (req, res) => {
    res.status(404).json({ error: "Not found", method: req.method, path: req.path });
  });
}

beforeEach(() => {
  try {
    passport.unuse("local");
  } catch {
    /* not registered yet */
  }
});

describe("setupAuth — SSO route registration precedence", () => {
  it("registers OIDC and SAML routes before an /api catch-all mounted after awaiting setupAuth", async () => {
    const app = express();
    await setupAuth(app);
    mountApiCatchAll(app);

    const oidc = await request(app).get("/api/auth/oidc/login");
    expect(oidc.status).toBe(302);
    expect(oidc.headers.location).toBe("https://idp.example.org/authorize");

    const saml = await request(app).post("/api/auth/saml/callback");
    expect(saml.status).toBe(200);
    expect(saml.body).toEqual({ saml: true });
  });

  it("documents the old bug: without awaiting, the catch-all wins and SSO 404s", async () => {
    const app = express();
    const ready = setupAuth(app); // NOT awaited before the catch-all mounts
    mountApiCatchAll(app);
    await ready; // SSO routes register only now — after the catch-all

    const oidc = await request(app).get("/api/auth/oidc/login");
    expect(oidc.status).toBe(404);
  });

  it("resolves even when no SSO provider is configured", async () => {
    vi.resetModules();
    vi.doMock("../auth/oidc", () => ({
      readOidcConfigFromEnv: () => null,
      setupOidc: async () => {
        throw new Error("must not be called without config");
      },
    }));
    vi.doMock("../auth/saml", () => ({
      readSamlConfigFromEnv: () => null,
      setupSaml: async () => {
        throw new Error("must not be called without config");
      },
    }));
    const { setupAuth: freshSetupAuth } = await import("./auth");
    const app = express();
    await expect(freshSetupAuth(app)).resolves.toBeUndefined();
  });
});
