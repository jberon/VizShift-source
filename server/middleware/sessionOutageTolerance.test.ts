/**
 * dbOutageTolerantChain — keeps the portal reachable during a SQL Server
 * outage (session store / passport deserialize failing with connection-level
 * errors) while API routes keep failing loudly with the structured 503.
 *
 * Real-world incident (2026-08-04): with the MSSQL session store down, every
 * request carrying a session cookie — including GET / and /favicon.ico —
 * returned raw JSON {"code":"DB_UNAVAILABLE"}, making the whole portal look
 * dead during what should be a routine database restart.
 *
 * Contract pinned here:
 *  - GET/HEAD outside /api: DB-connection errors are tolerated; the request
 *    continues WITHOUT a session (shell/assets are public; authz lives in /api).
 *  - /api (any case!), and non-GET methods: never tolerated → errorHandler →
 *    503 DB_UNAVAILABLE.
 *  - Non-DB errors: never tolerated anywhere.
 *  - Healthy store: the chain runs in order with session semantics intact.
 */
import { describe, it, expect } from "vitest";
import express, { type NextFunction, type Request, type Response } from "express";
import request from "supertest";
import { dbOutageTolerantChain } from "./auth";
import { errorHandler } from "./errorHandler";

function connectionError(): Error {
  const e = new Error("Failed to connect to 127.0.0.1:1433 - Could not connect (sequence)");
  e.name = "ConnectionError";
  return e;
}

type Mw = (req: Request, res: Response, next: NextFunction) => void;

function buildApp(chain: Mw[]) {
  const app = express();
  app.use(dbOutageTolerantChain(chain));
  app.get("/api/jobs", (_req, res) => {
    res.json({ ok: true });
  });
  app.post("/gate/unlock", (_req, res) => {
    res.json({ ok: true });
  });
  app.get("/assets/app.js", (_req, res) => {
    res.type("application/javascript").send("// bundle");
  });
  app.get("/", (_req, res) => {
    res.type("html").send("<!doctype html><html><body>shell</body></html>");
  });
  app.use(errorHandler);
  return app;
}

const failingStore: Mw = (_req, _res, next) => next(connectionError());

describe("dbOutageTolerantChain — DB outage does not take down the shell", () => {
  it("serves GET / (app shell) when the session store is unreachable", async () => {
    const res = await request(buildApp([failingStore])).get("/");
    expect(res.status).toBe(200);
    expect(res.text).toContain("shell");
  });

  it("serves static assets when the session store is unreachable", async () => {
    const res = await request(buildApp([failingStore])).get("/assets/app.js");
    expect(res.status).toBe(200);
  });

  it("keeps the structured 503 DB_UNAVAILABLE for API routes", async () => {
    const res = await request(buildApp([failingStore])).get("/api/jobs");
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("DB_UNAVAILABLE");
    // The raw DB host/port must never leak to the client.
    expect(JSON.stringify(res.body)).not.toContain("1433");
  });

  it("treats /API (any casing) as an API route — the fail-open prefix trap", async () => {
    // Express routing is case-insensitive by default, so /API/jobs executes
    // the /api/jobs handler; the tolerance predicate must agree.
    const res = await request(buildApp([failingStore])).get("/API/jobs");
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("DB_UNAVAILABLE");
  });

  it("does not tolerate DB errors on non-GET methods, even outside /api", async () => {
    const res = await request(buildApp([failingStore])).post("/gate/unlock");
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("DB_UNAVAILABLE");
  });

  it("never swallows non-DB errors, even on shell navigations", async () => {
    const boom: Mw = (_req, _res, next) => next(new Error("boom"));
    const res = await request(buildApp([boom])).get("/");
    expect(res.status).toBe(500);
  });

  it("catches synchronously thrown DB errors from a chain middleware", async () => {
    const throwing: Mw = () => {
      throw connectionError();
    };
    const res = await request(buildApp([throwing])).get("/");
    expect(res.status).toBe(200);
  });

  it("skips the REST of the chain after a tolerated failure (no passport work without a session)", async () => {
    let laterRan = false;
    const later: Mw = (_req, _res, next) => {
      laterRan = true;
      next();
    };
    const res = await request(buildApp([failingStore, later])).get("/");
    expect(res.status).toBe(200);
    expect(laterRan).toBe(false);
  });

  it("runs the full chain in order when the store is healthy", async () => {
    const order: string[] = [];
    const a: Mw = (_req, _res, next) => {
      order.push("session");
      next();
    };
    const b: Mw = (_req, _res, next) => {
      order.push("passport");
      next();
    };
    const res = await request(buildApp([a, b])).get("/api/jobs");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(order).toEqual(["session", "passport"]);
  });
});
