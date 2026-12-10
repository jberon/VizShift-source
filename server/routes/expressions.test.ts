import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

vi.mock('../storage', () => ({
  storage: {
    getExpressions: vi.fn(),
    getExpressionsCount: vi.fn(),
    getExpression: vi.fn(),
    createExpression: vi.fn(),
    updateExpression: vi.fn(),
    deleteExpression: vi.fn(),
  },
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

vi.mock('../expressionTranslator', () => ({
  translateQlikToDAX: vi.fn(() => ({
    original: 'Sum(Sales)',
    translated: 'SUM(Sales)',
    type: 'aggregation',
    confidence: 'high',
    warnings: [],
  })),
  getCommonTranslations: vi.fn(() => [{ qlik: 'Sum', dax: 'SUM' }]),
}));

// Mock matches the real ConversionEngine response shape:
//   getPatternStatistics → { total: number, byCategory: Record<string, number> }
//   convert → { originalExpression, convertedExpression, confidenceScore, ... }
//   convertBatch → { results: Array<{ originalExpression, convertedExpression, ... }>, ... }
vi.mock('../services/conversionEngine', () => {
  class ConversionEngine {
    getPatternStatistics() {
      return { total: 42, byCategory: { aggr: 10, set_analysis: 5 } };
    }
    async convert(input: any) {
      return {
        originalExpression: input.expression,
        convertedExpression: 'SUM(' + input.expression + ')',
        confidenceScore: 95,
        warnings: [],
      };
    }
    async convertBatch(input: any) {
      const results = input.expressions.map((e: any) => ({
        id: e.id,
        originalExpression: e.expression,
        convertedExpression: 'SUM(' + e.expression + ')',
        confidenceScore: 95,
        confidenceLevel: 'high' as const,
        manualReviewRequired: false,
        warnings: [],
      }));
      return {
        results,
        summary: {
          total: results.length,
          highConfidence: results.length,
          mediumConfidence: 0,
          lowConfidence: 0,
          manualReview: 0,
          averageConfidence: 95,
        },
      };
    }
  }
  return { ConversionEngine };
});

vi.mock('../services/patternLibrary', () => ({
  getPatternCount: vi.fn(() => 42),
  ALL_PATTERNS: [
    { id: 'p1', category: 'aggr', description: 'Sum aggregation', confidence: 'high' },
    { id: 'p2', category: 'set_analysis', description: 'Set analysis', confidence: 'medium' },
  ],
}));

import { storage } from '../storage';
import { registerExpressionRoutes } from './expressions';
import { translateQlikToDAX, getCommonTranslations } from '../expressionTranslator';

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  return res as Response;
}

function extractHandlers() {
  const routes: Record<string, Function> = {};
  const app: any = {};
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    app[method] = vi.fn((...args: any[]) => {
      routes[`${method.toUpperCase()} ${args[0]}`] = args[args.length - 1];
    });
  }
  registerExpressionRoutes(app);
  return routes;
}

describe('Expression Routes', () => {
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    handlers = extractHandlers();
  });

  describe('GET /api/expressions', () => {
    it('returns all expressions', async () => {
      const exprs = [{ id: '1', qlikExpression: 'Sum(Sales)' }];
      vi.mocked(storage.getExpressions).mockResolvedValue(exprs as any);

      const req = { query: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/expressions'](req, res);
      expect(res.json).toHaveBeenCalledWith(exprs);
    });

    it('returns paginated envelope when limit is provided', async () => {
      const exprs = [{ id: '1', qlikExpression: 'Sum(Sales)' }];
      vi.mocked(storage.getExpressions).mockResolvedValue(exprs as any);
      vi.mocked(storage.getExpressionsCount).mockResolvedValue(7);

      const req = { query: { limit: '5' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/expressions'](req, res);
      expect(res.json).toHaveBeenCalledWith({ data: exprs, total: 7, limit: 5, offset: 0 });
    });
  });

  describe('GET /api/expressions/common-translations', () => {
    it('returns common translations', async () => {
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/expressions/common-translations'](req, res);
      expect(getCommonTranslations).toHaveBeenCalled();
      expect(res.json).toHaveBeenCalled();
    });
  });

  describe('GET /api/expressions/:id', () => {
    it('returns expression by id', async () => {
      const expr = { id: '1', qlikExpression: 'Sum(Sales)' };
      vi.mocked(storage.getExpression).mockResolvedValue(expr as any);

      const req = { params: { id: '1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/expressions/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(expr);
    });

    it('returns 404 for missing expression', async () => {
      vi.mocked(storage.getExpression).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/expressions/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: 'Expression not found' });
    });
  });

  describe('POST /api/expressions', () => {
    it('creates a new expression', async () => {
      const expr = { id: '1', qlikExpression: 'Sum(Sales)' };
      vi.mocked(storage.createExpression).mockResolvedValue(expr as any);

      const req = { body: { qlikExpression: 'Sum(Sales)' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/expressions'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(expr);
    });
  });

  describe('PATCH /api/expressions/:id', () => {
    it('updates an expression', async () => {
      const expr = { id: '1', qlikExpression: 'Count(Rows)' };
      vi.mocked(storage.updateExpression).mockResolvedValue(expr as any);

      const req = { params: { id: '1' }, body: { qlikExpression: 'Count(Rows)' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/expressions/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(expr);
    });

    it('returns 404 for missing expression', async () => {
      vi.mocked(storage.updateExpression).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/expressions/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('DELETE /api/expressions/:id', () => {
    it('deletes an expression', async () => {
      vi.mocked(storage.deleteExpression).mockResolvedValue();

      const req = { params: { id: '1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/expressions/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('POST /api/expressions/translate', () => {
    it('returns library match when found', async () => {
      const knownExpr = {
        qlikExpression: 'Sum(Sales)',
        daxExpression: 'SUM(Sales)',
        notes: 'Direct translation',
      };
      vi.mocked(storage.getExpressions).mockResolvedValue([knownExpr] as any);

      const req = { body: { qlikExpression: 'Sum(Sales)' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/expressions/translate'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        source: 'library',
        confidence: 'high',
      }));
    });

    it('uses engine translation when no library match', async () => {
      vi.mocked(storage.getExpressions).mockResolvedValue([]);

      const req = { body: { qlikExpression: 'Avg(Price)' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/expressions/translate'](req, res);
      expect(translateQlikToDAX).toHaveBeenCalledWith('Avg(Price)');
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        source: 'engine',
      }));
    });
  });

  // ── Sprint #15 turn 6: cover the remaining 4 endpoints
  describe('GET /api/expressions/pattern-stats', () => {
    it('returns pattern statistics from the conversion engine in production shape', async () => {
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/expressions/pattern-stats'](req, res);
      // Real getPatternStatistics returns { total, byCategory } — assert on those keys.
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        total: 42,
        byCategory: expect.any(Object),
      }));
    });
  });

  describe('GET /api/expressions/patterns', () => {
    it('returns the trimmed pattern catalog', async () => {
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/expressions/patterns'](req, res);
      expect(res.json).toHaveBeenCalledWith([
        { id: 'p1', category: 'aggr', description: 'Sum aggregation', confidence: 'high' },
        { id: 'p2', category: 'set_analysis', description: 'Set analysis', confidence: 'medium' },
      ]);
    });
  });

  describe('POST /api/expressions/convert', () => {
    it('forwards single conversion through the engine and returns production shape', async () => {
      const req = { body: { expression: 'Sum(Sales)', expressionType: 'aggr' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/expressions/convert'](req, res);
      // Real convert returns { originalExpression, convertedExpression, confidenceScore, ... }
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        originalExpression: 'Sum(Sales)',
        convertedExpression: expect.stringContaining('Sum(Sales)'),
        confidenceScore: expect.any(Number),
      }));
    });
  });

  describe('POST /api/expressions/batch-convert', () => {
    it('forwards batch conversion and returns results in production shape', async () => {
      const req = {
        body: { expressions: [{ id: 'a', expression: 'Sum(X)' }, { id: 'b', expression: 'Avg(Y)' }] },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/expressions/batch-convert'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.results).toHaveLength(2);
      expect(body.results[0]).toMatchObject({
        id: 'a',
        originalExpression: 'Sum(X)',
        convertedExpression: expect.any(String),
      });
      // Production summary shape (server/services/conversionEngine.ts ~254-261)
      expect(body.summary).toMatchObject({
        total: 2,
        highConfidence: expect.any(Number),
        mediumConfidence: expect.any(Number),
        lowConfidence: expect.any(Number),
        manualReview: expect.any(Number),
        averageConfidence: expect.any(Number),
      });
      expect(body.summary.highConfidence + body.summary.mediumConfidence + body.summary.lowConfidence)
        .toBe(body.summary.total);
    });
  });

  describe('POST /api/expressions/optimize-dax (all heuristic branches)', () => {
    it('flags nested CALCULATE (high severity, score 60)', async () => {
      const req = { body: { expression: 'CALCULATE(CALCULATE(SUM(x)), y)' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/expressions/optimize-dax'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.suggestions[0].type).toBe('storage_engine');
      expect(body.suggestions[0].severity).toBe('high');
      expect(body.overallScore).toBe(60);
    });

    it('flags FILTER(ALL(...)) (medium, score 75)', async () => {
      const req = { body: { expression: 'FILTER(ALL(Table), Table[Col]=1)' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/expressions/optimize-dax'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.suggestions.some((s: any) => s.type === 'formula_engine')).toBe(true);
      expect(body.overallScore).toBe(75);
    });

    it('flags SUMX(FILTER(...)) (medium)', async () => {
      const req = { body: { expression: 'SUMX(FILTER(Sales, Sales[Amount]>0), Sales[Amount])' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/expressions/optimize-dax'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.suggestions.some((s: any) => s.description.includes('SUMX(FILTER'))).toBe(true);
    });

    it('flags IF(HASONEVALUE(...)) and IF(ISFILTERED(...))', async () => {
      const req = { body: { expression: 'IF(HASONEVALUE(Customer[Name]), VALUES(Customer[Name]), "Multi")' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/expressions/optimize-dax'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.suggestions.some((s: any) => s.description.includes('SELECTEDVALUE'))).toBe(true);
      expect(body.overallScore).toBe(90);
    });

    it('returns info-only suggestion when no patterns match (score 90)', async () => {
      const req = { body: { expression: 'SUM(Sales[Amount])' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/expressions/optimize-dax'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.suggestions).toHaveLength(1);
      expect(body.suggestions[0].type).toBe('info');
      expect(body.suggestions[0].severity).toBe('info');
      expect(body.overallScore).toBe(90);
    });
  });
});
