/**
 * Regression: real mount order from server/routes/index.ts — apiAuthGate runs
 * BEFORE the auth router (pinned by index.test.ts too).
 *
 * History (both on 2026-08-14): an interim posture put the ENTIRE non-public
 * /api surface behind the shared password on portal surfaces; a same-day user
 * decision reverted it — the password must "arise only for a download".
 * Portal browsing (including the non-public auth routes below) deliberately
 * rides the anonymous-admin bypass: the portal exposes only the synthetic
 * local-admin and labeled sample data, and requireGate on the download routes
 * remains the enforced leak boundary (gate.deployment.test.ts, download.test.ts).
 *
 * This test uses the REAL apiAuthGate, REAL auth router, and REAL gate routes
 * in the production mount order and drives the actual unlock flow, so a
 * mount-order regression or an accidental re-widening of the gate fails here.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import express from "express";
import session from "express-session";
import request from "supertest";
import { apiAuthGate } from "../middleware/apiAuthGate";
import { registerGateRoutes } from "./gate";
import authRoutes from "./auth";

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
  // Passport is not initialized in this hermetic app; the handlers only need
  // the isAuthenticated() probe (always false — the portal has no login).
  app.use((req, _res, next) => {
    (req as any).isAuthenticated = () => false;
    next();
  });
  registerGateRoutes(app); // gate/status+unlock are PUBLIC_API_ALLOWLIST entries
  app.use(apiAuthGate); // production order: gate BEFORE the auth router
  app.use(authRoutes);
  return app;
}

describe("portal posture: auth routes browse open, gate never intercepts non-downloads", () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    for (const k of ["PORTAL_ONLY", "REPLIT_DEPLOYMENT", "AUTH_DISABLED", "SHARED_GATE_PASSWORD"]) {
      saved[k] = process.env[k];
    }
    process.env.PORTAL_ONLY = "true"; // shared portal surface + auth bypass
    delete process.env.REPLIT_DEPLOYMENT;
    delete process.env.AUTH_DISABLED;
    process.env.SHARED_GATE_PASSWORD = "vizshift";
  });
  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("GET /api/auth/users is NOT gate-intercepted while locked (browsing-open posture)", async () => {
    const res = await request(makeApp()).get("/api/auth/users");
    // This hermetic app has no storage wired, so the handler itself 500s —
    // which is the proof that the request REACHED the handler. The contract
    // pinned here is that no middleware answers 401/GATE_LOCKED first.
    expect(res.body.code).not.toBe("GATE_LOCKED");
    expect(res.status).not.toBe(401);
  });

  it("POST /api/auth/heartbeat is reachable while the gate is locked", async () => {
    const res = await request(makeApp()).post("/api/auth/heartbeat");
    expect(res.body.code).not.toBe("GATE_LOCKED");
    expect(res.status).toBe(200);
  });

  it("allowlisted auth endpoints answer for themselves (/api/auth/me)", async () => {
    const res = await request(makeApp()).get("/api/auth/me");
    expect(res.body.code).not.toBe("GATE_LOCKED");
    expect(res.status).toBe(200);
  });

  it("the unlock flow itself stays reachable and accepts the password (download flow)", async () => {
    const agent = request.agent(makeApp());
    const wrong = await agent.post("/api/gate/unlock").send({ password: "nope" });
    expect(wrong.status).toBe(401);
    const unlock = await agent.post("/api/gate/unlock").send({ password: "vizshift" });
    expect(unlock.status).toBe(200);
  });
});
