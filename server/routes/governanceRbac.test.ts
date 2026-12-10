/**
 * Task #291 — least-privilege RBAC + audit trail for governance routes.
 *
 * Three layers of proof:
 *  1. Registration matrix: every mutating (POST/PATCH/DELETE) governance
 *     route in `analysis.ts`, `dataSources.ts`, and `governance.ts` (the
 *     project-tracking surface closed after Task #291) is registered behind
 *     `requireMinRole("analyst")` — except the two documented read-only
 *     exceptions, which must stay at `requireAuth`.
 *  2. Audit coverage: invoking each mutating handler produces exactly one
 *     `auditGovernanceMutation` call with the right action + recordType;
 *     the read-only exceptions must NOT audit.
 *  3. Real-middleware spot check: the genuine `requireMinRole("analyst")`
 *     403s a viewer and passes an analyst (with the AUTH_DISABLED /
 *     PORTAL_ONLY bypass explicitly cleared).
 */
import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import type { Request, Response, NextFunction } from "express";

// ---- tagged auth mocks so the matrix can see WHICH guard was used ----
vi.mock("../middleware/auth", () => {
  const requireAuth = (_req: Request, _res: Response, next: NextFunction) => next();
  (requireAuth as any).__guard = "requireAuth";
  const requireMinRole = (role: string) => {
    const mw = (_req: Request, _res: Response, next: NextFunction) => next();
    (mw as any).__guard = `requireMinRole:${role}`;
    return mw;
  };
  return { requireAuth, requireMinRole };
});
vi.mock("../middleware/errorHandler", () => ({
  asyncHandler: (fn: Function) => fn,
}));
vi.mock("../middleware/validate", () => ({
  validate: () => {
    const mw = (_req: Request, _res: Response, next: NextFunction) => next();
    (mw as any).__guard = "validate";
    return mw;
  },
}));
// Task #550: the governance audit helper is ATOMIC — it executes the
// mutation callback and appends the audit row in one transaction. This
// executing mock mirrors the contract: run `mutate` against the mocked
// storage, build the entry, capture it (or throw when a test arms
// `failOnce` — the real helper rolls the mutation back and rethrows).
const auditMocks = vi.hoisted(() => ({
  entries: [] as any[],
  failOnce: null as Error | null,
}));
vi.mock("./governanceAudit", () => ({
  auditedGovernanceMutation: vi.fn(async (_req: any, mutate: any, entry: any) => {
    const { storage } = await import("../storage");
    const result = await mutate(storage);
    const e = entry(result);
    if (auditMocks.failOnce && e) {
      const err = auditMocks.failOnce;
      auditMocks.failOnce = null;
      throw err;
    }
    if (e) auditMocks.entries.push(e);
    return result;
  }),
}));

// Generic record returned by every storage call; carries every field any
// audited handler reads (id, jobId, analysisId, name, dataSourceId, ...).
const REC = {
  id: "rec-1",
  jobId: "job-1",
  analysisId: "an-1",
  name: "Rec",
  dataSourceId: "ds-1",
  scriptId: "scr-1",
};
vi.mock("../storage", () => {
  // Cache each mock fn so a test can grab `storage.<method>` and override
  // it (mockResolvedValueOnce) — a fresh fn per property access would make
  // per-test overrides impossible.
  const fns: Record<string, ReturnType<typeof vi.fn>> = {};
  return {
    storage: new Proxy(
      {},
      {
        get: (_t, prop: string) => {
          if (typeof prop !== "string") return undefined;
          if (!fns[prop]) {
            fns[prop] =
              prop.startsWith("get") && (prop.endsWith("s") || prop.endsWith("sByJob"))
                ? vi.fn().mockResolvedValue([])
                : vi.fn().mockResolvedValue({ ...REC });
          }
          return fns[prop];
        },
      },
    ),
  };
});
vi.mock("../services/scriptConverter", () => ({
  analyzeScript: vi.fn().mockReturnValue({
    tableCount: 1,
    variableCount: 0,
    includeCount: 0,
    transformations: [],
  }),
  convertSingleStatement: vi.fn().mockReturnValue(null),
}));
vi.mock("../services/validationEvaluator", () => ({
  evaluateValidationRule: vi.fn().mockReturnValue({
    status: "pending",
    sourceValue: null,
    targetValue: null,
    discrepancy: null,
    discrepancyPercent: null,
    errorMessage: null,
  }),
}));
vi.mock("../services/sectionAccessParser", () => ({
  parseSectionAccessScript: vi.fn().mockReturnValue({
    rules: [],
    warnings: [],
    blockFound: false,
    externalLoadsFound: 0,
    skippedRows: 0,
  }),
}));
// The two RLS-generate routes dynamic-import these services; vi.mock
// intercepts dynamic imports too. translateMany echoes one result per
// rule so bulk + single paths both persist mappings.
vi.mock("../services/adDomainSettings", () => ({
  loadAdDomainConfig: vi.fn().mockResolvedValue({ domain: "CORP" }),
}));
vi.mock("../services/sectionAccessTranslator", () => ({
  translateMany: vi.fn((rules: unknown[]) =>
    rules.map(() => ({
      roleName: "ROLE",
      tableName: "Fact",
      daxFilter: "TRUE()",
      conversionStatus: "converted",
      confidenceScore: 0.9,
      warnings: [],
      sourceComment: "c",
      omittedColumns: [],
      branch: "USER",
    })),
  ),
  summarizeTranslations: vi.fn().mockReturnValue({}),
  detectedToRelationshipEdges: vi.fn().mockReturnValue([]),
}));

