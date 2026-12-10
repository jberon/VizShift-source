import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import { requestTimeout } from "./timeout";

describe("requestTimeout middleware", () => {
  it("503s when the handler exceeds the budget", async () => {
    const app = express();
    app.use(requestTimeout({ defaultMs: 50 }));
    app.get("/slow", (_req, _res) => {
      // intentionally never respond
    });
    const r = await request(app).get("/slow");
    expect(r.status).toBe(503);
    expect(r.body.error).toMatch(/timed out/i);
    expect(r.body.timeoutMs).toBe(50);
  });

  it("does NOT 503 when the handler responds in time", async () => {
    const app = express();
    app.use(requestTimeout({ defaultMs: 1000 }));
    app.get("/fast", (_req, res) => res.json({ ok: true }));
    const r = await request(app).get("/fast");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
  });

  it("bypasses configured prefixes (uploads etc.)", async () => {
    const app = express();
    app.use(requestTimeout({ defaultMs: 50, bypass: ["/api/jobs/upload"] }));
    app.get("/api/jobs/upload", async (_req, res) => {
      await new Promise((r) => setTimeout(r, 120));
      res.json({ uploaded: true });
    });
    const r = await request(app).get("/api/jobs/upload");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ uploaded: true });
  });
});
