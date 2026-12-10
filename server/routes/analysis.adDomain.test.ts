/**
 * Integration test for `/api/rls-mappings/generate-job/:jobId`.
 * Exercises the full happy path: AD-domain config propagation,
 * relationship inheritance (REDUCTION on a fact column with a
 * dim edge retargets to the dim), per-rule storage persistence,
 * and the summary payload returned to the caller.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";

vi.mock("../middleware/auth", () => ({
  requireAuth: (_req: Request, _res: Response, next: NextFunction) => next(),
  requireMinRole: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));
// Execute mutation callbacks against the suite's mocked storage while keeping
// unit tests off the real transactional audit chain (and its DB).
vi.mock("./governanceAudit", () => ({
  auditedGovernanceMutation: vi.fn(async (_req: any, mutate: any, entry: any) => {
    const { storage } = await import("../storage");
    const result = await mutate(storage);
    entry(result);
    return result;
  }),
}));
vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));
vi.mock("../middleware/validation", () => ({
  validate: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock("../storage", () => ({
  storage: {
    getSectionAccessRule: vi.fn(),
    getSectionAccessRulesByJob: vi.fn(),
    getConversionJob: vi.fn(),
    createRlsMapping: vi.fn(),
    getRlsMappings: vi.fn().mockResolvedValue([]),
    getRlsMappingsByJob: vi.fn().mockResolvedValue([]),
    getRlsMapping: vi.fn(),
    updateRlsMapping: vi.fn(),
    deleteRlsMapping: vi.fn(),
    getLoadScripts: vi.fn().mockResolvedValue([]),
    getLoadScriptsByJob: vi.fn().mockResolvedValue([]),
    getLoadScript: vi.fn(),
    getScriptTransformations: vi.fn().mockResolvedValue([]),
    getSectionAccessRules: vi.fn().mockResolvedValue([]),
    getDataLineages: vi.fn().mockResolvedValue([]),
    getDataLineagesByJob: vi.fn().mockResolvedValue([]),
    getDependencies: vi.fn().mockResolvedValue([]),
    getDependenciesByJob: vi.fn().mockResolvedValue([]),
    getQvdRegistryEntries: vi.fn().mockResolvedValue([]),
    createDependency: vi.fn(),
    createDataLineage: vi.fn(),
    createSectionAccessRule: vi.fn(),
    createLoadScript: vi.fn(),
    createScriptTransformation: vi.fn(),
  },
}));
vi.mock("../services/adDomainSettings", () => ({
  loadAdDomainConfig: vi.fn().mockResolvedValue({
    defaultDomain: "ACMECORP",
    aliasMap: { LEGACY: "ACMECORP" },
    upnSuffix: "acme.com",
  }),
}));

import { storage } from "../storage";
import { registerAnalysisRoutes } from "./analysis";

function makeRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response;
}

function collect() {
  const routes: Record<string, Function> = {};
  const app: any = {};
  for (const m of ["get", "post", "put", "patch", "delete"]) {
    app[m] = vi.fn((...args: any[]) => {
      routes[`${m.toUpperCase()} ${args[0]}`] = args[args.length - 1];
    });
  }
  registerAnalysisRoutes(app);
  return routes;
}

describe("/api/rls-mappings/generate-job/:jobId — integration", () => {
  let handlers: Record<string, Function>;
  beforeEach(() => {
    vi.clearAllMocks();
    handlers = collect();
  });

  it("returns 200 + empty payload when the job has no SA rules", async () => {
    (storage.getSectionAccessRulesByJob as any).mockResolvedValue([]);
    const res = makeRes();
    await handlers["POST /api/rls-mappings/generate-job/:jobId"](
      { params: { jobId: "job-empty" }, user: { id: "u" } } as any,
      res,
    );
    expect((res.json as any).mock.calls[0][0]).toEqual({ generated: 0, results: [] });
    expect(storage.createRlsMapping).not.toHaveBeenCalled();
  });

  it("propagates AD config + walks relationships for inheritance + persists per-rule mappings", async () => {
    (storage.getSectionAccessRulesByJob as any).mockResolvedValue([
      {
        id: "sa-1",
        jobId: "job-1",
        accessType: "ntname",
        accessField: "NTNAME",
        accessValue: "jdoe",
        reductionFields: null,
        omitFields: null,
        originalScript: "NTNAME, jdoe",
        isActive: 1,
        notes: null,
        createdAt: new Date("2026-05-09T00:00:00Z"),
      },
      {
        id: "sa-2",
        jobId: "job-1",
        accessType: "reduction",
        accessField: "REDUCTION",
        accessValue: null,
        reductionFields: ["REGION"],
        omitFields: null,
        originalScript: "REDUCTION, REGION",
        isActive: 1,
        notes: null,
        createdAt: new Date("2026-05-09T00:00:00Z"),
      },
    ]);
    (storage.getConversionJob as any).mockResolvedValue({
      id: "job-1",
      conversionReport: {
        qvdMetadata: { tableName: "Sales" },
        relationships: {
          detected: [
            {
              fromTable: "Sales",
              fromColumn: "REGION",
              toTable: "DimGeography",
              toColumn: "REGION",
              cardinality: "manyToOne",
            },
          ],
        },
      },
    });
    let createdCount = 0;
    (storage.createRlsMapping as any).mockImplementation(async (m: any) => ({
      id: `m-${++createdCount}`,
      ...m,
    }));

    const res = makeRes();
    await handlers["POST /api/rls-mappings/generate-job/:jobId"](
      { params: { jobId: "job-1" }, user: { id: "u" } } as any,
      res,
    );

    const payload = (res.json as any).mock.calls[0][0];
    expect(payload.generated).toBe(2);
    expect(payload.results).toHaveLength(2);

    // AD config propagation: the NTNAME rule should have used the
    // mocked ACMECORP default domain (NOT the built-in CORP fallback).
    const ntCall = (storage.createRlsMapping as any).mock.calls.find(
      ([m]: any[]) => m.sectionAccessId === "sa-1",
    );
    expect(ntCall[0].daxFilter).toContain("ACMECORP\\jdoe");
    expect(ntCall[0].daxFilter).toContain("jdoe@acme.com");

    // Inheritance: the REDUCTION on REGION should retarget to
    // DimGeography because the relationship graph carries an edge.
    const reduxCall = (storage.createRlsMapping as any).mock.calls.find(
      ([m]: any[]) => m.sectionAccessId === "sa-2",
    );
    expect(reduxCall[0].daxFilter).toContain("DimGeography");
    expect(reduxCall[0].tableName).toBe("Sales");

    // Summary metadata + AD config surface in the response.
    expect(payload.summary.adDomain.defaultDomain).toBe("ACMECORP");
    expect(payload.summary.adDomain.upnSuffix).toBe("acme.com");
    expect(payload.summary.adDomain.aliases).toBe(1);
    expect(payload.summary.total).toBe(2);
  });
});