vi.mock("../index", () => ({
  log: vi.fn(),
}));

import { registerAnalysisRoutes } from "./analysis";
import { registerDataSourceRoutes } from "./dataSources";
import { registerGovernanceRoutes } from "./governance";
import { storage } from "../storage";
import { convertSingleStatement } from "../services/scriptConverter";

interface RouteReg {
  method: string;
  path: string;
  guards: string[];
  handler: Function;
}

function collectRoutes(): RouteReg[] {
  const routes: RouteReg[] = [];
  const app: any = {};
  for (const method of ["get", "post", "put", "patch", "delete"]) {
    app[method] = (...args: any[]) => {
      const [path, ...rest] = args;
      const handler = rest[rest.length - 1];
      const guards = rest
        .slice(0, -1)
        .map((mw: any) => mw.__guard ?? "unknown")
        .filter((g: string) => g !== "validate");
      routes.push({ method: method.toUpperCase(), path, guards, handler });
    };
  }
  registerAnalysisRoutes(app);
  registerDataSourceRoutes(app);
  registerGovernanceRoutes(app);
  return routes;
}

/** Documented read-only exceptions — POST but no mutation, requireAuth only. */
const READ_ONLY_EXCEPTIONS = new Set([
  "POST /api/themes/:id/export",
  "POST /api/data-sources/:id/test-connection",
]);

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  res.setHeader = vi.fn().mockReturnValue(res);
  return res as Response;
}

function createMockReq(body: Record<string, unknown> = {}): Request {
  return {
    params: { id: "rec-1", jobId: "job-1", sectionAccessId: "sa-1", scriptId: "scr-1" },
    body,
    headers: {},
  } as unknown as Request;
}

describe("Task #291 — governance RBAC registration matrix", () => {
  const routes = collectRoutes();

  it("every mutating governance route requires analyst (except documented read-only exceptions)", () => {
    const mutating = routes.filter((r) => MUTATING_METHODS.has(r.method));
    expect(mutating.length).toBeGreaterThanOrEqual(50);
    for (const r of mutating) {
      const key = `${r.method} ${r.path}`;
      if (READ_ONLY_EXCEPTIONS.has(key)) {
        expect(r.guards, key).toEqual(["requireAuth"]);
      } else {
        expect(r.guards, key).toEqual(["requireMinRole:analyst"]);
      }
    }
  });

  it("both read-only exceptions actually exist (guard against silent renames)", () => {
    const keys = new Set(routes.map((r) => `${r.method} ${r.path}`));
    for (const exception of READ_ONLY_EXCEPTIONS) {
      expect(keys.has(exception), exception).toBe(true);
    }
  });
});

