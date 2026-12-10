import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';
import { analyzeScript } from '../services/scriptConverter';

vi.mock('../storage', () => ({
  storage: {
    getValidationRules: vi.fn(),
    getValidationRulesByJob: vi.fn(),
    getValidationRule: vi.fn(),
    createValidationRule: vi.fn(),
    updateValidationRule: vi.fn(),
    deleteValidationRule: vi.fn(),
    createValidationResult: vi.fn(),
    getValidationResults: vi.fn(),
    getAllValidationResults: vi.fn(),
    getSectionAccessRules: vi.fn(),
    getSectionAccessRulesByJob: vi.fn(),
    getSectionAccessRule: vi.fn(),
    createSectionAccessRule: vi.fn(),
    deleteSectionAccessRule: vi.fn(),
    getRlsMappings: vi.fn(),
    getRlsMappingsByJob: vi.fn(),
    getRlsMapping: vi.fn(),
    createRlsMapping: vi.fn(),
    updateRlsMapping: vi.fn(),
    deleteRlsMapping: vi.fn(),
    getLoadScripts: vi.fn(),
    getLoadScriptsByJob: vi.fn(),
    getLoadScript: vi.fn(),
    createLoadScript: vi.fn(),
    deleteLoadScript: vi.fn(),
    getScriptTransformations: vi.fn(),
    getScriptTransformation: vi.fn(),
    createScriptTransformation: vi.fn(),
    updateScriptTransformation: vi.fn(),
    getDataLineage: vi.fn(),
    createDataLineage: vi.fn(),
    getVisualMappings: vi.fn(),
    getVisualMapping: vi.fn(),
    createVisualMapping: vi.fn(),
    updateVisualMapping: vi.fn(),
    getThemeDefinitions: vi.fn(),
    getThemeDefinition: vi.fn(),
    createThemeDefinition: vi.fn(),
    getModelAnalysis: vi.fn(),
    getModelAnalysisById: vi.fn(),
    createModelAnalysis: vi.fn(),
    getOptimizationRecommendations: vi.fn(),
    getOptimizationRecommendation: vi.fn(),
    createOptimizationRecommendation: vi.fn(),
    updateOptimizationRecommendation: vi.fn(),
    getRegressionTests: vi.fn(),
    getRegressionTestsByJob: vi.fn(),
    getRegressionTest: vi.fn(),
    createRegressionTest: vi.fn(),
    updateRegressionTest: vi.fn(),
    deleteRegressionTest: vi.fn(),
    createTestRun: vi.fn(),
    getTestRuns: vi.fn(),
    getTestSchedules: vi.fn(),
    getTestSchedule: vi.fn(),
    createTestSchedule: vi.fn(),
    updateTestSchedule: vi.fn(),
    deleteTestSchedule: vi.fn(),
    getConversionJob: vi.fn().mockResolvedValue(null),
    getAppSetting: vi.fn().mockResolvedValue(null),
    upsertAppSetting: vi.fn(),
    deleteAppSetting: vi.fn(),
    createAuditLog: vi.fn(async () => ({})),
  },
}));

vi.mock('../services/adDomainSettings', () => ({
  loadAdDomainConfig: vi.fn().mockResolvedValue({
    defaultDomain: 'CORP',
    aliasMap: {},
    upnSuffix: 'corp.example',
  }),
  loadAdDomainMeta: vi.fn().mockResolvedValue({
    configured: false,
    version: 0,
    config: { defaultDomain: 'CORP', aliasMap: {}, upnSuffix: 'corp.example' },
  }),
}));

// Execute mutation callbacks against the suite's mocked storage while keeping
// unit tests off the real transactional audit chain (and its DB).
const auditMocks = vi.hoisted(() => ({ entries: [] as any[] }));
vi.mock('./governanceAudit', () => ({
  auditedGovernanceMutation: vi.fn(async (_req: any, mutate: any, entry: any) => {
    const { storage } = await import('../storage');
    const result = await mutate(storage);
    const e = entry(result);
    if (e) auditMocks.entries.push(e);
    return result;
  }),
}));

vi.mock('../middleware/auth', () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) => next(),
  requireMinRole: () => (req: Request, res: Response, next: NextFunction) => next(),
}));

vi.mock('../middleware/errorHandler', () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock('../middleware/validate', () => ({
  validate: () => (req: Request, res: Response, next: NextFunction) => next(),
}));

vi.mock('../audit/chain', () => ({
  appendAuditLog: vi.fn(async () => ({})),
}));

import { storage } from '../storage';
import { registerAnalysisRoutes } from './analysis';
import { requireAuth } from '../middleware/auth';

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  res.setHeader = vi.fn().mockReturnValue(res);
  return res as Response;
}

let routeStacks: Record<string, Function[]> = {};

function extractHandlers() {
  const routes: Record<string, Function> = {};
  const app: any = {};
  routeStacks = {};
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    app[method] = vi.fn((...args: any[]) => {
      const key = `${method.toUpperCase()} ${args[0]}`;
      routes[key] = args[args.length - 1];
      routeStacks[key] = args.slice(1);
    });
  }
  registerAnalysisRoutes(app);
  return routes;
}

