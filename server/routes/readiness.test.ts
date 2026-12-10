/**
 * Task #221 route test: POST /api/admin/readiness/measure-fidelity/run.
 *
 * Uses the handler-extraction pattern (see workers.test.ts) so we exercise
 * the exact Express handler without booting the server. Focus: the honesty
 * gate (refuse when config can't resolve), the 404/400 guards, and the
 * audited happy path that reuses runMeasureFidelity.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

vi.mock("../storage", () => ({
  storage: {
    getConversionJob: vi.fn(),
    getMeasureFidelityAggregate: vi.fn(),
    createAuditLog: vi.fn(),
  },
}));

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));

const resolveReadinessMock = vi.fn();
vi.mock("../services/measureFidelitySettings", () => ({
  resolveMeasureFidelityReadinessLive: () => resolveReadinessMock(),
}));

const runMeasureFidelityMock = vi.fn();
vi.mock("../services/measureFidelityRunner", () => ({
  runMeasureFidelity: (args: unknown) => runMeasureFidelityMock(args),
}));

// readinessChecks pulls in a lot of transitive DB/env surface; the run
// route never calls into it, so stub the named imports the module uses.
vi.mock("../services/readinessChecks", () => ({
  computeReadiness: vi.fn(),
  buildReadinessAttestation: vi.fn(),
  getCheck: vi.fn(),
  setAck: vi.fn(),
  clearAck: vi.fn(),
  evaluateCheck: vi.fn(),
}));

// Task #416: ack/unack audit through the canonical governance helper (the
// old bare `readiness_ack` action was not in the DB CHECK constraint).
// Task #550: the helper is now ATOMIC — it executes the mutation callback
// and appends the audit row in one transaction. The executing mock mirrors
// that contract: run `mutate`, capture the built entry, return the result.
const auditMocks = vi.hoisted(() => ({ entries: [] as any[] }));
vi.mock("./governanceAudit", () => ({
  auditedGovernanceMutation: vi.fn(async (_req: any, mutate: any, entry: any) => {
    const { storage } = await import("../storage");
    const result = await mutate(storage);
    const e = entry(result);
    if (e) auditMocks.entries.push(e);
    return result;
  }),
}));

import { storage } from "../storage";
import { getCheck, setAck, clearAck, evaluateCheck } from "../services/readinessChecks";
import { registerReadinessRoutes } from "./readiness";

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response;
}

function extractHandlers() {
  const routes: Record<string, Function> = {};
  const app: any = {};
  for (const m of ["get", "post", "put", "patch", "delete"]) {
    app[m] = vi.fn((...args: any[]) => {
      const path = args[0];
      const handler = args[args.length - 1];
      routes[`${m.toUpperCase()} ${path}`] = handler;
    });
  }
  registerReadinessRoutes(app);
  return routes;
}

const RUN_ROUTE = "POST /api/admin/readiness/measure-fidelity/run";

function reqWith(body: unknown): Request {
  return {
    body,
    user: { id: "u-1", username: "admin" },
    headers: {},
    get: () => undefined,
  } as unknown as Request;
}

describe(RUN_ROUTE, () => {
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    handlers = extractHandlers();
  });

  it("400s on a missing jobId", async () => {
    const res = createMockRes();
    await handlers[RUN_ROUTE](reqWith({}), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(runMeasureFidelityMock).not.toHaveBeenCalled();
  });

  it("404s when the job does not exist", async () => {
    (storage.getConversionJob as any).mockResolvedValue(undefined);
    const res = createMockRes();
    await handlers[RUN_ROUTE](reqWith({ jobId: "missing" }), res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(runMeasureFidelityMock).not.toHaveBeenCalled();
  });

  it("409s (honesty gate) when the comparator config does not resolve", async () => {
    (storage.getConversionJob as any).mockResolvedValue({ id: "j-1" });
    resolveReadinessMock.mockResolvedValue({
      wouldRun: false,
      blockers: ["XMLA endpoint is not configured"],
    });
    const res = createMockRes();
    await handlers[RUN_ROUTE](reqWith({ jobId: "j-1" }), res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "COMPARATOR_NOT_READY" }),
    );
    expect(runMeasureFidelityMock).not.toHaveBeenCalled();
  });

  it("runs the comparator, audits, and returns the verdict on the happy path", async () => {
    (storage.getConversionJob as any).mockResolvedValue({ id: "j-1" });
    resolveReadinessMock.mockResolvedValue({ wouldRun: true, blockers: [] });
    runMeasureFidelityMock.mockResolvedValue({
      status: "ok",
      insertedSamples: 3,
      comparedMeasures: 3,
    });
    (storage.getMeasureFidelityAggregate as any).mockResolvedValue({
      total: 3,
      matched: 3,
      mismatched: 0,
      qlikErrors: 0,
      pbixErrors: 0,
      dataMatchPct: 1,
    });
    const res = createMockRes();
    await handlers[RUN_ROUTE](reqWith({ jobId: "j-1" }), res);

    expect(runMeasureFidelityMock).toHaveBeenCalledWith({ jobId: "j-1" });
    expect(storage.createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "measure_fidelity_run",
        details: expect.objectContaining({
          jobId: "j-1",
          source: "readiness_wizard",
          measured: true,
        }),
      }),
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        ok: true,
        verdict: expect.objectContaining({ measured: true }),
      }),
    );
  });
});

// Task #416 — ack/unack must write IN-CONSTRAINT audit rows. The old code
// used bare `readiness_ack`/`readiness_unack` actions that are NOT in the
// audit_logs action CHECK constraint (an `as any` hid it from tsc), so
// every acknowledgement 500'd at the DB layer. They now ride the canonical
// governance action with a details.op discriminator.
describe("readiness ack/unack audit rows", () => {
  const ACK_ROUTE = "POST /api/admin/readiness/:id/ack";
  const UNACK_ROUTE = "POST /api/admin/readiness/:id/unack";
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    auditMocks.entries.length = 0;
    handlers = extractHandlers();
  });

  function reqWithParams(body: unknown, id: string): Request {
    return {
      body,
      params: { id },
      user: { id: "u-1", username: "admin" },
      headers: {},
      get: () => undefined,
      isAuthenticated: () => true,
    } as unknown as Request;
  }

  it("acknowledging a warning check audits governance_record_updated / op readiness_ack", async () => {
    (getCheck as any).mockReturnValue({ id: "dep_audit", title: "Dependency audit" });
    (evaluateCheck as any).mockResolvedValue({ status: "warn" });
    (setAck as any).mockResolvedValue({ note: "risk accepted for pilot" });

    const res = createMockRes();
    await handlers[ACK_ROUTE](reqWithParams({ note: "risk accepted for pilot" }, "dep_audit"), res);

    expect(auditMocks.entries).toHaveLength(1);
    const entry = auditMocks.entries[0];
    expect(entry).toMatchObject({
      action: "governance_record_updated",
      recordType: "readiness_check_ack",
      recordId: "dep_audit",
      details: expect.objectContaining({ op: "readiness_ack" }),
    });
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
  });

  it("unacknowledging audits governance_record_updated / op readiness_unack", async () => {
    (getCheck as any).mockReturnValue({ id: "dep_audit", title: "Dependency audit" });
    (clearAck as any).mockResolvedValue(true);

    const res = createMockRes();
    await handlers[UNACK_ROUTE](reqWithParams({}, "dep_audit"), res);

    expect(auditMocks.entries).toHaveLength(1);
    const entry = auditMocks.entries[0];
    expect(entry).toMatchObject({
      action: "governance_record_updated",
      recordType: "readiness_check_ack",
      recordId: "dep_audit",
      details: expect.objectContaining({ op: "readiness_unack" }),
    });
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
  });

  // Review fix (Task #550): clearing an ack that does not exist is an
  // idempotent 200 — but it must NOT mint an audit row claiming an unack
  // happened. clearAck reports false and the entryBuilder returns null.
  it("unack of a non-existent ack appends NO audit row (no-op honesty)", async () => {
    (getCheck as any).mockReturnValue({ id: "dep_audit", title: "Dependency audit" });
    (clearAck as any).mockResolvedValue(false);

    const res = createMockRes();
    await handlers[UNACK_ROUTE](reqWithParams({}, "dep_audit"), res);

    expect(auditMocks.entries).toHaveLength(0);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ ok: true, cleared: false }),
    );
  });
});
