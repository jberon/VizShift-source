import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { isStatelessPortalBoot, registerStatelessPortalRoutes } from "./portalRuntime";
import { errorHandler } from "./middleware/errorHandler";
import { __resetDbProviderCacheForTests } from "./db/provider";

// Importing any of these is a portal isolation regression, even before a query.
vi.mock("./routes", () => { throw new Error("Portal imported full route registry"); });
vi.mock("./db", () => { throw new Error("Portal imported database"); });
vi.mock("./db.sqlite", () => { throw new Error("Portal imported SQLite"); });
vi.mock("./storage", () => { throw new Error("Portal imported storage"); });
vi.mock("./db/sqliteBoot", () => { throw new Error("Portal imported migration startup"); });

beforeEach(() => {
  __resetDbProviderCacheForTests();
  vi.stubEnv("DB_PROVIDER", "sqlite");
  vi.stubEnv("SKIP_MIGRATIONS_ON_BOOT", "true");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("PORTAL_ONLY", "true");
  vi.stubEnv("PORTAL_STATELESS_BOOT", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  __resetDbProviderCacheForTests();
});

async function portal() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  await registerStatelessPortalRoutes(app);
  app.use(errorHandler);
  return app;
}

describe("restricted portal activation", () => {
  it("defaults off, even in the old PORTAL_ONLY mode", () => {
    expect(isStatelessPortalBoot({ NODE_ENV: "production", PORTAL_ONLY: "true" })).toBe(false);
    expect(isStatelessPortalBoot({ PORTAL_STATELESS_BOOT: "false" })).toBe(false);
  });
  it("requires explicit production portal mode", () => {
    expect(isStatelessPortalBoot({ NODE_ENV: "production", PORTAL_ONLY: "true", PORTAL_STATELESS_BOOT: "true", SKIP_MIGRATIONS_ON_BOOT: "true" })).toBe(true);
    expect(() => isStatelessPortalBoot({ NODE_ENV: "production", PORTAL_STATELESS_BOOT: "true" })).toThrow("requires PORTAL_ONLY");
    expect(() => isStatelessPortalBoot({ NODE_ENV: "development", PORTAL_ONLY: "true", PORTAL_STATELESS_BOOT: "true" })).toThrow("NODE_ENV=production");
    expect(() => isStatelessPortalBoot({ PORTAL_STATELESS_BOOT: "1" })).toThrow("exactly true or false");
  });
  it("refuses accidental registration in normal application mode", async () => {
    vi.stubEnv("PORTAL_STATELESS_BOOT", "false");
    await expect(registerStatelessPortalRoutes(express())).rejects.toThrow("not explicitly enabled");
  });
  it("never exempts enterprise MSSQL, even with all portal flags enabled", async () => {
    vi.stubEnv("DB_PROVIDER", "mssql");
    expect(isStatelessPortalBoot()).toBe(false);
    await expect(registerStatelessPortalRoutes(express())).rejects.toThrow("not explicitly enabled");
  });
  it("selects the published non-MSSQL cutover without the extra portal flag", async () => {
    vi.stubEnv("PORTAL_STATELESS_BOOT", "");
    vi.stubEnv("REPLIT_DEPLOYMENT", "1");
    expect(isStatelessPortalBoot()).toBe(true);
    await request(await portal()).get("/api/health").expect(200);
  });
});

describe("restricted portal HTTP boundary", () => {
  it("serves an honest portal shell and external script", async () => {
    const app = await portal();
    const page = await request(app).get("/").expect(200);
    expect(page.text).toContain("Restricted portal");
    expect(page.text).toContain("Results are not saved");
    expect(page.text).toContain('src="/portal.js"');
    expect(page.headers["cache-control"]).toBe("no-store");
    const script = await request(app).get("/portal.js").expect(200);
    expect(script.headers["content-type"]).toContain("javascript");
    expect(script.text).toContain("response.status === 429");
  });
  it("reports disabled storage without claiming database readiness", async () => {
    const app = await portal();
    const health = await request(app).get("/api/health").expect(200);
    expect(health.body.mode).toBe("stateless_portal");
    expect(health.body.database.status).toBe("disabled");
    const status = await request(app).get("/api/portal-status").expect(200);
    expect(status.body).toEqual({ portalOnly: true, stateless: true, demoData: false, databaseAvailable: false });
  });
  it("runs the existing real Peek converter anonymously, without a session", async () => {
    const response = await request(await portal()).post("/api/expressions/convert")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ expression: "Peek(Amount)", tableName: "EdVisits" }).expect(200);
    expect(response.body.mustRewrite).toBe(true);
    expect(JSON.stringify(response.body)).toContain("peek_previous");
    expect(JSON.stringify(response.body)).toContain("MANUAL_REWRITE");
    expect(response.headers["set-cookie"]).toBeUndefined();
  });
  it("keeps validation and CSRF requirements", async () => {
    const app = await portal();
    await request(app).post("/api/expressions/convert").send({ expression: "Peek(Amount)" }).expect(403);
    await request(app).post("/api/expressions/convert").set("X-Requested-With", "XMLHttpRequest")
      .send({ expression: "" }).expect(400);
    await request(app).post("/api/expressions/convert").set("X-Requested-With", "XMLHttpRequest")
      .set("Origin", "https://other.example").send({ expression: "Peek(Amount)" }).expect(403);
  });
  it.each([
    "/api/jobs", "/api/jobs/upload", "/api/admin/readiness", "/api/auth/login",
    "/api/expressions", "/api/expressions/translate", "/api/download/source", "/API/jobs",
  ])("blocks database/full-app endpoint %s for every method", async (path) => {
    const app = await portal();
    for (const method of ["get", "post", "put", "patch", "delete"] as const) {
      const response = await request(app)[method](path).expect(503);
      expect(response.body.code).toBe("PORTAL_DATABASE_DISABLED");
    }
  });
  it("does not expose stored objects or the full SPA", async () => {
    const app = await portal();
    await request(app).get("/objects/private/file").expect(404);
    await request(app).get("/command-center").expect(404);
  });
});