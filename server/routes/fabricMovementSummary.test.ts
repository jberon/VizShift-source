/**
 * Task #508 — route tests for GET /api/admin/fabric-movement/summary.
 *
 * Storage / audit / auth / movement store are mocked; the freshness
 * assessment runs REAL (shared/movementFreshness via the real runtime
 * adapter) so the honesty edges are proven against the actual logic,
 * not a stand-in. Only the landing-facts READ is faked — it is the
 * degrade seam under test.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import express, { type Request, type Response, type NextFunction } from "express";
import request from "supertest";

process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "x".repeat(32);

const mocks = vi.hoisted(() => ({
  listQvdRegistry: vi.fn(),
  getMovementState: vi.fn(),
  landingFacts: vi.fn(),
  user: null as null | { id: string; username: string; role: "admin" | "analyst" | "viewer" },
}));

vi.mock("../storage", () => ({
  storage: {
    listQvdRegistry: mocks.listQvdRegistry,
  },
}));

vi.mock("../audit/chain", () => ({
  appendAuditLog: vi.fn(),
}));

vi.mock("../middleware/auth", () => ({
  getEffectiveUser: (req: Request) => (req as any).user ?? null,
  requireAuth: (req: Request, res: Response, next: NextFunction) => {
    if (!mocks.user) return res.status(401).json({ error: "Authentication required" });
    (req as any).user = mocks.user;
    (req as any).isAuthenticated = () => true;
    next();
  },
  requireMinRole:
    (minRole: "admin" | "analyst" | "viewer") =>
    (req: Request, res: Response, next: NextFunction) => {
      const order = { viewer: 1, analyst: 2, admin: 3 } as const;
      const u = (req as any).user as { role: keyof typeof order } | undefined;
      if (!u) return res.status(401).json({ error: "Authentication required" });
      if (order[u.role] < order[minRole]) return res.status(403).json({ error: "Forbidden" });
      next();
    },
  requireRole:
    (..._roles: string[]) =>
    (_req: Request, _res: Response, next: NextFunction) =>
      next(),
}));

vi.mock("../services/fabricMovementStore", () => ({
  getMovementState: mocks.getMovementState,
  getMovementConfig: vi.fn(),
  getMovementCredential: vi.fn(),
  getMovementItem: vi.fn(),
}));

// Only the landing-facts READ is replaced; everything else (including the
// real assessFreshnessForMapping adapter) comes from the real module.
vi.mock("../services/fabricMovementRuntime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/fabricMovementRuntime")>();
  return { ...actual, landingFactsForEntries: mocks.landingFacts };
});

import { registerFabricMovementSummaryRoutes } from "./fabricMovementSummary";
import { assessLandingFreshness } from "@shared/movementFreshness";
import {
  MOVEMENT_ATTENTION_CAP,
  MOVEMENT_ATTENTION_RUN_FAILED_SENTENCE,
} from "@shared/movementSummary";

function buildApp() {
  const app = express();
  app.use(express.json());
  registerFabricMovementSummaryRoutes(app);
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: err.message });
  });
  return app;
}

const ADMIN = { id: "u-1", username: "root", role: "admin" as const };
const ANALYST = { id: "u-2", username: "alice", role: "analyst" as const };

function entry(id: string, pattern: string) {
  return {
    id,
    filenamePattern: pattern,
    upstreamKind: "sql_server",
    upstreamConfig: { server: "corp-sql01.example.org", database: "EDW", schema: "dbo", table: "t" },
    sourceDirPath: null,
    contentSha256: null,
    notes: null,
    lastStatus: null,
    lastMessage: null,
    lastCheckedAt: null,
    lastVerification: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

const NOW = Date.parse("2026-08-23T12:00:00.000Z");
const VERIFIED_AT = "2026-08-20T00:00:00.000Z";
const NEWER_COPY = "2026-08-22T06:30:00.000Z";

/** Completed run with a run-keyed verified arrival. */
function verifiedState(runId: string) {
  return {
    lastRun: { jobInstanceId: runId, status: "Completed", startedAt: VERIFIED_AT },
    verification: {
      verdict: "verified",
      jobInstanceId: runId,
      checkedAt: VERIFIED_AT,
      expectedRows: 100,
    },
  };
}

