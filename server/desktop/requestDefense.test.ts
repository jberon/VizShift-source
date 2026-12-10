import express from "express";
import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { desktopRequestDefense } from "./runtime";

function enableDesktop(): void {
  vi.stubEnv("REPLIT_DEPLOYMENT", "");
  vi.stubEnv("REPLIT_DOMAINS", "");
  vi.stubEnv("REPL_ID", "");
  vi.stubEnv("DEPLOYMENT_ID", "");
  vi.stubEnv("KUBERNETES_SERVICE_HOST", "");
  vi.stubEnv("PORTAL_ONLY", "");
  vi.stubEnv("VIZSHIFT_DESKTOP", "1");
  vi.stubEnv("DB_PROVIDER", "sqlite");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("HOST", "127.0.0.1");
  vi.stubEnv("PORT", "5000");
}

afterEach(() => vi.unstubAllEnvs());

describe("desktop request defense", () => {
  it("rejects rebinding hosts and cross-origin browser requests without CORS", async () => {
    enableDesktop();
    const app = express();
    app.use(desktopRequestDefense);
    app.get("/", (_req, res) => res.send("ok"));

    const rebinding = await request(app).get("/").set("Host", "attacker.example").expect(403);
    expect(rebinding.headers["access-control-allow-origin"]).toBeUndefined();

    await request(app)
      .get("/")
      .set("Host", "127.0.0.1:5000")
      .set("Origin", "https://attacker.example")
      .expect(403);

    const allowed = await request(app)
      .get("/")
      .set("Host", "127.0.0.1:5000")
      .set("Origin", "http://127.0.0.1:5000")
      .expect(200);
    expect(allowed.text).toBe("ok");
  });

  it("does not alter hosted/non-desktop traffic", async () => {
    const app = express();
    app.use(desktopRequestDefense);
    app.get("/", (_req, res) => res.send("hosted"));
    const response = await request(app).get("/").set("Host", "example.test").expect(200);
    expect(response.text).toBe("hosted");
  });
});