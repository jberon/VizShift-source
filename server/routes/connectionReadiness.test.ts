/**
 * Connection-readiness routes (Task #399).
 *
 * Handler-extraction pattern (see readiness.test.ts): exercise the exact
 * Express handlers without booting the server. Focus: auth wiring (sweep
 * is admin-only), the sweep endpoint reusing the shared drift engine, the
 * honest 500 when the snapshot fails to persist, and the 409 guard that
 * refuses to fabricate evidence before any sweep has run.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

const requireMinRoleMock = vi.hoisted(() =>
  vi.fn(() => (_req: Request, _res: Response, next: NextFunction) => next()),
);

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: requireMinRoleMock,
}));

vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock("../lib/reqContext", () => ({
  safeReqIp: () => "1.2.3.4",
  safeReqHeader: () => "vitest",
}));

// Task #416: evidence exports append a chained `file_downloaded` row.
const appendAuditLogMock = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("../audit/chain", () => ({
  appendAuditLog: appendAuditLogMock,
}));

const runDriftMock = vi.hoisted(() => vi.fn());
vi.mock("../services/qvdRegistryDriftDetector", () => ({
  runRegistryDriftCheck: (args: unknown) => runDriftMock(args),
}));

const getLastSweepMock = vi.hoisted(() => vi.fn());
vi.mock("../services/connectionReadinessStore", () => ({
  getLastConnectionSweep: () => getLastSweepMock(),
}));

vi.mock("../services/connectionEvidencePack", () => ({
  buildConnectionEvidenceModel: vi.fn((sweep: unknown) => ({ model: true, sweep })),
  renderConnectionEvidenceCsv: vi.fn(() => "csv-content"),
  renderConnectionEvidencePdf: vi.fn(() => Buffer.from("%PDF-1.4 fake")),
}));

import { registerConnectionReadinessRoutes } from "./connectionReadiness";

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  res.setHeader = vi.fn().mockReturnValue(res);
  return res as Response & {
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
    setHeader: ReturnType<typeof vi.fn>;
  };
}

function extractHandlers() {
  const routes: Record<string, Function> = {};
  const app: any = {};
  for (const m of ["get", "post", "put", "patch", "delete"]) {
    app[m] = vi.fn((...args: any[]) => {
      routes[`${m.toUpperCase()} ${args[0]}`] = args[args.length - 1];
    });
  }
  registerConnectionReadinessRoutes(app);
  return routes;
}

const SWEEP = {
  sweptAt: "2026-08-20T12:00:00.000Z",
  trigger: "manual",
  runBy: "admin",
  totals: { total: 1, verified: 1, unverified: 0, failed: 0 },
  rows: [],
};

function reqWith(): Request {
  return { user: { id: "u-1", username: "admin" }, headers: {} } as unknown as Request;
}

beforeEach(() => {
  runDriftMock.mockReset().mockResolvedValue({ count: 1 });
  getLastSweepMock.mockReset();
  requireMinRoleMock.mockClear();
});

describe("route registration", () => {
  it("registers all four routes and gates the sweep behind admin", () => {
    const routes = extractHandlers();
    expect(Object.keys(routes).sort()).toEqual([
      "GET /api/admin/connection-readiness",
      "GET /api/admin/connection-readiness/evidence.csv",
      "GET /api/admin/connection-readiness/evidence.pdf",
      "POST /api/admin/connection-readiness/sweep",
    ]);
    expect(requireMinRoleMock).toHaveBeenCalledTimes(1);
    expect(requireMinRoleMock).toHaveBeenCalledWith("admin");
  });
});

describe("GET /api/admin/connection-readiness", () => {
  it("returns { sweep: null } before any sweep", async () => {
    getLastSweepMock.mockResolvedValue(null);
    const routes = extractHandlers();
    const res = createMockRes();
    await routes["GET /api/admin/connection-readiness"](reqWith(), res);
    expect(res.json).toHaveBeenCalledWith({ sweep: null });
  });

  it("returns the persisted sweep verbatim", async () => {
    getLastSweepMock.mockResolvedValue(SWEEP);
    const routes = extractHandlers();
    const res = createMockRes();
    await routes["GET /api/admin/connection-readiness"](reqWith(), res);
    expect(res.json).toHaveBeenCalledWith({ sweep: SWEEP });
  });
});

describe("POST /api/admin/connection-readiness/sweep", () => {
  it("runs the shared drift engine with actor metadata and returns the fresh snapshot", async () => {
    getLastSweepMock.mockResolvedValue(SWEEP);
    const routes = extractHandlers();
    const res = createMockRes();
    await routes["POST /api/admin/connection-readiness/sweep"](reqWith(), res);
    expect(runDriftMock).toHaveBeenCalledTimes(1);
    expect(runDriftMock.mock.calls[0][0]).toMatchObject({
      trigger: "manual",
      actor: { userId: "u-1", username: "admin", ipAddress: "1.2.3.4", userAgent: "vitest" },
    });
    expect(res.json).toHaveBeenCalledWith({ sweep: SWEEP });
  });

  it("answers an honest 500 when the run left no snapshot behind", async () => {
    getLastSweepMock.mockResolvedValue(null);
    const routes = extractHandlers();
    const res = createMockRes();
    await routes["POST /api/admin/connection-readiness/sweep"](reqWith(), res);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json.mock.calls[0][0].error).toMatch(/no snapshot was persisted/);
  });
});

describe("evidence exports", () => {
  it("CSV: 409 before any sweep — never fabricate an empty evidence pack", async () => {
    getLastSweepMock.mockResolvedValue(null);
    const routes = extractHandlers();
    const res = createMockRes();
    await routes["GET /api/admin/connection-readiness/evidence.csv"](reqWith(), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json.mock.calls[0][0].error).toMatch(/no connection sweep has run yet/);
  });

  it("CSV: streams an attachment with a dated filename", async () => {
    getLastSweepMock.mockResolvedValue(SWEEP);
    const routes = extractHandlers();
    const res = createMockRes();
    await routes["GET /api/admin/connection-readiness/evidence.csv"](reqWith(), res);
    expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "text/csv; charset=utf-8");
    expect(res.setHeader).toHaveBeenCalledWith(
      "Content-Disposition",
      'attachment; filename="vizshift-connection-evidence-2026-08-20.csv"',
    );
    expect(res.send).toHaveBeenCalledWith("csv-content");
  });

  it("PDF: 409 before any sweep, attachment afterwards", async () => {
    getLastSweepMock.mockResolvedValue(null);
    const routes = extractHandlers();
    const res = createMockRes();
    await routes["GET /api/admin/connection-readiness/evidence.pdf"](reqWith(), res);
    expect(res.status).toHaveBeenCalledWith(409);

    getLastSweepMock.mockResolvedValue(SWEEP);
    const res2 = createMockRes();
    await routes["GET /api/admin/connection-readiness/evidence.pdf"](reqWith(), res2);
    expect(res2.setHeader).toHaveBeenCalledWith("Content-Type", "application/pdf");
    expect(res2.setHeader).toHaveBeenCalledWith(
      "Content-Disposition",
      'attachment; filename="vizshift-connection-evidence-2026-08-20.pdf"',
    );
    const sent = res2.send.mock.calls[0][0];
    expect(Buffer.isBuffer(sent)).toBe(true);
    expect(sent.toString("latin1").startsWith("%PDF-")).toBe(true);
  });
});