describe('Analysis Routes', () => {
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    auditMocks.entries.length = 0;
    handlers = extractHandlers();
  });

  describe('GET /api/validation-rules', () => {
    it('returns all validation rules', async () => {
      const rules = [{ id: 'r1', name: 'Rule1' }];
      vi.mocked(storage.getValidationRules).mockResolvedValue(rules as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/validation-rules'](req, res);
      expect(res.json).toHaveBeenCalledWith(rules);
    });
  });

  describe('GET /api/validation-rules/job/:jobId', () => {
    it('returns rules for a job', async () => {
      const rules = [{ id: 'r1', jobId: 'j1' }];
      vi.mocked(storage.getValidationRulesByJob).mockResolvedValue(rules as any);

      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/validation-rules/job/:jobId'](req, res);
      expect(res.json).toHaveBeenCalledWith(rules);
    });
  });

  describe('GET /api/validation-rules/:id', () => {
    it('returns a specific rule', async () => {
      const rule = { id: 'r1', name: 'Rule1' };
      vi.mocked(storage.getValidationRule).mockResolvedValue(rule as any);

      const req = { params: { id: 'r1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/validation-rules/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(rule);
    });

    it('returns 404 for missing rule', async () => {
      vi.mocked(storage.getValidationRule).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/validation-rules/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('POST /api/validation-rules', () => {
    it('creates a validation rule', async () => {
      const rule = { id: 'r1', name: 'NewRule' };
      vi.mocked(storage.createValidationRule).mockResolvedValue(rule as any);

      const req = { body: { name: 'NewRule' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/validation-rules'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('PATCH /api/validation-rules/:id', () => {
    it('updates a validation rule', async () => {
      const rule = { id: 'r1', name: 'Updated' };
      vi.mocked(storage.getValidationRule).mockResolvedValue({
        id: 'r1',
        jobId: 'j1',
      } as any);
      vi.mocked(storage.updateValidationRule).mockResolvedValue(rule as any);

      const req = { params: { id: 'r1' }, body: { name: 'Updated' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/validation-rules/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(rule);
    });

    it('returns 404 for missing rule', async () => {
      vi.mocked(storage.updateValidationRule).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/validation-rules/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('DELETE /api/validation-rules/:id', () => {
    it('deletes a validation rule', async () => {
      vi.mocked(storage.deleteValidationRule).mockResolvedValue(true);

      const req = { params: { id: 'r1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/validation-rules/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('POST /api/validation-rules/:id/run', () => {
    it('returns an honest pending result (never fabricated) when no values are supplied', async () => {
      const rule = { id: 'r1', jobId: 'j1', expectedValue: null, tolerancePercent: null };
      vi.mocked(storage.getValidationRule).mockResolvedValue(rule as any);
      vi.mocked(storage.createValidationResult).mockImplementation(
        async (r: any) => ({ id: 'vr1', ...r }) as any,
      );

      const req = { params: { id: 'r1' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/validation-rules/:id/run'](req, res);
      expect(storage.createValidationResult).toHaveBeenCalledWith(
        expect.objectContaining({ ruleId: 'r1', status: 'pending' }),
      );
      expect(res.json).toHaveBeenCalled();
    });

    it('computes a deterministic verdict from supplied source/target values', async () => {
      const rule = { id: 'r1', jobId: 'j1', expectedValue: null, tolerancePercent: 0 };
      vi.mocked(storage.getValidationRule).mockResolvedValue(rule as any);
      vi.mocked(storage.createValidationResult).mockImplementation(
        async (r: any) => ({ id: 'vr1', ...r }) as any,
      );

      const req = {
        params: { id: 'r1' },
        body: { sourceValue: 100, targetValue: 100 },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/validation-rules/:id/run'](req, res);
      expect(storage.createValidationResult).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'passed', discrepancyPercent: 0 }),
      );
    });

    it('returns 404 for missing rule', async () => {
      vi.mocked(storage.getValidationRule).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/validation-rules/:id/run'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('GET /api/section-access', () => {
    it('returns section access rules', async () => {
      const rules = [{ id: 'sa1' }];
      vi.mocked(storage.getSectionAccessRules).mockResolvedValue(rules as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/section-access'](req, res);
      expect(res.json).toHaveBeenCalledWith(rules);
    });
  });

  describe('POST /api/section-access/parse', () => {
    it('parses a section access script', async () => {
      // Task #260 made the parser honest: only INLINE tables (with real
      // per-row values) yield rules; an external `FROM`/`RESIDENT` load has no
      // values in the pasted script and now reports `parsed: false`. Use a real
      // INLINE Section Access table so it extracts per-row rules (parsed: true).
      // Task #291: the route now persists each rule and audits the bulk create,
      // reading `.id` off every created row — echo the rule back with an id.
      vi.mocked(storage.createSectionAccessRule).mockImplementation(
        async (rule: any) => ({ ...rule, id: `sa-${rule.userId ?? 'x'}` }) as any,
      );
      const req = {
        body: {
          script:
            'Section Access;\nLOAD * INLINE [\nACCESS, USERID\nADMIN, ALICE\nUSER, BOB\n];',
        },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/section-access/parse'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ parsed: true }));
    });

    it('returns 400 when no script provided', async () => {
      const req = { body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/section-access/parse'](req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    });
  });

  describe('GET /api/rls-mappings', () => {
    it('returns RLS mappings', async () => {
      const mappings = [{ id: 'rls1' }];
      vi.mocked(storage.getRlsMappings).mockResolvedValue(mappings as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/rls-mappings'](req, res);
      expect(res.json).toHaveBeenCalledWith(mappings);
    });
  });

  describe('POST /api/rls-mappings/generate/:sectionAccessId', () => {
    it('generates RLS mapping from section access', async () => {
      const sa = { id: 'sa1', jobId: 'j1', accessType: 'user', accessValue: 'user@test.com', omitFields: [], reductionFields: [] };
      vi.mocked(storage.getSectionAccessRule).mockResolvedValue(sa as any);
      vi.mocked(storage.createRlsMapping).mockResolvedValue({ id: 'rls1' } as any);

      const req = { params: { sectionAccessId: 'sa1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/rls-mappings/generate/:sectionAccessId'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('returns 404 for missing section access rule', async () => {
      vi.mocked(storage.getSectionAccessRule).mockResolvedValue(undefined);

      const req = { params: { sectionAccessId: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/rls-mappings/generate/:sectionAccessId'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('GET /api/load-scripts', () => {
    it('returns load scripts', async () => {
      const scripts = [{ id: 'ls1' }];
      vi.mocked(storage.getLoadScripts).mockResolvedValue(scripts as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/load-scripts'](req, res);
      expect(res.json).toHaveBeenCalledWith(scripts);
    });
  });

  describe('GET /api/load-scripts/:id', () => {
    it('returns script with transformations', async () => {
      const script = { id: 'ls1', name: 'Script1', originalContent: 'Data: LOAD * FROM [lib://X/d.csv] (txt);' };
      const transformations = [{ id: 't1' }];
      vi.mocked(storage.getLoadScript).mockResolvedValue(script as any);
      vi.mocked(storage.getScriptTransformations).mockResolvedValue(transformations as any);

      const req = { params: { id: 'ls1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/load-scripts/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        name: 'Script1',
        transformations,
      }));
    });

    it('returns 404 for missing script', async () => {
      vi.mocked(storage.getLoadScript).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/load-scripts/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('POST /api/load-scripts/parse', () => {
    it('returns 400 when no script provided', async () => {
      const req = { body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/load-scripts/parse'](req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    });

    it('persists real, fidelity-graded transformations and never fabricates "converted"', async () => {
      vi.mocked(storage.createLoadScript).mockResolvedValue({ id: 's1', name: 'Sales', scriptType: 'qvs' } as any);
      vi.mocked(storage.createScriptTransformation).mockResolvedValue({} as any);
      const persisted = [{ id: 't1', scriptId: 's1', transformationType: 'load', conversionStatus: 'converted' }];
      vi.mocked(storage.getScriptTransformations).mockResolvedValue(persisted as any);

      const req = {
        body: {
          name: 'Sales',
          scriptType: 'qvs',
          content: 'Sales:\nSQL SELECT CustomerID, Amount FROM dbo.Sales;\nColors:\nLOAD * INLINE [\nColor\nRed\n];',
        },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/load-scripts/parse'](req, res);

      expect(storage.createLoadScript).toHaveBeenCalledTimes(1);
      expect(storage.createScriptTransformation).toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 's1', transformations: persisted }));

      // Honesty invariant: nothing persisted as "converted" may carry the old
      // fabricated placeholder M, and a "converted" row must be high-confidence.
      const persistedArgs = vi.mocked(storage.createScriptTransformation).mock.calls.map((c) => c[0] as any);
      expect(persistedArgs.length).toBeGreaterThan(0);
      for (const t of persistedArgs) {
        expect(['converted', 'partial', 'manual_required', 'not_supported']).toContain(t.conversionStatus);
        if (t.conversionStatus === 'converted') {
          expect(t.powerQueryM).not.toContain('Sql.Database("server", "database")');
          expect(t.confidenceScore ?? 0).toBeGreaterThanOrEqual(80);
        }
      }
      // Task #296: INLINE literals convert for real — the emitted M embeds
      // the literal rows, so "converted" here is honest, not fabricated.
      // Prove it by checking the actual data made it into the M.
      const inlineRow = persistedArgs.find((t) => /INLINE/i.test(t.originalCode ?? ''));
      expect(inlineRow).toBeDefined();
      expect(inlineRow.conversionStatus).toBe('converted');
      expect(inlineRow.powerQueryM).toContain('Red');
      expect(inlineRow.confidenceScore).toBe(90);
    });
  });

  describe('POST /api/transformations/:id/convert', () => {
    it('returns 404 for missing transformation', async () => {
      vi.mocked(storage.getScriptTransformation).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/transformations/:id/convert'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('re-emits a single statement via the real engine (no hardcoded template)', async () => {
      const content = 'Sales:\nSQL SELECT CustomerID, Amount FROM dbo.Sales;';
      const [seed] = analyzeScript(content).transformations;
      // Fixture sanity: a real SQL SELECT must genuinely convert.
      expect(seed.conversionStatus).toBe('converted');

      vi.mocked(storage.getScriptTransformation).mockResolvedValue({
        id: 't1',
        scriptId: 's1',
        originalCode: seed.originalCode,
        tableName: seed.tableName,
      } as any);
      vi.mocked(storage.getLoadScript).mockResolvedValue({ id: 's1', originalContent: content } as any);
      vi.mocked(storage.updateScriptTransformation).mockImplementation(
        async (_id: string, updates: any) => ({ id: 't1', ...updates }) as any,
      );

      const req = { params: { id: 't1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/transformations/:id/convert'](req, res);

      const updateArg = vi.mocked(storage.updateScriptTransformation).mock.calls[0][1] as any;
      expect(updateArg.powerQueryM).not.toContain('Sql.Database("server", "database")');
      expect(updateArg.conversionStatus).toBe('converted');
      expect(updateArg.powerQueryM).toContain('Sql.Database');
      expect(res.json).toHaveBeenCalled();
    });
  });

  describe('GET /api/data-lineage/:jobId', () => {
    it('returns data lineage', async () => {
      const lineage = [{ id: 'dl1' }];
      vi.mocked(storage.getDataLineage).mockResolvedValue(lineage as any);

      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/data-lineage/:jobId'](req, res);
      expect(res.json).toHaveBeenCalledWith(lineage);
    });
  });

  describe('GET /api/visual-mappings/:jobId', () => {
    it('returns visual mappings', async () => {
      const mappings = [{ id: 'vm1' }];
      vi.mocked(storage.getVisualMappings).mockResolvedValue(mappings as any);

      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/visual-mappings/:jobId'](req, res);
      expect(res.json).toHaveBeenCalledWith(mappings);
    });
  });

  describe('job-scoped metadata authorization', () => {
    const guardedRoutes = [
      'GET /api/validation-rules/job/:jobId',
      'GET /api/section-access/job/:jobId',
      'GET /api/rls-mappings/job/:jobId',
      'GET /api/load-scripts/job/:jobId',
      'GET /api/data-lineage/:jobId',
      'GET /api/visual-mappings/:jobId',
      'GET /api/themes/:jobId',
      'GET /api/model-analysis/:jobId',
      'GET /api/regression-tests/job/:jobId',
    ];

    it.each(guardedRoutes)('%s resolves the jobId parameter through requireScope', async (routeKey) => {
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        department: 'cardiology',
        dataClass: 'limited_dataset',
      } as any);
      const req = {
        params: { jobId: 'j1' },
        isAuthenticated: () => true,
        user: {
          role: 'viewer',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['limited_dataset'],
        },
      } as unknown as Request;
      const res = createMockRes();
      const next = vi.fn();

      await routeStacks[routeKey][1](req, res, next);

      expect(storage.getConversionJob).toHaveBeenCalledWith('j1');
      expect(next).toHaveBeenCalledOnce();
      expect(routeStacks[routeKey][0]).toBe(requireAuth);
    });

    it('returns the standard audited denial for a cross-department metadata read', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        department: 'oncology',
        dataClass: 'phi',
      } as any);
      const req = {
        params: { jobId: 'j1' },
        isAuthenticated: () => true,
        user: {
          id: 'u1',
          username: 'alice',
          role: 'viewer',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['phi'],
        },
      } as unknown as Request;
      const res = createMockRes();

      await routeStacks['GET /api/visual-mappings/:jobId'][1](req, res, vi.fn());

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Out of scope',
        code: 'ABAC_SCOPE_DENIED',
      });
    });

    it('resolves a theme export through the theme id and its owning job', async () => {
      vi.mocked(storage.getThemeDefinition).mockResolvedValue({
        id: 't1',
        jobId: 'j1',
      } as any);
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        department: 'cardiology',
        dataClass: 'limited_dataset',
      } as any);
      const req = {
        params: { id: 't1' },
        isAuthenticated: () => true,
        user: {
          role: 'viewer',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['limited_dataset'],
        },
      } as unknown as Request;
      const next = vi.fn();

      await routeStacks['POST /api/themes/:id/export'][1](req, createMockRes(), next);

      expect(storage.getThemeDefinition).toHaveBeenCalledWith('t1');
      expect(storage.getConversionJob).toHaveBeenCalledWith('j1');
      expect(next).toHaveBeenCalledOnce();
    });

    it.each([
      'POST /api/validation-rules',
      'POST /api/section-access',
      'POST /api/load-scripts',
      'POST /api/data-lineage',
      'POST /api/visual-mappings',
      'POST /api/themes',
      'POST /api/model-analysis',
      'POST /api/regression-tests',
      'POST /api/test-schedules',
    ])('%s scopes the caller-selected job before creating metadata', async (routeKey) => {
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        department: 'cardiology',
        dataClass: 'limited_dataset',
      } as any);
      const req = {
        body: { jobId: 'j1' },
        isAuthenticated: () => true,
        user: {
          role: 'analyst',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['limited_dataset'],
        },
      } as unknown as Request;
      const next = vi.fn();

      await routeStacks[routeKey][3](req, createMockRes(), next);

      expect(routeStacks[routeKey][0]).toBe(requireAuth);
      expect(storage.getConversionJob).toHaveBeenCalledWith('j1');
      expect(next).toHaveBeenCalledOnce();
    });

    it.each([
      ['GET /api/optimization-recommendations/:analysisId', 1],
      ['POST /api/optimization-recommendations', 3],
    ])('%s resolves the model analysis and owning job through requireScope', async (routeKey, scopeIndex) => {
      vi.mocked(storage.getModelAnalysisById).mockResolvedValue({
        id: 'a1',
        jobId: 'j1',
      } as any);
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        department: 'cardiology',
        dataClass: 'limited_dataset',
      } as any);
      const req = {
        params: { analysisId: 'a1' },
        body: { analysisId: 'a1' },
        isAuthenticated: () => true,
        user: {
          role: routeKey.startsWith('POST') ? 'analyst' : 'viewer',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['limited_dataset'],
        },
      } as unknown as Request;
      const next = vi.fn();

      await routeStacks[routeKey][scopeIndex](req, createMockRes(), next);

      expect(routeStacks[routeKey][0]).toBe(requireAuth);
      expect(storage.getModelAnalysisById).toHaveBeenCalledWith('a1');
      expect(storage.getConversionJob).toHaveBeenCalledWith('j1');
      expect(next).toHaveBeenCalledOnce();
    });

    it('denies cross-department access to optimization recommendations', async () => {
      vi.mocked(storage.getModelAnalysisById).mockResolvedValue({
        id: 'a1',
        jobId: 'j1',
      } as any);
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        department: 'oncology',
        dataClass: 'phi',
      } as any);
      const req = {
        params: { analysisId: 'a1' },
        isAuthenticated: () => true,
        user: {
          id: 'u1',
          username: 'alice',
          role: 'viewer',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['phi'],
        },
      } as unknown as Request;
      const res = createMockRes();

      await routeStacks['GET /api/optimization-recommendations/:analysisId'][1](
        req,
        res,
        vi.fn(),
      );

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Out of scope',
        code: 'ABAC_SCOPE_DENIED',
      });
    });

    it('scopes visual-mapping updates through the existing mapping job', async () => {
      vi.mocked(storage.getVisualMapping).mockResolvedValue({
        id: 'vm1',
        jobId: 'j1',
      } as any);
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        department: 'cardiology',
        dataClass: 'limited_dataset',
      } as any);
      const req = {
        params: { id: 'vm1' },
        body: {},
        isAuthenticated: () => true,
        user: {
          role: 'analyst',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['limited_dataset'],
        },
      } as unknown as Request;
      const next = vi.fn();

      await routeStacks['PATCH /api/visual-mappings/:id'][3](req, createMockRes(), next);

      expect(routeStacks['PATCH /api/visual-mappings/:id'][0]).toBe(requireAuth);
      expect(storage.getVisualMapping).toHaveBeenCalledWith('vm1');
      expect(storage.getConversionJob).toHaveBeenCalledWith('j1');
      expect(next).toHaveBeenCalledOnce();
    });

    it('scopes recommendation updates through the existing recommendation and analysis', async () => {
      vi.mocked(storage.getOptimizationRecommendation).mockResolvedValue({
        id: 'or1',
        analysisId: 'a1',
      } as any);
      vi.mocked(storage.getModelAnalysisById).mockResolvedValue({
        id: 'a1',
        jobId: 'j1',
      } as any);
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        department: 'cardiology',
        dataClass: 'limited_dataset',
      } as any);
      const req = {
        params: { id: 'or1' },
        body: {},
        isAuthenticated: () => true,
        user: {
          role: 'analyst',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['limited_dataset'],
        },
      } as unknown as Request;
      const next = vi.fn();

      await routeStacks['PATCH /api/optimization-recommendations/:id'][3](
        req,
        createMockRes(),
        next,
      );

      expect(routeStacks['PATCH /api/optimization-recommendations/:id'][0]).toBe(requireAuth);
      expect(storage.getOptimizationRecommendation).toHaveBeenCalledWith('or1');
      expect(storage.getModelAnalysisById).toHaveBeenCalledWith('a1');
      expect(storage.getConversionJob).toHaveBeenCalledWith('j1');
      expect(next).toHaveBeenCalledOnce();
    });
  });

  describe('PATCH /api/visual-mappings/:id', () => {
    it('returns 404 for missing visual mapping', async () => {
      vi.mocked(storage.getVisualMapping).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/visual-mappings/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.updateVisualMapping).not.toHaveBeenCalled();
    });

    it('rejects reassignment to a different job', async () => {
      vi.mocked(storage.getVisualMapping).mockResolvedValue({
        id: 'vm1',
        jobId: 'j1',
      } as any);
      const req = {
        params: { id: 'vm1' },
        body: { jobId: 'j2' },
      } as unknown as Request;
      const res = createMockRes();

      await handlers['PATCH /api/visual-mappings/:id'](req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(storage.updateVisualMapping).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/model-analysis/:jobId', () => {
    it('returns model analysis', async () => {
      const analysis = { id: 'ma1' };
      vi.mocked(storage.getModelAnalysis).mockResolvedValue(analysis as any);

      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/model-analysis/:jobId'](req, res);
      expect(res.json).toHaveBeenCalledWith(analysis);
    });

    it('returns 404 for missing analysis', async () => {
      vi.mocked(storage.getModelAnalysis).mockResolvedValue(undefined);

      const req = { params: { jobId: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/model-analysis/:jobId'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('PATCH /api/optimization-recommendations/:id', () => {
    it('returns 404 for missing recommendation', async () => {
      vi.mocked(storage.getOptimizationRecommendation).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/optimization-recommendations/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.updateOptimizationRecommendation).not.toHaveBeenCalled();
    });

    it('rejects reassignment to a different model analysis', async () => {
      vi.mocked(storage.getOptimizationRecommendation).mockResolvedValue({
        id: 'or1',
        analysisId: 'a1',
      } as any);
      const req = {
        params: { id: 'or1' },
        body: { analysisId: 'a2' },
      } as unknown as Request;
      const res = createMockRes();

      await handlers['PATCH /api/optimization-recommendations/:id'](req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(storage.updateOptimizationRecommendation).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/regression-tests', () => {
    it('returns all regression tests', async () => {
      const tests = [{ id: 'rt1' }];
      vi.mocked(storage.getRegressionTests).mockResolvedValue(tests as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/regression-tests'](req, res);
      expect(res.json).toHaveBeenCalledWith(tests);
    });
  });

  describe('POST /api/regression-tests/:id/run', () => {
    it('records a PENDING run (never fabricates) when no measured values are supplied', async () => {
      const test = { id: 'rt1' };
      vi.mocked(storage.getRegressionTest).mockResolvedValue(test as any);
      vi.mocked(storage.createTestRun).mockResolvedValue({ id: 'tr1' } as any);
      vi.mocked(storage.updateRegressionTest).mockResolvedValue({} as any);

      const req = { params: { id: 'rt1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/regression-tests/:id/run'](req, res);
      expect(storage.createTestRun).toHaveBeenCalledWith(
        expect.objectContaining({
          testId: 'rt1',
          status: 'pending',
          qlikValue: null,
          powerbiValue: null,
          discrepancyPercent: null,
        }),
      );
      expect(storage.updateRegressionTest).toHaveBeenCalledWith(
        'rt1',
        expect.objectContaining({ lastStatus: 'pending' }),
      );
      expect(res.json).toHaveBeenCalled();
    });

    it('computes a REAL pass from measured qlikValue + powerbiValue within tolerance', async () => {
      const test = { id: 'rt2', tolerancePercent: 5 };
      vi.mocked(storage.getRegressionTest).mockResolvedValue(test as any);
      vi.mocked(storage.createTestRun).mockResolvedValue({ id: 'tr2' } as any);
      vi.mocked(storage.updateRegressionTest).mockResolvedValue({} as any);

      const req = { params: { id: 'rt2' }, body: { qlikValue: 100, powerbiValue: 100 } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/regression-tests/:id/run'](req, res);
      expect(storage.createTestRun).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'passed', discrepancyPercent: 0 }),
      );
    });

    it('fails a measured run whose discrepancy exceeds tolerance', async () => {
      const test = { id: 'rt3', tolerancePercent: 5 };
      vi.mocked(storage.getRegressionTest).mockResolvedValue(test as any);
      vi.mocked(storage.createTestRun).mockResolvedValue({ id: 'tr3' } as any);
      vi.mocked(storage.updateRegressionTest).mockResolvedValue({} as any);

      const req = { params: { id: 'rt3' }, body: { qlikValue: 100, powerbiValue: 130 } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/regression-tests/:id/run'](req, res);
      expect(storage.createTestRun).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failed', discrepancyPercent: 30 }),
      );
    });

    it('returns 404 for missing test', async () => {
      vi.mocked(storage.getRegressionTest).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/regression-tests/:id/run'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('PATCH /api/regression-tests/:id', () => {
    it('returns 404 for missing test', async () => {
      vi.mocked(storage.getRegressionTest).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/regression-tests/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('PATCH /api/test-schedules/:id', () => {
    it('returns 404 for missing schedule', async () => {
      vi.mocked(storage.getTestSchedule).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/test-schedules/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  // ── Sprint #15 turn 6: cover the remaining handlers
  describe('GET /api/section-access/job/:jobId', () => {
    it('returns rules for a job', async () => {
      vi.mocked(storage.getSectionAccessRulesByJob).mockResolvedValue([{ id: 'sa1' }] as any);
      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/section-access/job/:jobId'](req, res);
      expect(storage.getSectionAccessRulesByJob).toHaveBeenCalledWith('j1');
    });
  });

  describe('POST /api/section-access', () => {
    it('creates a section access rule', async () => {
      vi.mocked(storage.createSectionAccessRule).mockResolvedValue({ id: 'sa1' } as any);
      const req = { body: { accessType: 'user', accessValue: 'a@b.com' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/section-access'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('DELETE /api/section-access/:id', () => {
    it('deletes', async () => {
      vi.mocked(storage.deleteSectionAccessRule).mockResolvedValue(true);
      const req = { params: { id: 'sa1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/section-access/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('GET /api/rls-mappings/job/:jobId', () => {
    it('returns mappings for a job', async () => {
      vi.mocked(storage.getRlsMappingsByJob).mockResolvedValue([{ id: 'rls1' }] as any);
      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/rls-mappings/job/:jobId'](req, res);
      expect(storage.getRlsMappingsByJob).toHaveBeenCalledWith('j1');
    });
  });

  describe('POST /api/rls-mappings', () => {
    it('creates an RLS mapping', async () => {
      vi.mocked(storage.createRlsMapping).mockResolvedValue({ id: 'rls1' } as any);
      const req = { body: { jobId: 'j1', daxFilter: 'TRUE()' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/rls-mappings'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('POST /api/rls-mappings/generate/:sectionAccessId (other branches)', () => {
    it('generates a group-based RLS mapping with restrictions', async () => {
      vi.mocked(storage.getSectionAccessRule).mockResolvedValue({
        id: 'sa1', jobId: 'j1', accessType: 'group', accessValue: 'Finance',
        omitFields: ['Salary'], reductionFields: ['Region'],
      } as any);
      vi.mocked(storage.createRlsMapping).mockResolvedValue({ id: 'rls1' } as any);

      const req = { params: { sectionAccessId: 'sa1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/rls-mappings/generate/:sectionAccessId'](req, res);
      const created = vi.mocked(storage.createRlsMapping).mock.calls[0][0] as any;
      // Task #60 translator emits PATHCONTAINS for group membership;
      // OMIT downgrades status → manual_required and surfaces
      // omittedColumns; REDUCTION ANDs a per-row predicate.
      expect(created.daxFilter).toContain("UserGroups");
      expect(created.daxFilter).toContain('Finance');
      expect(created.daxFilter).toContain('Region');
      expect(created.conversionStatus).toBe('manual_required');
      expect(created.userMapping.omittedColumns).toEqual([
        { column: 'Salary', table: 'SecurityTable' },
      ]);
    });

    it('fails closed with FALSE() when accessType is unknown and no restrictions', async () => {
      vi.mocked(storage.getSectionAccessRule).mockResolvedValue({
        id: 'sa1', jobId: 'j1', accessType: 'other', accessValue: '',
        omitFields: [], reductionFields: [],
      } as any);
      vi.mocked(storage.createRlsMapping).mockResolvedValue({ id: 'rls1' } as any);

      const req = { params: { sectionAccessId: 'sa1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/rls-mappings/generate/:sectionAccessId'](req, res);
      const created = vi.mocked(storage.createRlsMapping).mock.calls[0][0] as any;
      // Task #60 fails closed (FALSE()) for unknown accessType — the
      // pre-task TRUE() default was a security footgun (any user
      // matched). The translator emits an empty branch with status
      // needs_review so an analyst defines the rule explicitly.
      // Empty/unknown accessType fails closed (FALSE()) with status
      // incompatible — analyst must define the rule explicitly.
      expect(created.daxFilter).toBe('FALSE()');
      expect(['incompatible', 'needs_review']).toContain(created.conversionStatus);
    });

    it('persists translator confidence as INT 0..100 (not 0..1)', async () => {
      vi.mocked(storage.getSectionAccessRule).mockResolvedValue({
        id: 'sa1', jobId: 'j1', accessType: 'user',
        accessField: 'USERID', accessValue: 'jdoe@x.com',
        omitFields: [], reductionFields: [],
      } as any);
      vi.mocked(storage.createRlsMapping).mockResolvedValue({ id: 'rls1' } as any);

      const req = { params: { sectionAccessId: 'sa1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/rls-mappings/generate/:sectionAccessId'](req, res);
      const created = vi.mocked(storage.createRlsMapping).mock.calls[0][0] as any;
      // Translator returns 0.95 for clean USER branch; persist site
      // multiplies by 100 to match the rls_mappings.confidence_score
      // INT column + Security Converter UI's 0..100 scale.
      expect(created.confidenceScore).toBe(95);
      expect(Number.isInteger(created.confidenceScore)).toBe(true);
    });
  });

  describe('PATCH /api/rls-mappings/:id', () => {
    it('updates an RLS mapping (happy)', async () => {
      vi.mocked(storage.getRlsMapping).mockResolvedValue({
        id: 'rls1',
        jobId: 'j1',
        sectionAccessId: 'sa1',
      } as any);
      vi.mocked(storage.updateRlsMapping).mockResolvedValue({ id: 'rls1' } as any);
      const req = { params: { id: 'rls1' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/rls-mappings/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith({ id: 'rls1' });
    });

    it('returns 404 for missing mapping', async () => {
      vi.mocked(storage.getRlsMapping).mockResolvedValue(undefined);
      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/rls-mappings/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('DELETE /api/rls-mappings/:id', () => {
    it('deletes', async () => {
      vi.mocked(storage.deleteRlsMapping).mockResolvedValue(true);
      const req = { params: { id: 'rls1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/rls-mappings/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('GET /api/load-scripts/job/:jobId', () => {
    it('returns scripts for a job', async () => {
      vi.mocked(storage.getLoadScriptsByJob).mockResolvedValue([{ id: 'ls1' }] as any);
      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/load-scripts/job/:jobId'](req, res);
      expect(storage.getLoadScriptsByJob).toHaveBeenCalledWith('j1');
    });
  });

  describe('POST /api/load-scripts', () => {
    it('creates a load script', async () => {
      vi.mocked(storage.createLoadScript).mockResolvedValue({ id: 'ls1' } as any);
      const req = { body: { jobId: 'j1', code: 'LOAD ...' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/load-scripts'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('DELETE /api/load-scripts/:id', () => {
    it('deletes', async () => {
      vi.mocked(storage.deleteLoadScript).mockResolvedValue(true);
      const req = { params: { id: 'ls1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/load-scripts/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('GET /api/transformations/:scriptId', () => {
    it('returns transformations', async () => {
      vi.mocked(storage.getScriptTransformations).mockResolvedValue([{ id: 't1' }] as any);
      const req = { params: { scriptId: 's1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/transformations/:scriptId'](req, res);
      expect(res.json).toHaveBeenCalledWith([{ id: 't1' }]);
    });
  });

  describe('POST /api/data-lineage', () => {
    it('creates a lineage record', async () => {
      vi.mocked(storage.createDataLineage).mockResolvedValue({ id: 'dl1' } as any);
      const req = { body: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/data-lineage'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('POST /api/visual-mappings', () => {
    it('creates a visual mapping', async () => {
      vi.mocked(storage.createVisualMapping).mockResolvedValue({ id: 'vm1' } as any);
      const req = { body: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/visual-mappings'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('GET /api/themes/:jobId', () => {
    it('returns themes for a job', async () => {
      vi.mocked(storage.getThemeDefinitions).mockResolvedValue([{ id: 't1' }] as any);
      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/themes/:jobId'](req, res);
      expect(storage.getThemeDefinitions).toHaveBeenCalledWith('j1');
    });
  });

  describe('POST /api/themes', () => {
    it('creates a theme definition', async () => {
      vi.mocked(storage.createThemeDefinition).mockResolvedValue({ id: 't1' } as any);
      const req = { body: { jobId: 'j1', name: 'Brand', primaryColor: '#000' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/themes'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('POST /api/themes/:id/export (Power BI theme builder)', () => {
    it('exports a found theme as a Power BI JSON theme', async () => {
      vi.mocked(storage.getThemeDefinition).mockResolvedValue(
        { id: 't1', jobId: 'j1', name: 'Brand', primaryColor: '#123456', fontFamily: 'Arial', secondaryColors: ['#abcdef'] } as any,
      );
      const req = { params: { id: 't1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/themes/:id/export'](req, res);
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'application/json');
      expect(res.setHeader).toHaveBeenCalledWith('Content-Disposition', expect.stringContaining('Brand.json'));
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.dataColors[0]).toBe('#123456');
      expect(body.dataColors[1]).toBe('#abcdef');
      expect(body.textClasses.title.fontFace).toBe('Arial');
      expect(storage.createAuditLog).toHaveBeenCalledWith(expect.objectContaining({ jobId: 'j1' }));
    });

    it('returns 404 instead of fabricating a default theme for an unknown id', async () => {
      vi.mocked(storage.getThemeDefinition).mockResolvedValue(undefined);
      const req = { params: { id: 'missing' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/themes/:id/export'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('POST /api/model-analysis', () => {
    it('creates a model analysis', async () => {
      vi.mocked(storage.createModelAnalysis).mockResolvedValue({ id: 'ma1' } as any);
      const req = { body: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/model-analysis'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('GET /api/optimization-recommendations/:analysisId', () => {
    it('returns recommendations for an analysis', async () => {
      vi.mocked(storage.getOptimizationRecommendations).mockResolvedValue([{ id: 'or1' }] as any);
      const req = { params: { analysisId: 'a1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/optimization-recommendations/:analysisId'](req, res);
      expect(storage.getOptimizationRecommendations).toHaveBeenCalledWith('a1');
    });
  });

  describe('POST /api/optimization-recommendations', () => {
    it('creates a recommendation', async () => {
      vi.mocked(storage.createOptimizationRecommendation).mockResolvedValue({ id: 'or1' } as any);
      const req = { body: { analysisId: 'a1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/optimization-recommendations'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('GET /api/regression-tests/job/:jobId + GET /:id (happy)', () => {
    it('returns tests for a job', async () => {
      vi.mocked(storage.getRegressionTestsByJob).mockResolvedValue([{ id: 'rt1' }] as any);
      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/regression-tests/job/:jobId'](req, res);
      expect(storage.getRegressionTestsByJob).toHaveBeenCalledWith('j1');
    });

    it('returns single test (happy)', async () => {
      vi.mocked(storage.getRegressionTest).mockResolvedValue({ id: 'rt1' } as any);
      const req = { params: { id: 'rt1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/regression-tests/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith({ id: 'rt1' });
    });

    it('returns 404 for single missing test', async () => {
      vi.mocked(storage.getRegressionTest).mockResolvedValue(undefined);
      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/regression-tests/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('POST /api/regression-tests + DELETE', () => {
    it('creates', async () => {
      vi.mocked(storage.createRegressionTest).mockResolvedValue({ id: 'rt1' } as any);
      const req = { body: { name: 'r1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/regression-tests'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('updates (happy)', async () => {
      vi.mocked(storage.getRegressionTest).mockResolvedValue({
        id: 'rt1',
        jobId: 'j1',
      } as any);
      vi.mocked(storage.updateRegressionTest).mockResolvedValue({ id: 'rt1' } as any);
      const req = { params: { id: 'rt1' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/regression-tests/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith({ id: 'rt1' });
    });

    it('deletes', async () => {
      vi.mocked(storage.deleteRegressionTest).mockResolvedValue(true);
      const req = { params: { id: 'rt1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/regression-tests/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('GET /api/test-runs/:testId', () => {
    it('returns test runs', async () => {
      vi.mocked(storage.getTestRuns).mockResolvedValue([{ id: 'tr1' }] as any);
      const req = { params: { testId: 'rt1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/test-runs/:testId'](req, res);
      expect(storage.getTestRuns).toHaveBeenCalledWith('rt1');
    });
  });

  describe('GET + POST + DELETE /api/test-schedules', () => {
    it('GET returns all schedules', async () => {
      vi.mocked(storage.getTestSchedules).mockResolvedValue([{ id: 'ts1' }] as any);
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/test-schedules'](req, res);
      expect(res.json).toHaveBeenCalledWith([{ id: 'ts1' }]);
    });

    it('POST creates', async () => {
      vi.mocked(storage.createTestSchedule).mockResolvedValue({ id: 'ts1' } as any);
      const req = { body: { name: 'nightly' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/test-schedules'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('PATCH updates (happy)', async () => {
      vi.mocked(storage.getTestSchedule).mockResolvedValue({
        id: 'ts1',
        jobId: 'j1',
      } as any);
      vi.mocked(storage.updateTestSchedule).mockResolvedValue({ id: 'ts1' } as any);
      const req = { params: { id: 'ts1' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/test-schedules/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith({ id: 'ts1' });
    });

    it('DELETE removes', async () => {
      vi.mocked(storage.deleteTestSchedule).mockResolvedValue(true);
      const req = { params: { id: 'ts1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/test-schedules/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('GET /api/validation-results/:ruleId', () => {
    it('returns results', async () => {
      vi.mocked(storage.getValidationResults).mockResolvedValue([{ id: 'vr1' }] as any);
      const req = { params: { ruleId: 'r1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/validation-results/:ruleId'](req, res);
      expect(storage.getValidationResults).toHaveBeenCalledWith('r1');
    });
  });

  describe('GET /api/validation-results', () => {
    it('returns all results with rule names', async () => {
      vi.mocked(storage.getAllValidationResults).mockResolvedValue([
        { id: 'vr1', ruleName: 'Row count parity' },
      ] as any);
      const req = {} as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/validation-results'](req, res);
      expect(storage.getAllValidationResults).toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith([
        { id: 'vr1', ruleName: 'Row count parity' },
      ]);
    });

    it('is protected by requireAuth', () => {
      const captured: Record<string, any[]> = {};
      const app: any = {};
      for (const m of ['get', 'post', 'put', 'patch', 'delete']) {
        app[m] = (...args: any[]) => {
          captured[`${m.toUpperCase()} ${args[0]}`] = args;
        };
      }
      registerAnalysisRoutes(app);
      expect(captured['GET /api/validation-results']).toContain(requireAuth);
    });
  });

  describe('comprehensive metadata scope coverage', () => {
    const collectionCases: Array<[string, keyof typeof storage]> = [
      ['GET /api/validation-rules', 'getValidationRules'],
      ['GET /api/validation-results', 'getAllValidationResults'],
      ['GET /api/section-access', 'getSectionAccessRules'],
      ['GET /api/rls-mappings', 'getRlsMappings'],
      ['GET /api/load-scripts', 'getLoadScripts'],
      ['GET /api/regression-tests', 'getRegressionTests'],
      ['GET /api/test-schedules', 'getTestSchedules'],
    ];

    it('requires authentication before every analysis route', () => {
      for (const stack of Object.values(routeStacks)) {
        expect(stack[0]).toBe(requireAuth);
      }
    });

    it.each(collectionCases)('%s passes the caller scope into storage', async (routeKey, method) => {
      const storageMethod = storage[method] as ReturnType<typeof vi.fn>;
      storageMethod.mockResolvedValue([]);
      const req = {
        user: {
          role: 'viewer',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['limited_dataset'],
        },
      } as unknown as Request;

      await handlers[routeKey](req, createMockRes());

      expect(storageMethod).toHaveBeenCalledWith({
        role: 'viewer',
        departmentAllowlist: ['cardiology'],
        dataClassAllowlist: ['limited_dataset'],
      });
    });

    const childCases = [
      {
        name: 'validation rule',
        routeKey: 'GET /api/validation-rules/:id',
        scopeIndex: 1,
        params: { id: 'r1' },
        setup: () => vi.mocked(storage.getValidationRule).mockResolvedValue({ id: 'r1', jobId: 'j1' } as any),
      },
      {
        name: 'Section Access rule',
        routeKey: 'DELETE /api/section-access/:id',
        scopeIndex: 2,
        params: { id: 'sa1' },
        setup: () => vi.mocked(storage.getSectionAccessRule).mockResolvedValue({ id: 'sa1', jobId: 'j1' } as any),
      },
      {
        name: 'RLS mapping',
        routeKey: 'PATCH /api/rls-mappings/:id',
        scopeIndex: 3,
        params: { id: 'rls1' },
        setup: () => vi.mocked(storage.getRlsMapping).mockResolvedValue({ id: 'rls1', jobId: 'j1' } as any),
      },
      {
        name: 'load script',
        routeKey: 'GET /api/load-scripts/:id',
        scopeIndex: 1,
        params: { id: 's1' },
        setup: () => vi.mocked(storage.getLoadScript).mockResolvedValue({ id: 's1', jobId: 'j1' } as any),
      },
      {
        name: 'script transformation',
        routeKey: 'POST /api/transformations/:id/convert',
        scopeIndex: 2,
        params: { id: 't1' },
        setup: () => {
          vi.mocked(storage.getScriptTransformation).mockResolvedValue({ id: 't1', scriptId: 's1' } as any);
          vi.mocked(storage.getLoadScript).mockResolvedValue({ id: 's1', jobId: 'j1' } as any);
        },
      },
      {
        name: 'regression test',
        routeKey: 'GET /api/regression-tests/:id',
        scopeIndex: 1,
        params: { id: 'rt1' },
        setup: () => vi.mocked(storage.getRegressionTest).mockResolvedValue({ id: 'rt1', jobId: 'j1' } as any),
      },
      {
        name: 'test schedule',
        routeKey: 'DELETE /api/test-schedules/:id',
        scopeIndex: 2,
        params: { id: 'ts1' },
        setup: () => vi.mocked(storage.getTestSchedule).mockResolvedValue({ id: 'ts1', jobId: 'j1' } as any),
      },
    ];

    it.each(childCases)('$name resolves its authoritative parent job', async ({ routeKey, scopeIndex, params, setup }) => {
      setup();
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        department: 'cardiology',
        dataClass: 'limited_dataset',
      } as any);
      const req = {
        params,
        isAuthenticated: () => true,
        user: {
          role: 'analyst',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['limited_dataset'],
        },
      } as unknown as Request;
      const next = vi.fn();

      await routeStacks[routeKey][scopeIndex](req, createMockRes(), next);

      expect(storage.getConversionJob).toHaveBeenCalledWith('j1');
      expect(next).toHaveBeenCalledOnce();
    });

    it.each(childCases)('$name denies a caller outside the parent job scope', async ({ routeKey, scopeIndex, params, setup }) => {
      setup();
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        department: 'oncology',
        dataClass: 'phi',
      } as any);
      const req = {
        params,
        isAuthenticated: () => true,
        user: {
          id: 'u1',
          username: 'alice',
          role: 'analyst',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['phi'],
        },
      } as unknown as Request;
      const res = createMockRes();
      const next = vi.fn();

      await routeStacks[routeKey][scopeIndex](req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Out of scope',
        code: 'ABAC_SCOPE_DENIED',
      });
    });

    it('resolves RLS creation through its authoritative Section Access rule', async () => {
      vi.mocked(storage.getSectionAccessRule).mockResolvedValue({ id: 'sa1', jobId: 'j1' } as any);
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        department: 'cardiology',
        dataClass: 'limited_dataset',
      } as any);
      const req = {
        body: { sectionAccessId: 'sa1', jobId: 'j1' },
        isAuthenticated: () => true,
        user: {
          role: 'analyst',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['limited_dataset'],
        },
      } as unknown as Request;
      const next = vi.fn();

      await routeStacks['POST /api/rls-mappings'][3](req, createMockRes(), next);

      expect(storage.getSectionAccessRule).toHaveBeenCalledWith('sa1');
      expect(storage.getConversionJob).toHaveBeenCalledWith('j1');
      expect(next).toHaveBeenCalledOnce();
    });

    it('scopes load-script parsing when the caller supplies a job', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        department: 'cardiology',
        dataClass: 'limited_dataset',
      } as any);
      const req = {
        body: { jobId: 'j1' },
        isAuthenticated: () => true,
        user: {
          role: 'analyst',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['limited_dataset'],
        },
      } as unknown as Request;
      const next = vi.fn();

      await routeStacks['POST /api/load-scripts/parse'][2](req, createMockRes(), next);

      expect(storage.getConversionJob).toHaveBeenCalledWith('j1');
      expect(next).toHaveBeenCalledOnce();
    });
  });

  describe('immutable metadata parent associations', () => {
    const cases = [
      {
        routeKey: 'PATCH /api/validation-rules/:id',
        getter: 'getValidationRule',
        updater: 'updateValidationRule',
        current: { id: 'r1', jobId: 'j1' },
        body: { jobId: 'j2' },
      },
      {
        routeKey: 'PATCH /api/rls-mappings/:id',
        getter: 'getRlsMapping',
        updater: 'updateRlsMapping',
        current: { id: 'rls1', jobId: 'j1', sectionAccessId: 'sa1' },
        body: { sectionAccessId: 'sa2' },
      },
      {
        routeKey: 'PATCH /api/regression-tests/:id',
        getter: 'getRegressionTest',
        updater: 'updateRegressionTest',
        current: { id: 'rt1', jobId: 'j1' },
        body: { jobId: 'j2' },
      },
      {
        routeKey: 'PATCH /api/test-schedules/:id',
        getter: 'getTestSchedule',
        updater: 'updateTestSchedule',
        current: { id: 'ts1', jobId: 'j1' },
        body: { jobId: 'j2' },
      },
    ];

    it.each(cases)('$routeKey rejects parent reassignment', async ({ routeKey, getter, updater, current, body }) => {
      vi.mocked((storage as any)[getter]).mockResolvedValue(current);
      const req = {
        params: { id: current.id },
        body,
      } as unknown as Request;
      const res = createMockRes();

      await handlers[routeKey](req, res);

      expect(res.status).toHaveBeenCalledWith(400);
      expect((storage as any)[updater]).not.toHaveBeenCalled();
    });
  });

  // Review fix (Task #550): a DELETE whose storage call matched no row must
  // answer 404 and mint NO governance_record_deleted audit row — the
  // entryBuilder returns null for a no-op, keeping the chain honest.
  describe('delete no-op honesty (missing id → 404, no audit row)', () => {
    const cases: Array<[string, string]> = [
      ['DELETE /api/validation-rules/:id', 'deleteValidationRule'],
      ['DELETE /api/section-access/:id', 'deleteSectionAccessRule'],
      ['DELETE /api/rls-mappings/:id', 'deleteRlsMapping'],
      ['DELETE /api/load-scripts/:id', 'deleteLoadScript'],
      ['DELETE /api/regression-tests/:id', 'deleteRegressionTest'],
      ['DELETE /api/test-schedules/:id', 'deleteTestSchedule'],
    ];
    for (const [route, method] of cases) {
      it(`${route} → 404, no audit entry`, async () => {
        vi.mocked((storage as any)[method]).mockResolvedValue(false);
        const req = { params: { id: 'missing' } } as unknown as Request;
        const res = createMockRes();
        await handlers[route](req, res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith(
          expect.objectContaining({ error: expect.stringContaining('not found') }),
        );
        expect(auditMocks.entries).toHaveLength(0);
      });
    }
  });
});