describe("Task #291 — audit coverage of governance mutations", () => {
  const routes = collectRoutes();
  const byKey = new Map(routes.map((r) => [`${r.method} ${r.path}`, r]));

  beforeEach(() => {
    auditMocks.entries.length = 0;
    auditMocks.failOnce = null;
  });

  async function invoke(key: string, body: Record<string, unknown> = {}) {
    const route = byKey.get(key);
    expect(route, key).toBeDefined();
    const res = createMockRes();
    await route!.handler(createMockReq(body), res);
    return res;
  }

  const CASES: Array<{
    key: string;
    action: string;
    recordType: string;
    body?: Record<string, unknown>;
  }> = [
    { key: "POST /api/validation-rules", action: "governance_record_created", recordType: "validation_rule" },
    { key: "PATCH /api/validation-rules/:id", action: "governance_record_updated", recordType: "validation_rule" },
    { key: "DELETE /api/validation-rules/:id", action: "governance_record_deleted", recordType: "validation_rule" },
    { key: "POST /api/validation-rules/:id/run", action: "governance_record_created", recordType: "validation_run" },
    { key: "POST /api/section-access", action: "governance_record_created", recordType: "section_access_rule" },
    { key: "DELETE /api/section-access/:id", action: "governance_record_deleted", recordType: "section_access_rule" },
    { key: "POST /api/rls-mappings", action: "governance_record_created", recordType: "rls_mapping" },
    { key: "POST /api/rls-mappings/generate/:sectionAccessId", action: "governance_record_created", recordType: "rls_mapping" },
    { key: "PATCH /api/rls-mappings/:id", action: "governance_record_updated", recordType: "rls_mapping" },
    { key: "DELETE /api/rls-mappings/:id", action: "governance_record_deleted", recordType: "rls_mapping" },
    { key: "POST /api/load-scripts", action: "governance_record_created", recordType: "load_script" },
    {
      key: "POST /api/load-scripts/parse",
      action: "governance_record_created",
      recordType: "load_script",
      body: { name: "s", scriptType: "inline", content: "LOAD 1;" },
    },
    { key: "DELETE /api/load-scripts/:id", action: "governance_record_deleted", recordType: "load_script" },
    { key: "POST /api/data-lineage", action: "governance_record_created", recordType: "data_lineage" },
    { key: "POST /api/visual-mappings", action: "governance_record_created", recordType: "visual_mapping" },
    { key: "PATCH /api/visual-mappings/:id", action: "governance_record_updated", recordType: "visual_mapping" },
    { key: "POST /api/themes", action: "governance_record_created", recordType: "theme_definition" },
    { key: "POST /api/model-analysis", action: "governance_record_created", recordType: "model_analysis" },
    { key: "POST /api/optimization-recommendations", action: "governance_record_created", recordType: "optimization_recommendation" },
    { key: "PATCH /api/optimization-recommendations/:id", action: "governance_record_updated", recordType: "optimization_recommendation" },
    { key: "POST /api/regression-tests", action: "governance_record_created", recordType: "regression_test" },
    { key: "PATCH /api/regression-tests/:id", action: "governance_record_updated", recordType: "regression_test" },
    { key: "DELETE /api/regression-tests/:id", action: "governance_record_deleted", recordType: "regression_test" },
    { key: "POST /api/regression-tests/:id/run", action: "governance_record_created", recordType: "regression_test_run" },
    { key: "POST /api/test-schedules", action: "governance_record_created", recordType: "test_schedule" },
    { key: "PATCH /api/test-schedules/:id", action: "governance_record_updated", recordType: "test_schedule" },
    { key: "DELETE /api/test-schedules/:id", action: "governance_record_deleted", recordType: "test_schedule" },
    { key: "POST /api/data-sources", action: "governance_record_created", recordType: "data_source" },
    { key: "PATCH /api/data-sources/:id", action: "governance_record_updated", recordType: "data_source" },
    { key: "DELETE /api/data-sources/:id", action: "governance_record_deleted", recordType: "data_source" },
    { key: "POST /api/dependencies", action: "governance_record_created", recordType: "dependency" },
    { key: "DELETE /api/dependencies/:id", action: "governance_record_deleted", recordType: "dependency" },
    // ── governance.ts project-tracking surface (Task #291 follow-up) ──
    { key: "POST /api/migration-metrics/calculate", action: "governance_record_created", recordType: "migration_metrics" },
    { key: "POST /api/roi-tracking", action: "governance_record_created", recordType: "roi_tracking" },
    { key: "PATCH /api/roi-tracking/:id", action: "governance_record_updated", recordType: "roi_tracking" },
    { key: "DELETE /api/roi-tracking/:id", action: "governance_record_deleted", recordType: "roi_tracking" },
    { key: "POST /api/adoption-analytics", action: "governance_record_created", recordType: "adoption_analytics" },
    { key: "PATCH /api/adoption-analytics/:id", action: "governance_record_updated", recordType: "adoption_analytics" },
    { key: "DELETE /api/adoption-analytics/:id", action: "governance_record_deleted", recordType: "adoption_analytics" },
    { key: "POST /api/compliance-certifications", action: "governance_record_created", recordType: "compliance_certification" },
    { key: "PATCH /api/compliance-certifications/:id", action: "governance_record_updated", recordType: "compliance_certification" },
    { key: "DELETE /api/compliance-certifications/:id", action: "governance_record_deleted", recordType: "compliance_certification" },
    { key: "POST /api/risk-scores/calculate/:jobId", action: "governance_record_created", recordType: "risk_score" },
    { key: "POST /api/risk-scores", action: "governance_record_created", recordType: "risk_score" },
    { key: "DELETE /api/risk-scores/:id", action: "governance_record_deleted", recordType: "risk_score" },
    { key: "POST /api/communications", action: "governance_record_created", recordType: "communication" },
    { key: "PATCH /api/communications/:id", action: "governance_record_updated", recordType: "communication" },
    { key: "DELETE /api/communications/:id", action: "governance_record_deleted", recordType: "communication" },
    { key: "POST /api/checklist-items", action: "governance_record_created", recordType: "checklist_item" },
    { key: "PATCH /api/checklist-items/:id", action: "governance_record_updated", recordType: "checklist_item" },
    { key: "DELETE /api/checklist-items/:id", action: "governance_record_deleted", recordType: "checklist_item" },
    { key: "POST /api/training-schedules", action: "governance_record_created", recordType: "training_schedule" },
    { key: "PATCH /api/training-schedules/:id", action: "governance_record_updated", recordType: "training_schedule" },
    { key: "DELETE /api/training-schedules/:id", action: "governance_record_deleted", recordType: "training_schedule" },
  ];

  for (const c of CASES) {
    it(`${c.key} audits ${c.action}/${c.recordType}`, async () => {
      await invoke(c.key, c.body);
      expect(auditMocks.entries).toHaveLength(1);
      const entry = auditMocks.entries[0];
      expect(entry.action).toBe(c.action);
      expect(entry.recordType).toBe(c.recordType);
    });
  }

  it("POST /api/section-access/parse does NOT audit when nothing was persisted", async () => {
    await invoke("POST /api/section-access/parse", { script: "SECTION ACCESS;" });
    expect(auditMocks.entries).toHaveLength(0);
  });

  it("POST /api/rls-mappings/generate-job/:jobId audits one bulk row when mappings were created", async () => {
    vi.mocked(storage.getSectionAccessRulesByJob).mockResolvedValueOnce([{ ...REC }] as any);
    await invoke("POST /api/rls-mappings/generate-job/:jobId");
    expect(auditMocks.entries).toHaveLength(1);
    const entry = auditMocks.entries[0];
    expect(entry.action).toBe("governance_record_created");
    expect(entry.recordType).toBe("rls_mapping");
    expect(entry.details).toMatchObject({ bulk: true, source: "generate-job", mappingsCreated: 1 });
  });

  it("POST /api/rls-mappings/generate-job/:jobId does NOT audit when no rules exist (0 created = no audit)", async () => {
    // Default storage mock returns [] for getSectionAccessRulesByJob.
    await invoke("POST /api/rls-mappings/generate-job/:jobId");
    expect(auditMocks.entries).toHaveLength(0);
  });

  it("POST /api/transformations/:id/convert audits governance_record_updated/script_transformation", async () => {
    vi.mocked(convertSingleStatement).mockReturnValueOnce({
      transformationType: "load",
      powerQueryM: "let x = 1 in x",
      conversionStatus: "converted",
      confidenceScore: 90,
      notes: null,
    } as any);
    await invoke("POST /api/transformations/:id/convert");
    expect(auditMocks.entries).toHaveLength(1);
    const entry = auditMocks.entries[0];
    expect(entry.action).toBe("governance_record_updated");
    expect(entry.recordType).toBe("script_transformation");
  });

  it("POST /api/transformations/:id/convert does NOT audit when the statement cannot be located (422)", async () => {
    // Default convertSingleStatement mock returns null → 422 early return.
    await invoke("POST /api/transformations/:id/convert");
    expect(auditMocks.entries).toHaveLength(0);
  });

  it("read-only exceptions never audit", async () => {
    await invoke("POST /api/data-sources/:id/test-connection");
    expect(auditMocks.entries).toHaveLength(0);
  });

  it("POST /api/risk-scores/calculate-all audits one bulk row when scores were calculated", async () => {
    vi.mocked(storage.getConversionJobs).mockResolvedValueOnce([
      { id: "job-1" },
      { id: "job-2" },
    ] as any);
    await invoke("POST /api/risk-scores/calculate-all");
    expect(auditMocks.entries).toHaveLength(1);
    const entry = auditMocks.entries[0];
    expect(entry.action).toBe("governance_record_created");
    expect(entry.recordType).toBe("risk_score");
    expect(entry.details).toMatchObject({ bulk: true, source: "calculate-all", scoresCalculated: 2 });
  });

  it("POST /api/risk-scores/calculate-all does NOT audit when no jobs exist (0 scored = no audit)", async () => {
    // Default storage mock returns [] for getConversionJobs.
    await invoke("POST /api/risk-scores/calculate-all");
    expect(auditMocks.entries).toHaveLength(0);
  });
});

