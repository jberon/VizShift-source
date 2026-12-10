import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import express from "express";

describe("rate limit middleware", () => {
  beforeEach(() => {
    vi.resetModules();
    // Tighten limits for a deterministic test.
    process.env.RATE_LIMIT_GLOBAL_WINDOW_MS = "60000";
    process.env.RATE_LIMIT_GLOBAL_MAX = "3";
    process.env.RATE_LIMIT_AUTH_WINDOW_MS = "60000";
    process.env.RATE_LIMIT_AUTH_MAX = "2";
    process.env.RATE_LIMIT_AI_WINDOW_MS = "60000";
    process.env.RATE_LIMIT_AI_MAX = "2";
  });

  afterEach(() => {
    delete process.env.RATE_LIMIT_GLOBAL_WINDOW_MS;
    delete process.env.RATE_LIMIT_GLOBAL_MAX;
    delete process.env.RATE_LIMIT_AUTH_WINDOW_MS;
    delete process.env.RATE_LIMIT_AUTH_MAX;
    delete process.env.RATE_LIMIT_AI_WINDOW_MS;
    delete process.env.RATE_LIMIT_AI_MAX;
  });

  async function hit(app: any, path: string, n: number) {
    const request = (await import("supertest")).default;
    const codes: number[] = [];
    for (let i = 0; i < n; i++) {
      const r = await request(app).get(path);
      codes.push(r.status);
    }
    return codes;
  }

  it("global limiter returns 429 after the cap", async () => {
    const { globalLimiter } = await import("./rateLimit");
    const app = express();
    app.use(globalLimiter);
    app.get("/x", (_req, res) => res.json({ ok: true }));

    const codes = await hit(app, "/x", 4);
    expect(codes.slice(0, 3)).toEqual([200, 200, 200]);
    expect(codes[3]).toBe(429);
  });

  it("auth limiter does NOT count successful requests", async () => {
    const { authLimiter } = await import("./rateLimit");
    const app = express();
    app.use(authLimiter);
    // Always succeed → should never burn the bucket.
    app.get("/login", (_req, res) => res.json({ ok: true }));

    const codes = await hit(app, "/login", 5);
    // All 5 succeed because skipSuccessfulRequests=true.
    expect(codes.every((c) => c === 200)).toBe(true);
  });

  it("auth limiter DOES count failed requests", async () => {
    const { authLimiter } = await import("./rateLimit");
    const app = express();
    app.use(authLimiter);
    app.get("/login", (_req, res) => res.status(401).json({ ok: false }));

    const codes = await hit(app, "/login", 4);
    expect(codes.slice(0, 2)).toEqual([401, 401]);
    expect(codes[2]).toBe(429);
  });

  it("ai limiter caps requests below the global limiter", async () => {
    const { aiLimiter } = await import("./rateLimit");
    const app = express();
    app.use(aiLimiter);
    app.post("/api/ai/chat", (_req, res) => res.json({ ok: true }));

    const request = (await import("supertest")).default;
    const codes: number[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await request(app).post("/api/ai/chat").send({});
      codes.push(r.status);
    }
    expect(codes.slice(0, 2)).toEqual([200, 200]);
    expect(codes[2]).toBe(429);
    expect(codes[3]).toBe(429);
  });

  it("OPTIONS preflights are skipped", async () => {
    const { globalLimiter } = await import("./rateLimit");
    const app = express();
    app.use(globalLimiter);
    app.options("/x", (_req, res) => res.sendStatus(204));

    const request = (await import("supertest")).default;
    const codes: number[] = [];
    for (let i = 0; i < 10; i++) {
      const r = await request(app).options("/x");
      codes.push(r.status);
    }
    expect(codes.every((c) => c === 204)).toBe(true);
  });
});
