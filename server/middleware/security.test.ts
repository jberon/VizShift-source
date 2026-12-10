import { describe, it, expect, beforeEach, afterEach } from "vitest";
import express from "express";
import request from "supertest";
import { securityHeaders } from "./security";

function buildApp() {
  const app = express();
  app.use(securityHeaders());
  app.get("/", (_req, res) => res.send("ok"));
  return app;
}

describe("securityHeaders middleware", () => {
  const orig = process.env.NODE_ENV;
  afterEach(() => { process.env.NODE_ENV = orig; });

  it("sets X-Frame-Options: DENY in any mode (defense-in-depth)", async () => {
    const r = await request(buildApp()).get("/");
    expect(r.headers["x-frame-options"]).toBe("DENY");
  });

  it("sets X-Content-Type-Options: nosniff", async () => {
    const r = await request(buildApp()).get("/");
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
  });

  describe("production profile", () => {
    beforeEach(() => { process.env.NODE_ENV = "production"; });

    it("emits a strict CSP with frame-ancestors none", async () => {
      const r = await request(buildApp()).get("/");
      const csp = r.headers["content-security-policy"];
      expect(csp).toBeDefined();
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("default-src 'self'");
    });

    it("emits HSTS with includeSubDomains and preload", async () => {
      const r = await request(buildApp()).get("/");
      const hsts = r.headers["strict-transport-security"];
      expect(hsts).toContain("max-age=63072000");
      expect(hsts).toContain("includeSubDomains");
      expect(hsts).toContain("preload");
    });
  });

  describe("development profile", () => {
    beforeEach(() => { process.env.NODE_ENV = "development"; });

    it("disables CSP so Vite HMR works", async () => {
      const r = await request(buildApp()).get("/");
      expect(r.headers["content-security-policy"]).toBeUndefined();
    });

    it("disables HSTS so local http:// dev still works", async () => {
      const r = await request(buildApp()).get("/");
      expect(r.headers["strict-transport-security"]).toBeUndefined();
    });
  });
});
