import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";
import session from "express-session";
import request from "supertest";
import { registerGateRoutes } from "./gate";
import { requireGate } from "../middleware/gate";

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

describe("Gate middleware + routes", () => {
  let agent: ReturnType<typeof request.agent>;

  beforeEach(() => {
    vi.stubEnv("SHARED_GATE_PASSWORD", "vizshift");
    agent = request.agent(makeApp());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reports unlocked=false on a fresh session", async () => {
    const res = await agent.get("/api/gate/status");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ unlocked: false });
  });

  it("blocks protected routes with 401 + GATE_LOCKED when locked", async () => {
    const res = await agent.get("/protected");
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Gate locked", code: "GATE_LOCKED" });
  });

  it("rejects empty body with 400", async () => {
    const res = await agent.post("/api/gate/unlock").send({});
    expect(res.status).toBe(400);
  });

  it("rejects an incorrect password with 401 and stays locked", async () => {
    const res = await agent
      .post("/api/gate/unlock")
      .send({ password: "wrong" });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "Incorrect password" });
    const status = await agent.get("/api/gate/status");
    expect(status.body).toEqual({ unlocked: false });
  });

  it("unlocks with the correct password and persists across requests", async () => {
    const unlock = await agent
      .post("/api/gate/unlock")
      .send({ password: "vizshift" });
    expect(unlock.status).toBe(200);
    expect(unlock.body).toEqual({ unlocked: true });

    const status = await agent.get("/api/gate/status");
    expect(status.body).toEqual({ unlocked: true });

    const protectedRes = await agent.get("/protected");
    expect(protectedRes.status).toBe(200);
    expect(protectedRes.body).toEqual({ ok: true });
  });

  it("re-locks via POST /api/gate/lock and re-blocks protected routes", async () => {
    await agent.post("/api/gate/unlock").send({ password: "vizshift" });
    const lock = await agent.post("/api/gate/lock").send({});
    expect(lock.status).toBe(200);
    expect(lock.body).toEqual({ unlocked: false });

    const status = await agent.get("/api/gate/status");
    expect(status.body).toEqual({ unlocked: false });

    const protectedRes = await agent.get("/protected");
    expect(protectedRes.status).toBe(401);
  });

  it("being authenticated alone does NOT unlock the gate (password required for everyone)", async () => {
    const app = express();
    app.use(express.json());
    app.use(
      session({
        secret: "test-secret",
        resave: false,
        saveUninitialized: true,
      }),
    );
    app.use((req, _res, next) => {
      (req as any).isAuthenticated = () => true;
      next();
    });
    registerGateRoutes(app);
    app.get("/protected", requireGate, (_req, res) => res.json({ ok: true }));

    const authedAgent = request.agent(app);
    const res = await authedAgent.get("/protected");
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("GATE_LOCKED");
  });
});
