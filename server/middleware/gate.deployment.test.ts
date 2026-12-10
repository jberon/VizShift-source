/**
 * Local-mode bypass vs shared portal surfaces.
 *
 * The sqlite provider normally disables the gate (genuine local install:
 * one analyst, nobody to gate out). But a PUBLISHED Replit deployment
 * also runs sqlite — and it is exactly the shared surface the gate
 * protects. Regression pinned here: with REPLIT_DEPLOYMENT or
 * PORTAL_ONLY=true set, the gate must enforce even in local/sqlite mode
 * (found live 2026-08-14: the public portal served /api/download/source
 * to anonymous visitors).
 *
 * Kept OUT of routes/gate.test.ts on purpose: the module mock below is
 * hoisted file-wide, and the baseline suite must keep exercising the
 * real isLocalSingleUserMode() path.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import session from "express-session";
import request from "supertest";
import { registerGateRoutes } from "../routes/gate";
import { requireGate } from "./gate";

const isLocalSingleUserModeMock = vi.hoisted(() => vi.fn(() => false));
vi.mock("./auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth")>()),
  isLocalSingleUserMode: isLocalSingleUserModeMock,
}));

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: "test-secret",
      resave: false,
      saveUninitialized: true,
    }),
  );
  registerGateRoutes(app);
  app.get("/protected", requireGate, (_req, res) => {
    res.json({ ok: true });
  });
  return app;
}

describe("Gate local-mode bypass scoping (deployment markers)", () => {
  beforeEach(() => {
    vi.stubEnv("SHARED_GATE_PASSWORD", "vizshift");
    isLocalSingleUserModeMock.mockReturnValue(true); // sqlite mode everywhere below
    delete process.env.REPLIT_DEPLOYMENT;
    delete process.env.PORTAL_ONLY;
  });

  afterEach(() => {
    isLocalSingleUserModeMock.mockReset();
    isLocalSingleUserModeMock.mockReturnValue(false);
    vi.unstubAllEnvs();
    delete process.env.REPLIT_DEPLOYMENT;
    delete process.env.PORTAL_ONLY;
  });

  it("bypasses the gate on a genuine local install (sqlite, no deployment markers)", async () => {
    const agent = request.agent(makeApp());
    const res = await agent.get("/protected");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it("ENFORCES the gate when REPLIT_DEPLOYMENT is set, even in local/sqlite mode", async () => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "1");
    const agent = request.agent(makeApp());

    const denied = await agent.get("/protected");
    expect(denied.status).toBe(401);
    expect(denied.body.code).toBe("GATE_LOCKED");

    // The password still unlocks it — enforcement, not lockout.
    const unlock = await agent
      .post("/api/gate/unlock")
      .send({ password: "vizshift" });
    expect(unlock.status).toBe(200);
    const allowed = await agent.get("/protected");
    expect(allowed.status).toBe(200);
  });

  it("HEAD requests hit the same locked gate (no HEAD bypass of a gated download)", async () => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "1");
    const res = await request.agent(makeApp()).head("/protected");
    // HEAD responses carry no body, so the 401 status is the whole contract.
    expect(res.status).toBe(401);
  });

  it("ENFORCES the gate when PORTAL_ONLY=true, independent of platform markers", async () => {
    vi.stubEnv("PORTAL_ONLY", "true");
    const agent = request.agent(makeApp());
    const denied = await agent.get("/protected");
    expect(denied.status).toBe(401);
    expect(denied.body.code).toBe("GATE_LOCKED");
  });

  it("status endpoint reports locked on a shared portal surface in local mode", async () => {
    vi.stubEnv("REPLIT_DEPLOYMENT", "1");
    const agent = request.agent(makeApp());
    const status = await agent.get("/api/gate/status");
    expect(status.body).toEqual({ unlocked: false });
  });
});