describe("Task #291 follow-up / Task #550 — governance mutation + audit are atomic and fail-closed", () => {
  const routes = collectRoutes();
  const byKey = new Map(routes.map((r) => [`${r.method} ${r.path}`, r]));

  beforeEach(() => {
    auditMocks.entries.length = 0;
    auditMocks.failOnce = null;
  });

  // Representative governance.ts routes: the success response is NEVER sent
  // when the audit-chain append fails. The helper runs mutation + audit in
  // ONE transaction, so a rejected append rolls the mutation back and
  // propagates through asyncHandler to a 500 rather than a silent success.
  it("POST /api/roi-tracking rejects (no success response) when the audit write fails", async () => {
    auditMocks.failOnce = new Error("audit chain unavailable");
    const route = byKey.get("POST /api/roi-tracking");
    expect(route).toBeDefined();
    const res = createMockRes();
    await expect(
      route!.handler(createMockReq({ jobId: "job-1" }), res),
    ).rejects.toThrow("audit chain unavailable");
    // Fail-closed: the 201 success response must never have been sent.
    expect(res.status).not.toHaveBeenCalledWith(201);
    expect(res.json).not.toHaveBeenCalled();
    // And nothing was recorded as audited for the failed attempt.
    expect(auditMocks.entries).toHaveLength(0);
  });

  it("DELETE /api/training-schedules/:id rejects (no 204) when the audit write fails", async () => {
    auditMocks.failOnce = new Error("audit chain unavailable");
    const route = byKey.get("DELETE /api/training-schedules/:id");
    expect(route).toBeDefined();
    const res = createMockRes();
    await expect(route!.handler(createMockReq(), res)).rejects.toThrow(
      "audit chain unavailable",
    );
    expect(res.status).not.toHaveBeenCalledWith(204);
    expect(res.send).not.toHaveBeenCalled();
    expect(auditMocks.entries).toHaveLength(0);
  });
});

