import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

vi.mock('../storage', () => ({
  storage: {
    getMigrationPhases: vi.fn(),
    getMigrationPhase: vi.fn(),
    createMigrationPhase: vi.fn(),
    updateMigrationPhase: vi.fn(),
    deleteMigrationPhase: vi.fn(),
    getPhaseAssignments: vi.fn(),
    getPhaseAssignmentsByPhase: vi.fn(),
    createPhaseAssignment: vi.fn(),
    updatePhaseAssignment: vi.fn(),
    deletePhaseAssignment: vi.fn(),
    getIntegrationConnections: vi.fn(),
    getIntegrationConnection: vi.fn(),
    createIntegrationConnection: vi.fn(),
    updateIntegrationConnection: vi.fn(),
    deleteIntegrationConnection: vi.fn(),
    getConversionJobs: vi.fn(),
    createConversionJob: vi.fn(),
    createAuditLog: vi.fn(),
    getQlikApps: vi.fn(),
    createQlikApp: vi.fn(),
    deleteQlikAppsByConnection: vi.fn(),
    getPowerbiWorkspaces: vi.fn(),
    createPowerbiWorkspace: vi.fn(),
    deletePowerbiWorkspacesByConnection: vi.fn(),
    getDeployments: vi.fn(),
    getDeploymentsByJob: vi.fn(),
    createDeployment: vi.fn(),
    getDataSource: vi.fn(),
    getDataSources: vi.fn(),
    getDependenciesBySource: vi.fn(),
    getDependenciesByJob: vi.fn(),
    getDependencies: vi.fn(),
    getConversionJob: vi.fn(),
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

vi.mock('../index', () => ({
  log: vi.fn(),
}));

import { storage } from '../storage';
import { registerMigrationRoutes } from './migration';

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
  registerMigrationRoutes(app);
  return routes;
}

describe('Migration Routes', () => {
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    handlers = extractHandlers();
  });

  describe('GET /api/migration-phases', () => {
    it('returns phases with dashboard counts', async () => {
      const phases = [{ id: 'p1', name: 'Wave 1', status: 'active' }];
      const assignments = [
        { id: 'a1', phaseId: 'p1', jobId: 'j1', signoffStatus: 'approved' },
        { id: 'a2', phaseId: 'p1', jobId: 'j2', signoffStatus: 'pending' },
      ];
      vi.mocked(storage.getMigrationPhases).mockResolvedValue(phases as any);
      vi.mocked(storage.getPhaseAssignments).mockResolvedValue(assignments as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/migration-phases'](req, res);
      expect(res.json).toHaveBeenCalledWith([
        expect.objectContaining({ dashboardCount: 2, approvedCount: 1 }),
      ]);
    });
  });

  describe('GET /api/migration-phases/:id', () => {
    it('returns phase with dashboards', async () => {
      const phase = { id: 'p1', name: 'Wave 1' };
      const assignments = [{ id: 'a1', phaseId: 'p1', jobId: 'j1' }];
      const jobs = [{ id: 'j1', name: 'Dashboard1' }];
      vi.mocked(storage.getMigrationPhase).mockResolvedValue(phase as any);
      vi.mocked(storage.getPhaseAssignmentsByPhase).mockResolvedValue(assignments as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);

      const req = { params: { id: 'p1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/migration-phases/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        name: 'Wave 1',
        dashboards: expect.any(Array),
      }));
    });

    it('returns 404 for missing phase', async () => {
      vi.mocked(storage.getMigrationPhase).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/migration-phases/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('POST /api/migration-phases', () => {
    it('creates a new phase', async () => {
      const phase = { id: 'p1', name: 'Wave 1' };
      vi.mocked(storage.createMigrationPhase).mockResolvedValue(phase as any);

      const req = { body: { name: 'Wave 1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/migration-phases'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('PATCH /api/migration-phases/:id', () => {
    it('updates a phase', async () => {
      const phase = { id: 'p1', name: 'Updated' };
      vi.mocked(storage.updateMigrationPhase).mockResolvedValue(phase as any);

      const req = { params: { id: 'p1' }, body: { name: 'Updated' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/migration-phases/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(phase);
    });

    it('returns 404 for missing phase', async () => {
      vi.mocked(storage.updateMigrationPhase).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/migration-phases/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('DELETE /api/migration-phases/:id', () => {
    it('deletes a phase', async () => {
      vi.mocked(storage.deleteMigrationPhase).mockResolvedValue();

      const req = { params: { id: 'p1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/migration-phases/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('POST /api/phase-assignments', () => {
    it('creates a phase assignment', async () => {
      const assignment = { id: 'a1', phaseId: 'p1', jobId: 'j1' };
      vi.mocked(storage.createPhaseAssignment).mockResolvedValue(assignment as any);

      const req = { body: { phaseId: 'p1', jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/phase-assignments'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('PATCH /api/phase-assignments/:id', () => {
    it('updates a phase assignment', async () => {
      const assignment = { id: 'a1', signoffStatus: 'approved' };
      vi.mocked(storage.updatePhaseAssignment).mockResolvedValue(assignment as any);

      const req = { params: { id: 'a1' }, body: { signoffStatus: 'approved' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/phase-assignments/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(assignment);
    });

    it('returns 404 for missing assignment', async () => {
      vi.mocked(storage.updatePhaseAssignment).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/phase-assignments/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('GET /api/integrations', () => {
    it('returns integration connections', async () => {
      const connections = [{ id: 'c1', name: 'Qlik Cloud' }];
      vi.mocked(storage.getIntegrationConnections).mockResolvedValue(connections as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/integrations'](req, res);
      expect(res.json).toHaveBeenCalledWith(connections);
    });
  });

  describe('GET /api/integrations/:id', () => {
    it('returns 404 for missing integration', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/integrations/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('POST /api/integrations', () => {
    it('creates an integration', async () => {
      const conn = { id: 'c1', name: 'Qlik Cloud' };
      vi.mocked(storage.createIntegrationConnection).mockResolvedValue(conn as any);

      const req = { body: { name: 'Qlik Cloud' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('POST /api/jobs/import-qlik', () => {
    it('imports a Qlik app as a job', async () => {
      const job = { id: 'j1', name: 'TestApp' };
      vi.mocked(storage.createConversionJob).mockResolvedValue(job as any);
      vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);

      const req = {
        body: { connectionId: 'c1', qlikAppId: 'app1', name: 'TestApp' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/jobs/import-qlik'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('returns 400 for missing fields', async () => {
      const req = {
        body: { connectionId: 'c1' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/jobs/import-qlik'](req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    });
  });

  describe('GET /api/deployments', () => {
    it('returns deployments', async () => {
      const deployments = [{ id: 'd1' }];
      vi.mocked(storage.getDeployments).mockResolvedValue(deployments as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/deployments'](req, res);
      expect(res.json).toHaveBeenCalledWith(deployments);
    });
  });

  describe('GET /api/impact-analysis/source/:sourceId', () => {
    it('returns impact analysis for a source', async () => {
      const source = { id: 's1', name: 'DB1' };
      const deps = [{ id: 'd1', dataSourceId: 's1', jobId: 'j1' }];
      const jobs = [{ id: 'j1', name: 'Dashboard1' }];
      vi.mocked(storage.getDataSource).mockResolvedValue(source as any);
      vi.mocked(storage.getDependenciesBySource).mockResolvedValue(deps as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);

      const req = { params: { sourceId: 's1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/impact-analysis/source/:sourceId'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        source,
        totalAffected: 1,
      }));
    });

    it('returns 404 for missing source', async () => {
      vi.mocked(storage.getDataSource).mockResolvedValue(undefined);

      const req = { params: { sourceId: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/impact-analysis/source/:sourceId'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('GET /api/impact-analysis/dashboard/:jobId', () => {
    it('returns 404 for missing dashboard', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue(undefined);

      const req = { params: { jobId: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/impact-analysis/dashboard/:jobId'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    // ── Sprint #15: cover the happy path (lines 375-394 — Promise.all + relatedJobIds set construction)
    it('returns dashboard impact with related dashboards via shared sources', async () => {
      const job = { id: 'j1', name: 'MyDash' };
      const deps = [{ id: 'd1', jobId: 'j1', dataSourceId: 's1' }];
      const allDeps = [
        { id: 'd1', jobId: 'j1', dataSourceId: 's1' },
        { id: 'd2', jobId: 'j2', dataSourceId: 's1' },  // shares s1 → related
        { id: 'd3', jobId: 'j3', dataSourceId: 's9' },  // unrelated
      ];
      const sources = [{ id: 's1', name: 'DB1' }, { id: 's9', name: 'DB9' }];
      const jobs = [{ id: 'j1', name: 'MyDash' }, { id: 'j2', name: 'OtherDash' }];
      vi.mocked(storage.getConversionJob).mockResolvedValue(job as any);
      vi.mocked(storage.getDependenciesByJob).mockResolvedValue(deps as any);
      vi.mocked(storage.getDataSources).mockResolvedValue(sources as any);
      vi.mocked(storage.getDependencies).mockResolvedValue(allDeps as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);

      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/impact-analysis/dashboard/:jobId'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        dashboard: job,
        dataSources: [sources[0]],
        relatedDashboards: [jobs[1]],
        totalRelated: 1,
      }));
    });
  });

  // ── Sprint #15: cover GET /api/qlik-apps/:connectionId, GET /api/powerbi-workspaces/:connectionId,
  //              GET /api/deployments/job/:jobId, POST /api/deployments
  describe('GET /api/qlik-apps/:connectionId', () => {
    it('returns qlik apps for the connection', async () => {
      const apps = [{ id: 'a1', name: 'App1' }];
      vi.mocked(storage.getQlikApps).mockResolvedValue(apps as any);

      const req = { params: { connectionId: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/qlik-apps/:connectionId'](req, res);
      expect(storage.getQlikApps).toHaveBeenCalledWith('c1');
      expect(res.json).toHaveBeenCalledWith(apps);
    });
  });

  describe('GET /api/powerbi-workspaces/:connectionId', () => {
    it('returns powerbi workspaces for the connection', async () => {
      const workspaces = [{ id: 'w1', name: 'WS1' }];
      vi.mocked(storage.getPowerbiWorkspaces).mockResolvedValue(workspaces as any);

      const req = { params: { connectionId: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/powerbi-workspaces/:connectionId'](req, res);
      expect(storage.getPowerbiWorkspaces).toHaveBeenCalledWith('c1');
      expect(res.json).toHaveBeenCalledWith(workspaces);
    });
  });

  describe('GET /api/deployments/job/:jobId', () => {
    it('returns deployments for a job', async () => {
      const deployments = [{ id: 'd1', jobId: 'j1' }];
      vi.mocked(storage.getDeploymentsByJob).mockResolvedValue(deployments as any);

      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/deployments/job/:jobId'](req, res);
      expect(storage.getDeploymentsByJob).toHaveBeenCalledWith('j1');
      expect(res.json).toHaveBeenCalledWith(deployments);
    });
  });

  describe('POST /api/deployments', () => {
    it('creates a deployment with 201', async () => {
      const dep = { id: 'd1', jobId: 'j1', environment: 'production' };
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        approvalState: 'approved',
        department: null,
        dataClass: null,
      } as any);
      vi.mocked(storage.createDeployment).mockResolvedValue(dep as any);

      const req = { body: { jobId: 'j1', environment: 'production' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/deployments'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(dep);
    });
  });

  // ── Sprint #15: cover POST /api/integrations/:id/test (Qlik branch + PowerBI branch + missing creds + 404)
  describe('POST /api/integrations/:id/test', () => {
    let originalFetch: typeof globalThis.fetch;
    beforeEach(() => {
      originalFetch = globalThis.fetch;
    });
    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    it('returns 404 for missing integration', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations/:id/test'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('tests qlik_cloud connection successfully', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue({
        id: 'c1', type: 'qlik_cloud',
        qlikTenantUrl: 'https://qlik.example.com',
        qlikApiKey: 'key',
      } as any);
      vi.mocked(storage.updateIntegrationConnection).mockResolvedValue({} as any);
      globalThis.fetch = vi.fn().mockResolvedValue({ ok: true } as any) as any;

      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations/:id/test'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it('reports qlik error when API returns non-2xx', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue({
        id: 'c1', type: 'qlik_cloud',
        qlikTenantUrl: 'https://qlik.example.com',
        qlikApiKey: 'key',
      } as any);
      vi.mocked(storage.updateIntegrationConnection).mockResolvedValue({} as any);
      globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 401 } as any) as any;

      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations/:id/test'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        error: expect.stringContaining('401'),
      }));
    });

    it('throws missing-credentials error for qlik with empty creds', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue({
        id: 'c1', type: 'qlik_cloud', qlikTenantUrl: null, qlikApiKey: null,
      } as any);
      vi.mocked(storage.updateIntegrationConnection).mockResolvedValue({} as any);

      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations/:id/test'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        error: expect.stringContaining('Missing Qlik credentials'),
      }));
    });

    it('tests power_bi connection successfully', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue({
        id: 'c2', type: 'power_bi',
        powerbiTenantId: 't', powerbiClientId: 'ci', powerbiClientSecret: 's',
      } as any);
      vi.mocked(storage.updateIntegrationConnection).mockResolvedValue({} as any);
      globalThis.fetch = vi.fn().mockResolvedValue({ ok: true } as any) as any;

      const req = { params: { id: 'c2' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations/:id/test'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it('reports power_bi error with description from response body', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue({
        id: 'c2', type: 'power_bi',
        powerbiTenantId: 't', powerbiClientId: 'ci', powerbiClientSecret: 's',
      } as any);
      vi.mocked(storage.updateIntegrationConnection).mockResolvedValue({} as any);
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        json: () => Promise.resolve({ error_description: 'invalid_client_secret' }),
      } as any) as any;

      const req = { params: { id: 'c2' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations/:id/test'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        error: 'invalid_client_secret',
      }));
    });

    it('catches fetch network errors and reports them', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue({
        id: 'c1', type: 'qlik_cloud',
        qlikTenantUrl: 'https://qlik.example.com', qlikApiKey: 'key',
      } as any);
      vi.mocked(storage.updateIntegrationConnection).mockResolvedValue({} as any);
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) as any;

      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations/:id/test'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        success: false,
        error: 'ECONNREFUSED',
      }));
    });
  });

  // ── Sprint #15: cover POST /api/integrations/:id/sync (qlik branch + powerbi branch + 404)
  describe('POST /api/integrations/:id/sync', () => {
    let originalFetch: typeof globalThis.fetch;
    beforeEach(() => {
      originalFetch = globalThis.fetch;
    });
    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    it('returns 404 for missing integration', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations/:id/sync'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('syncs qlik apps and returns count', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue({
        id: 'c1', type: 'qlik_cloud',
        qlikTenantUrl: 'https://qlik.example.com', qlikApiKey: 'key',
      } as any);
      vi.mocked(storage.deleteQlikAppsByConnection).mockResolvedValue();
      vi.mocked(storage.createQlikApp).mockResolvedValue({} as any);
      vi.mocked(storage.updateIntegrationConnection).mockResolvedValue({} as any);
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          data: [
            { id: 'app-1', name: 'App One', owner: { name: 'alice' }, lastReloadTime: '2024-01-01T00:00:00Z' },
            { id: 'app-2' },  // exercises null/Untitled fallbacks
          ],
        }),
      } as any) as any;

      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations/:id/sync'](req, res);
      expect(storage.deleteQlikAppsByConnection).toHaveBeenCalledWith('c1');
      expect(storage.createQlikApp).toHaveBeenCalledTimes(2);
      expect(res.json).toHaveBeenCalledWith({ success: true, count: 2 });
    });

    it('returns count: 0 when qlik fetch fails (caught & logged)', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue({
        id: 'c1', type: 'qlik_cloud',
        qlikTenantUrl: 'https://qlik.example.com', qlikApiKey: 'key',
      } as any);
      vi.mocked(storage.deleteQlikAppsByConnection).mockResolvedValue();
      vi.mocked(storage.updateIntegrationConnection).mockResolvedValue({} as any);
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('boom')) as any;

      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations/:id/sync'](req, res);
      expect(res.json).toHaveBeenCalledWith({ success: true, count: 0 });
    });

    it('syncs powerbi workspaces via OAuth + groups API', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue({
        id: 'c2', type: 'power_bi',
        powerbiTenantId: 't', powerbiClientId: 'ci', powerbiClientSecret: 's',
      } as any);
      vi.mocked(storage.deletePowerbiWorkspacesByConnection).mockResolvedValue();
      vi.mocked(storage.createPowerbiWorkspace).mockResolvedValue({} as any);
      vi.mocked(storage.updateIntegrationConnection).mockResolvedValue({} as any);
      const fetchMock = vi.fn()
        // 1st call: token endpoint
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ access_token: 'tok' }) } as any)
        // 2nd call: workspaces endpoint
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve({
            value: [
              { id: 'ws1', name: 'WS One', type: 'Workspace', isReadOnly: false, isOnDedicatedCapacity: true },
              { id: 'ws2', name: 'WS Two' },
            ],
          }),
        } as any);
      globalThis.fetch = fetchMock as any;

      const req = { params: { id: 'c2' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations/:id/sync'](req, res);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(storage.createPowerbiWorkspace).toHaveBeenCalledTimes(2);
      expect(res.json).toHaveBeenCalledWith({ success: true, count: 2 });
    });

    it('returns count: 0 when powerbi token fetch returns non-ok', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue({
        id: 'c2', type: 'power_bi',
        powerbiTenantId: 't', powerbiClientId: 'ci', powerbiClientSecret: 's',
      } as any);
      vi.mocked(storage.deletePowerbiWorkspacesByConnection).mockResolvedValue();
      vi.mocked(storage.updateIntegrationConnection).mockResolvedValue({} as any);
      // Token call returns ok:false → never reaches workspaces fetch
      globalThis.fetch = vi.fn().mockResolvedValueOnce({ ok: false, status: 401 } as any) as any;

      const req = { params: { id: 'c2' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations/:id/sync'](req, res);
      expect(res.json).toHaveBeenCalledWith({ success: true, count: 0 });
    });

    it('catches errors thrown by powerbi sync', async () => {
      vi.mocked(storage.getIntegrationConnection).mockResolvedValue({
        id: 'c2', type: 'power_bi',
        powerbiTenantId: 't', powerbiClientId: 'ci', powerbiClientSecret: 's',
      } as any);
      vi.mocked(storage.deletePowerbiWorkspacesByConnection).mockResolvedValue();
      vi.mocked(storage.updateIntegrationConnection).mockResolvedValue({} as any);
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('network down')) as any;

      const req = { params: { id: 'c2' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/integrations/:id/sync'](req, res);
      expect(res.json).toHaveBeenCalledWith({ success: true, count: 0 });
    });
  });
});