function sumOfBuckets(counts: Record<string, number>): number {
  return (
    counts.verified +
    counts.stale +
    counts.landedUnverified +
    counts.notAssessed +
    counts.runFailed +
    counts.inFlight +
    counts.otherOutcome +
    counts.notMoved
  );
}

beforeEach(() => {
  vi.restoreAllMocks();
  mocks.user = ADMIN;
  mocks.listQvdRegistry.mockResolvedValue([]);
  mocks.getMovementState.mockResolvedValue({});
  mocks.landingFacts.mockResolvedValue(new Map());
  vi.spyOn(Date, "now").mockReturnValue(NOW);
});

describe("GET /api/admin/fabric-movement/summary — auth", () => {
  it("401 unauthenticated, 403 below admin", async () => {
    const app = buildApp();
    mocks.user = null;
    expect((await request(app).get("/api/admin/fabric-movement/summary")).status).toBe(401);
    mocks.user = ANALYST;
    expect((await request(app).get("/api/admin/fabric-movement/summary")).status).toBe(403);
  });
});

describe("GET /api/admin/fabric-movement/summary — counts", () => {
  it("empty registry → all-zero counts, no attention, facts available", async () => {
    const app = buildApp();
    const res = await request(app).get("/api/admin/fabric-movement/summary");
    expect(res.status).toBe(200);
    const s = res.body.summary;
    expect(s.counts.total).toBe(0);
    expect(sumOfBuckets(s.counts)).toBe(0);
    expect(s.landingFactsUnavailable).toBe(false);
    expect(s.attention.stale).toEqual([]);
    expect(s.attention.runFailed).toEqual([]);
  });

  it("nothing moved yet → everything notMoved / unassessed, nothing stale, nothing 'fine'", async () => {
    mocks.listQvdRegistry.mockResolvedValue([entry("m-1", "a_*.qvd"), entry("m-2", "b_*.qvd")]);
    const app = buildApp();
    const s = (await request(app).get("/api/admin/fabric-movement/summary")).body.summary;
    expect(s.counts).toMatchObject({ total: 2, notMoved: 2, verified: 0, stale: 0 });
    expect(s.filterCounts).toEqual({ stale: 0, fresh: 0, unknown: 0, unassessed: 2 });
    expect(sumOfBuckets(s.counts)).toBe(s.counts.total);
  });

  it("mixed estate → disjoint buckets sum to total; attention carries the real sentences, never raw failure text", async () => {
    mocks.listQvdRegistry.mockResolvedValue([
      entry("m-ver", "ver_*.qvd"), // Completed + verified, no staleness evidence
      entry("m-stale", "stale_*.qvd"), // Completed + verified, newer source copy
      entry("m-unver", "unver_*.qvd"), // Completed, never verified
      entry("m-fail", "fail_*.qvd"), // Failed (with raw Microsoft reason in state)
      entry("m-run", "run_*.qvd"), // InProgress
      entry("m-canc", "canc_*.qvd"), // Cancelled
      entry("m-new", "new_*.qvd"), // no run recorded
    ]);
    mocks.getMovementState.mockResolvedValue({
      "m-ver": verifiedState("run-1"),
      "m-stale": verifiedState("run-2"),
      "m-unver": { lastRun: { jobInstanceId: "run-3", status: "Completed", startedAt: VERIFIED_AT } },
      "m-fail": {
        lastRun: {
          jobInstanceId: "run-4",
          status: "Failed",
          startedAt: VERIFIED_AT,
          failureReason: "Login failed for user 'CORP\\svc_fabric'",
        },
      },
      "m-run": { lastRun: { jobInstanceId: "run-5", status: "InProgress", startedAt: VERIFIED_AT } },
      "m-canc": { lastRun: { jobInstanceId: "run-6", status: "Cancelled", startedAt: VERIFIED_AT } },
    });
    mocks.landingFacts.mockResolvedValue(
      new Map([["m-stale", { sourceCopyTimestamp: NEWER_COPY, recordCount: 120 }]]),
    );
    const app = buildApp();
    const res = await request(app).get("/api/admin/fabric-movement/summary");
    expect(res.status).toBe(200);
    const s = res.body.summary;
    expect(s.counts).toEqual({
      total: 7,
      verified: 1,
      stale: 1,
      landedUnverified: 1,
      notAssessed: 0,
      runFailed: 1,
      inFlight: 1,
      otherOutcome: 1,
      notMoved: 1,
    });
    expect(sumOfBuckets(s.counts)).toBe(7);
    // Filter counts speak the page's filter vocabulary exactly.
    expect(s.filterCounts).toEqual({ stale: 1, fresh: 0, unknown: 2, unassessed: 4 });
    // The stale attention note is EXACTLY the single-sourced assessment
    // sentence — derived, never composed by the route.
    const expected = assessLandingFreshness({
      lastRun: { jobInstanceId: "run-2", status: "Completed" },
      verification: {
        verdict: "verified",
        jobInstanceId: "run-2",
        checkedAt: VERIFIED_AT,
        expectedRows: 100,
      },
      sourceCopyTimestamp: NEWER_COPY,
      sourceRecordCount: 120,
      cadence: null,
      nowMs: NOW,
    });
    expect(expected?.verdict).toBe("stale");
    expect(s.attention.stale).toEqual([
      { id: "m-stale", filenamePattern: "stale_*.qvd", note: expected!.note },
    ]);
    expect(s.attention.runFailed).toEqual([
      { id: "m-fail", filenamePattern: "fail_*.qvd", note: MOVEMENT_ATTENTION_RUN_FAILED_SENTENCE },
    ]);
    // Raw Microsoft failure text stays on the admin page — never in the summary.
    expect(JSON.stringify(res.body)).not.toContain("Login failed");
  });

  it("landing-facts read failure → notAssessed (flagged), NEVER stale=0 posing as all-clear", async () => {
    mocks.listQvdRegistry.mockResolvedValue([entry("m-ver", "ver_*.qvd"), entry("m-new", "new_*.qvd")]);
    mocks.getMovementState.mockResolvedValue({ "m-ver": verifiedState("run-1") });
    mocks.landingFacts.mockRejectedValue(new Error("landing read exploded"));
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = buildApp();
    const res = await request(app).get("/api/admin/fabric-movement/summary");
    expect(res.status).toBe(200);
    const s = res.body.summary;
    expect(s.landingFactsUnavailable).toBe(true);
    // The verified-current bucket needs an assessment — without one the
    // row is "not assessed", not silently healthy and not a problem.
    expect(s.counts).toMatchObject({ total: 2, notAssessed: 1, notMoved: 1, verified: 0, stale: 0 });
    expect(s.filterCounts.unassessed).toBe(2);
    expect(s.attention.stale).toEqual([]);
    expect(consoleSpy).toHaveBeenCalled();
  });

  it("attention lists cap while counts stay authoritative", async () => {
    const n = MOVEMENT_ATTENTION_CAP + 3;
    const entries = [] as ReturnType<typeof entry>[];
    const state: Record<string, unknown> = {};
    for (let i = 0; i < n; i++) {
      entries.push(entry(`m-${i}`, `f${i}_*.qvd`));
      state[`m-${i}`] = {
        lastRun: { jobInstanceId: `run-${i}`, status: "Failed", startedAt: VERIFIED_AT },
      };
    }
    mocks.listQvdRegistry.mockResolvedValue(entries);
    mocks.getMovementState.mockResolvedValue(state);
    const app = buildApp();
    const s = (await request(app).get("/api/admin/fabric-movement/summary")).body.summary;
    expect(s.counts.runFailed).toBe(n);
    expect(s.attention.runFailed).toHaveLength(MOVEMENT_ATTENTION_CAP);
  });
});