describe("Task #291 — real requireMinRole spot check", () => {
  const savedAuthDisabled = process.env.AUTH_DISABLED;
  const savedPortalOnly = process.env.PORTAL_ONLY;

  afterAll(() => {
    if (savedAuthDisabled === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = savedAuthDisabled;
    if (savedPortalOnly === undefined) delete process.env.PORTAL_ONLY;
    else process.env.PORTAL_ONLY = savedPortalOnly;
  });

  function fakeReq(role: string): Request {
    return {
      isAuthenticated: () => true,
      user: { id: "u1", username: "u", role },
    } as unknown as Request;
  }

  it("403s a viewer and passes an analyst on the genuine middleware", async () => {
    delete process.env.AUTH_DISABLED;
    delete process.env.PORTAL_ONLY;
    const { requireMinRole } = (await vi.importActual(
      "../middleware/auth",
    )) as typeof import("../middleware/auth");
    const guard = requireMinRole("analyst");

    const resViewer = createMockRes();
    const nextViewer = vi.fn();
    guard(fakeReq("viewer"), resViewer, nextViewer);
    expect(nextViewer).not.toHaveBeenCalled();
    expect(resViewer.status).toHaveBeenCalledWith(403);

    const resAnalyst = createMockRes();
    const nextAnalyst = vi.fn();
    guard(fakeReq("analyst"), resAnalyst, nextAnalyst);
    expect(nextAnalyst).toHaveBeenCalledTimes(1);
    expect(resAnalyst.status).not.toHaveBeenCalled();
  });
});
