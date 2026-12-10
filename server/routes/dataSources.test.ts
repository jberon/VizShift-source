import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

vi.mock('../storage', () => ({
  storage: {
    getDataSources: vi.fn(),
    getDataSource: vi.fn(),
    createDataSource: vi.fn(),
    updateDataSource: vi.fn(),
    deleteDataSource: vi.fn(),
    getDependencies: vi.fn(),
    getDependenciesByJob: vi.fn(),
    getDependenciesBySource: vi.fn(),
    createDependency: vi.fn(),
    deleteDependency: vi.fn(),
    getConversionJobs: vi.fn(),
  },
}));

// Task #291 — governance mutations write audit rows; keep unit tests off the
// real SHA-256 chain (and its DB) by stubbing the single audit helper.
const auditMocks = vi.hoisted(() => ({ entries: [] as any[] }));
vi.mock('./governanceAudit', () => ({
  auditedGovernanceMutation: vi.fn(async (_req: any, mutate: any, entry: any) => {
    const { storage } = await import('../storage');
    const result = await mutate(storage);
    const auditEntry = entry(result);
    if (auditEntry) auditMocks.entries.push(auditEntry);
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

import { storage } from '../storage';
import { registerDataSourceRoutes } from './dataSources';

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
  registerDataSourceRoutes(app);
  return routes;
}

describe('DataSource Routes', () => {
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    auditMocks.entries.length = 0;
    handlers = extractHandlers();
  });

  describe('GET /api/data-sources', () => {
    it('returns data sources with dependency counts', async () => {
      const sources = [{ id: 's1', name: 'DB1' }];
      const deps = [{ id: 'd1', dataSourceId: 's1', jobId: 'j1' }];
      vi.mocked(storage.getDataSources).mockResolvedValue(sources as any);
      vi.mocked(storage.getDependencies).mockResolvedValue(deps as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/data-sources'](req, res);
      expect(res.json).toHaveBeenCalledWith([
        expect.objectContaining({ name: 'DB1', linkedDashboardsCount: 1 }),
      ]);
    });
  });

  describe('GET /api/data-sources/:id', () => {
    it('returns data source with linked dashboards', async () => {
      const source = { id: 's1', name: 'DB1' };
      const deps = [{ id: 'd1', dataSourceId: 's1', jobId: 'j1' }];
      const jobs = [{ id: 'j1', name: 'Dashboard1' }];
      vi.mocked(storage.getDataSource).mockResolvedValue(source as any);
      vi.mocked(storage.getDependenciesBySource).mockResolvedValue(deps as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);

      const req = { params: { id: 's1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/data-sources/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        name: 'DB1',
        linkedDashboards: expect.any(Array),
      }));
    });

    it('returns 404 for missing source', async () => {
      vi.mocked(storage.getDataSource).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/data-sources/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('POST /api/data-sources', () => {
    it('creates a new data source', async () => {
      const source = { id: 's1', name: 'NewDB' };
      vi.mocked(storage.createDataSource).mockResolvedValue(source as any);

      const req = { body: { name: 'NewDB' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/data-sources'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(source);
      expect(auditMocks.entries).toEqual([{
        action: 'governance_record_created',
        recordType: 'data_source',
        recordId: 's1',
        details: { name: 'NewDB' },
      }]);
    });
  });

  describe('PATCH /api/data-sources/:id', () => {
    it('updates a data source', async () => {
      const source = { id: 's1', name: 'Updated' };
      vi.mocked(storage.updateDataSource).mockResolvedValue(source as any);

      const req = { params: { id: 's1' }, body: { name: 'Updated' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/data-sources/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(source);
      expect(auditMocks.entries).toEqual([{
        action: 'governance_record_updated',
        recordType: 'data_source',
        recordId: 's1',
        details: { name: 'Updated' },
      }]);
    });

    it('returns 404 for missing source', async () => {
      vi.mocked(storage.updateDataSource).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/data-sources/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(auditMocks.entries).toHaveLength(0);
    });
  });

  describe('DELETE /api/data-sources/:id', () => {
    it('deletes a data source', async () => {
      vi.mocked(storage.deleteDataSource).mockResolvedValue(true);

      const req = { params: { id: 's1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/data-sources/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
      expect(auditMocks.entries).toEqual([{
        action: 'governance_record_deleted',
        recordType: 'data_source',
        recordId: 's1',
      }]);
    });
  });

  describe('POST /api/data-sources/:id/test-connection', () => {
    it('returns 404 for missing source', async () => {
      vi.mocked(storage.getDataSource).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/data-sources/:id/test-connection'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('does NOT fabricate a result and never mutates credentialStatus', async () => {
      vi.mocked(storage.getDataSource).mockResolvedValue(
        { id: 's1', name: 'SalesDB', credentialStatus: 'pending' } as any,
      );

      const req = { params: { id: 's1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/data-sources/:id/test-connection'](req, res);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ success: false, verified: false }),
      );
      expect(storage.updateDataSource).not.toHaveBeenCalled();
      expect(auditMocks.entries).toHaveLength(0);
    });
  });

  describe('GET /api/dependencies', () => {
    it('returns enriched dependencies', async () => {
      const deps = [{ id: 'd1', jobId: 'j1', dataSourceId: 's1' }];
      const jobs = [{ id: 'j1', name: 'Dashboard1' }];
      const sources = [{ id: 's1', name: 'DB1' }];
      vi.mocked(storage.getDependencies).mockResolvedValue(deps as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);
      vi.mocked(storage.getDataSources).mockResolvedValue(sources as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/dependencies'](req, res);
      expect(res.json).toHaveBeenCalledWith([
        expect.objectContaining({ dashboardName: 'Dashboard1', dataSourceName: 'DB1' }),
      ]);
    });
  });

  describe('POST /api/dependencies', () => {
    it('creates a dependency', async () => {
      const dep = { id: 'd1', jobId: 'j1', dataSourceId: 's1' };
      vi.mocked(storage.createDependency).mockResolvedValue(dep as any);

      const req = { body: { jobId: 'j1', dataSourceId: 's1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/dependencies'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(auditMocks.entries).toEqual([{
        action: 'governance_record_created',
        recordType: 'dependency',
        recordId: 'd1',
        jobId: 'j1',
        details: { dataSourceId: 's1' },
      }]);
    });
  });

  describe('DELETE /api/dependencies/:id', () => {
    it('deletes a dependency', async () => {
      vi.mocked(storage.deleteDependency).mockResolvedValue(true);

      const req = { params: { id: 'd1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/dependencies/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
      expect(auditMocks.entries).toEqual([{
        action: 'governance_record_deleted',
        recordType: 'dependency',
        recordId: 'd1',
      }]);
    });
  });

  describe('GET /api/dependencies/by-job/:jobId', () => {
    it('returns dependencies for a job', async () => {
      const deps = [{ id: 'd1', jobId: 'j1', dataSourceId: 's1' }];
      const sources = [{ id: 's1', name: 'DB1' }];
      vi.mocked(storage.getDependenciesByJob).mockResolvedValue(deps as any);
      vi.mocked(storage.getDataSources).mockResolvedValue(sources as any);

      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/dependencies/by-job/:jobId'](req, res);
      expect(res.json).toHaveBeenCalledWith([
        expect.objectContaining({ dataSourceName: 'DB1' }),
      ]);
    });
  });

  describe('GET /api/dependencies/by-source/:sourceId', () => {
    it('returns dependencies for a source', async () => {
      const deps = [{ id: 'd1', jobId: 'j1', dataSourceId: 's1' }];
      const jobs = [{ id: 'j1', name: 'Dashboard1' }];
      vi.mocked(storage.getDependenciesBySource).mockResolvedValue(deps as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);

      const req = { params: { sourceId: 's1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/dependencies/by-source/:sourceId'](req, res);
      expect(res.json).toHaveBeenCalledWith([
        expect.objectContaining({ dashboardName: 'Dashboard1' }),
      ]);
    });
  });

  // Review fix (Task #550): a DELETE whose storage call matched no row must
  // answer 404 and mint NO governance_record_deleted audit row — the
  // entryBuilder returns null for a no-op, keeping the chain honest.
  describe('delete no-op honesty (missing id → 404, no audit row)', () => {
    const cases: Array<[string, string]> = [
      ['DELETE /api/data-sources/:id', 'deleteDataSource'],
      ['DELETE /api/dependencies/:id', 'deleteDependency'],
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
