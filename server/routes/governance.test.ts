import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

vi.mock('../storage', () => ({
  storage: {
    getMigrationMetrics: vi.fn(),
    getLatestMigrationMetrics: vi.fn(),
    calculateMigrationMetrics: vi.fn(),
    getRoiTracking: vi.fn(),
    getRoiSummary: vi.fn(),
    getRoiTrackingByJob: vi.fn(),
    createRoiTracking: vi.fn(),
    updateRoiTracking: vi.fn(),
    deleteRoiTracking: vi.fn(),
    getAdoptionAnalytics: vi.fn(),
    getAdoptionSummary: vi.fn(),
    getAdoptionAnalyticsByJob: vi.fn(),
    createAdoptionAnalytics: vi.fn(),
    updateAdoptionAnalytics: vi.fn(),
    deleteAdoptionAnalytics: vi.fn(),
    getComplianceCertifications: vi.fn(),
    getComplianceCertification: vi.fn(),
    createComplianceCertification: vi.fn(),
    updateComplianceCertification: vi.fn(),
    deleteComplianceCertification: vi.fn(),
    getRiskScores: vi.fn(),
    getRiskScoreByJob: vi.fn(),
    calculateRiskScore: vi.fn(),
    createRiskScore: vi.fn(),
    deleteRiskScore: vi.fn(),
    getCommunications: vi.fn(),
    getCommunication: vi.fn(),
    createCommunication: vi.fn(),
    updateCommunication: vi.fn(),
    deleteCommunication: vi.fn(),
    getChecklistItems: vi.fn(),
    createChecklistItem: vi.fn(),
    updateChecklistItem: vi.fn(),
    deleteChecklistItem: vi.fn(),
    getTrainingSchedules: vi.fn(),
    getTrainingSchedule: vi.fn(),
    createTrainingSchedule: vi.fn(),
    updateTrainingSchedule: vi.fn(),
    deleteTrainingSchedule: vi.fn(),
    getConversionJobs: vi.fn(),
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

// Task #291/#550 treatment — every governance.ts mutation rides the ATOMIC
// audited helper (mutation + audit row in one transaction). The executing
// mock runs the mutation callback against the mocked storage so route-shape
// tests still see results without hitting the real SHA-256 chain / DB;
// dedicated RBAC + audit coverage lives in governanceRbac.test.ts.
const auditMocks = vi.hoisted(() => ({ entries: [] as any[] }));
vi.mock('./governanceAudit', () => ({
  auditedGovernanceMutation: vi.fn(async (_req: any, mutate: any, entry: any) => {
    const { storage } = await import('../storage');
    const result = await mutate(storage);
    const e = entry(result); // exercise the builder exactly like the real helper
    if (e) auditMocks.entries.push(e);
    return result;
  }),
}));

import { storage } from '../storage';
import { registerGovernanceRoutes } from './governance';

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
  registerGovernanceRoutes(app);
  return routes;
}

describe('Governance Routes', () => {
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    auditMocks.entries.length = 0;
    handlers = extractHandlers();
  });

  describe('GET /api/migration-metrics', () => {
    it('returns migration metrics', async () => {
      const metrics = [{ id: 'm1' }];
      vi.mocked(storage.getMigrationMetrics).mockResolvedValue(metrics as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/migration-metrics'](req, res);
      expect(res.json).toHaveBeenCalledWith(metrics);
    });
  });

  describe('GET /api/migration-metrics/latest', () => {
    it('returns latest metrics', async () => {
      const metrics = { id: 'm1' };
      vi.mocked(storage.getLatestMigrationMetrics).mockResolvedValue(metrics as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/migration-metrics/latest'](req, res);
      expect(res.json).toHaveBeenCalledWith(metrics);
    });

    it('returns empty object when no metrics', async () => {
      vi.mocked(storage.getLatestMigrationMetrics).mockResolvedValue(undefined);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/migration-metrics/latest'](req, res);
      expect(res.json).toHaveBeenCalledWith({});
    });
  });

  describe('POST /api/migration-metrics/calculate', () => {
    it('calculates migration metrics', async () => {
      const metrics = { id: 'm1' };
      vi.mocked(storage.calculateMigrationMetrics).mockResolvedValue(metrics as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['POST /api/migration-metrics/calculate'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('GET /api/roi-tracking', () => {
    it('returns ROI tracking data', async () => {
      const data = [{ id: 'r1' }];
      vi.mocked(storage.getRoiTracking).mockResolvedValue(data as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/roi-tracking'](req, res);
      expect(res.json).toHaveBeenCalledWith(data);
    });
  });

  describe('GET /api/roi-tracking/summary', () => {
    it('returns ROI summary', async () => {
      const summary = { totalHoursSaved: 100 };
      vi.mocked(storage.getRoiSummary).mockResolvedValue(summary as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/roi-tracking/summary'](req, res);
      expect(res.json).toHaveBeenCalledWith(summary);
    });
  });

  describe('PATCH /api/roi-tracking/:id', () => {
    it('updates ROI tracking', async () => {
      const data = { id: 'r1' };
      vi.mocked(storage.updateRoiTracking).mockResolvedValue(data as any);

      const req = { params: { id: 'r1' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/roi-tracking/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(data);
    });

    it('returns 404 for missing tracking', async () => {
      vi.mocked(storage.updateRoiTracking).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/roi-tracking/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('GET /api/adoption-analytics', () => {
    it('returns adoption analytics', async () => {
      const data = [{ id: 'a1' }];
      vi.mocked(storage.getAdoptionAnalytics).mockResolvedValue(data as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/adoption-analytics'](req, res);
      expect(res.json).toHaveBeenCalledWith(data);
    });
  });

  describe('PATCH /api/adoption-analytics/:id', () => {
    it('returns 404 for missing analytics', async () => {
      vi.mocked(storage.updateAdoptionAnalytics).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/adoption-analytics/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('GET /api/compliance-certifications', () => {
    it('returns compliance certifications', async () => {
      const certs = [{ id: 'c1' }];
      vi.mocked(storage.getComplianceCertifications).mockResolvedValue(certs as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/compliance-certifications'](req, res);
      expect(res.json).toHaveBeenCalledWith(certs);
    });
  });

  describe('GET /api/compliance-certifications/:id', () => {
    it('returns 404 for missing certification', async () => {
      vi.mocked(storage.getComplianceCertification).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/compliance-certifications/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('PATCH /api/compliance-certifications/:id', () => {
    it('returns 404 for missing certification', async () => {
      vi.mocked(storage.updateComplianceCertification).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/compliance-certifications/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('GET /api/risk-scores', () => {
    it('returns risk scores', async () => {
      const scores = [{ id: 'rs1' }];
      vi.mocked(storage.getRiskScores).mockResolvedValue(scores as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/risk-scores'](req, res);
      expect(res.json).toHaveBeenCalledWith(scores);
    });
  });

  describe('POST /api/risk-scores/calculate-all', () => {
    it('calculates risk scores for all jobs', async () => {
      const jobs = [{ id: 'j1' }, { id: 'j2' }];
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);
      vi.mocked(storage.calculateRiskScore).mockResolvedValue({ id: 'rs1' } as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['POST /api/risk-scores/calculate-all'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ calculated: 2 }));
    });
  });

  describe('GET /api/communications', () => {
    it('returns communications', async () => {
      const comms = [{ id: 'c1' }];
      vi.mocked(storage.getCommunications).mockResolvedValue(comms as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/communications'](req, res);
      expect(res.json).toHaveBeenCalledWith(comms);
    });
  });

  describe('GET /api/communications/:id', () => {
    it('returns 404 for missing communication', async () => {
      vi.mocked(storage.getCommunication).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/communications/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('PATCH /api/communications/:id', () => {
    it('returns 404 for missing communication', async () => {
      vi.mocked(storage.updateCommunication).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/communications/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('GET /api/checklist-items', () => {
    it('returns checklist items with filters', async () => {
      const items = [{ id: 'ci1' }];
      vi.mocked(storage.getChecklistItems).mockResolvedValue(items as any);

      const req = { query: { communicationId: 'c1', phaseId: 'p1', department: 'IT' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/checklist-items'](req, res);
      expect(storage.getChecklistItems).toHaveBeenCalledWith('c1', 'p1', 'IT');
      expect(res.json).toHaveBeenCalledWith(items);
    });
  });

  describe('PATCH /api/checklist-items/:id', () => {
    it('returns 404 for missing checklist item', async () => {
      vi.mocked(storage.updateChecklistItem).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/checklist-items/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('GET /api/training-schedules', () => {
    it('returns training schedules', async () => {
      const schedules = [{ id: 'ts1' }];
      vi.mocked(storage.getTrainingSchedules).mockResolvedValue(schedules as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/training-schedules'](req, res);
      expect(res.json).toHaveBeenCalledWith(schedules);
    });
  });

  describe('GET /api/training-schedules/:id', () => {
    it('returns 404 for missing schedule', async () => {
      vi.mocked(storage.getTrainingSchedule).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/training-schedules/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('PATCH /api/training-schedules/:id', () => {
    it('returns 404 for missing schedule', async () => {
      vi.mocked(storage.updateTrainingSchedule).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/training-schedules/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  // ── Sprint #15 turn 6: cover all remaining write/CRUD endpoints + happy paths
  describe('ROI tracking write paths', () => {
    it('GET /api/roi-tracking/job/:jobId', async () => {
      vi.mocked(storage.getRoiTrackingByJob).mockResolvedValue([{ id: 'r1' }] as any);
      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/roi-tracking/job/:jobId'](req, res);
      expect(storage.getRoiTrackingByJob).toHaveBeenCalledWith('j1');
    });

    it('POST /api/roi-tracking', async () => {
      vi.mocked(storage.createRoiTracking).mockResolvedValue({ id: 'r1' } as any);
      const req = { body: { jobId: 'j1', hoursSaved: 4 } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/roi-tracking'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('PATCH /api/roi-tracking/:id (happy path)', async () => {
      vi.mocked(storage.updateRoiTracking).mockResolvedValue({ id: 'r1', notes: 'updated' } as any);
      const req = { params: { id: 'r1' }, body: { notes: 'updated' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/roi-tracking/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith({ id: 'r1', notes: 'updated' });
    });

    it('DELETE /api/roi-tracking/:id', async () => {
      vi.mocked(storage.deleteRoiTracking).mockResolvedValue(true);
      const req = { params: { id: 'r1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/roi-tracking/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('Adoption analytics write paths', () => {
    it('GET /api/adoption-analytics/summary', async () => {
      vi.mocked(storage.getAdoptionSummary).mockResolvedValue({ totalDashboards: 10 } as any);
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/adoption-analytics/summary'](req, res);
      expect(res.json).toHaveBeenCalledWith({ totalDashboards: 10 });
    });

    it('GET /api/adoption-analytics/job/:jobId returns empty object when missing', async () => {
      vi.mocked(storage.getAdoptionAnalyticsByJob).mockResolvedValue(undefined);
      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/adoption-analytics/job/:jobId'](req, res);
      expect(res.json).toHaveBeenCalledWith({});
    });

    it('POST /api/adoption-analytics', async () => {
      vi.mocked(storage.createAdoptionAnalytics).mockResolvedValue({ id: 'a1' } as any);
      const req = { body: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/adoption-analytics'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('PATCH /api/adoption-analytics/:id (happy)', async () => {
      vi.mocked(storage.updateAdoptionAnalytics).mockResolvedValue({ id: 'a1' } as any);
      const req = { params: { id: 'a1' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/adoption-analytics/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith({ id: 'a1' });
    });

    it('DELETE /api/adoption-analytics/:id', async () => {
      vi.mocked(storage.deleteAdoptionAnalytics).mockResolvedValue(true);
      const req = { params: { id: 'a1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/adoption-analytics/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('Compliance certifications write paths', () => {
    it('GET /api/compliance-certifications/:id (happy)', async () => {
      vi.mocked(storage.getComplianceCertification).mockResolvedValue({ id: 'c1' } as any);
      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/compliance-certifications/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith({ id: 'c1' });
    });

    it('POST /api/compliance-certifications', async () => {
      vi.mocked(storage.createComplianceCertification).mockResolvedValue({ id: 'c1' } as any);
      const req = { body: { name: 'HIPAA' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/compliance-certifications'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('PATCH /api/compliance-certifications/:id (happy)', async () => {
      vi.mocked(storage.updateComplianceCertification).mockResolvedValue({ id: 'c1' } as any);
      const req = { params: { id: 'c1' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/compliance-certifications/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith({ id: 'c1' });
    });

    it('DELETE /api/compliance-certifications/:id', async () => {
      vi.mocked(storage.deleteComplianceCertification).mockResolvedValue(true);
      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/compliance-certifications/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('Risk scores write paths', () => {
    it('GET /api/risk-scores/job/:jobId returns empty object when missing', async () => {
      vi.mocked(storage.getRiskScoreByJob).mockResolvedValue(undefined);
      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/risk-scores/job/:jobId'](req, res);
      expect(res.json).toHaveBeenCalledWith({});
    });

    it('POST /api/risk-scores/calculate-all swallows per-job errors and continues', async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([{ id: 'j1' }, { id: 'j2' }, { id: 'j3' }] as any);
      vi.mocked(storage.calculateRiskScore)
        .mockResolvedValueOnce({ id: 'rs1' } as any)
        .mockRejectedValueOnce(new Error('boom'))
        .mockResolvedValueOnce({ id: 'rs3' } as any);
      const req = {} as Request;
      const res = createMockRes();
      await handlers['POST /api/risk-scores/calculate-all'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.calculated).toBe(2); // j2 threw, others survived
    });

    it('POST /api/risk-scores/calculate/:jobId', async () => {
      vi.mocked(storage.calculateRiskScore).mockResolvedValue({ id: 'rs1' } as any);
      const req = { params: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/risk-scores/calculate/:jobId'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('POST /api/risk-scores', async () => {
      vi.mocked(storage.createRiskScore).mockResolvedValue({ id: 'rs1' } as any);
      const req = { body: { jobId: 'j1', score: 50 } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/risk-scores'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('DELETE /api/risk-scores/:id', async () => {
      vi.mocked(storage.deleteRiskScore).mockResolvedValue(true);
      const req = { params: { id: 'rs1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/risk-scores/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('Communications write paths', () => {
    it('GET /api/communications/:id (happy)', async () => {
      vi.mocked(storage.getCommunication).mockResolvedValue({ id: 'cm1' } as any);
      const req = { params: { id: 'cm1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/communications/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith({ id: 'cm1' });
    });

    it('POST /api/communications', async () => {
      vi.mocked(storage.createCommunication).mockResolvedValue({ id: 'cm1' } as any);
      const req = { body: { subject: 'kickoff' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/communications'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('PATCH /api/communications/:id (happy)', async () => {
      vi.mocked(storage.updateCommunication).mockResolvedValue({ id: 'cm1' } as any);
      const req = { params: { id: 'cm1' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/communications/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith({ id: 'cm1' });
    });

    it('DELETE /api/communications/:id', async () => {
      vi.mocked(storage.deleteCommunication).mockResolvedValue(true);
      const req = { params: { id: 'cm1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/communications/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('Checklist items write paths', () => {
    it('POST /api/checklist-items (boolean coercion + dueDate parsing)', async () => {
      vi.mocked(storage.createChecklistItem).mockResolvedValue({ id: 'ci1' } as any);
      const req = { body: { title: 't', isCompleted: true, dueDate: '2025-12-31' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/checklist-items'](req, res);
      expect(storage.createChecklistItem).toHaveBeenCalledWith(expect.objectContaining({
        isCompleted: 1, dueDate: expect.any(Date),
      }));
    });

    it('POST /api/checklist-items (no boolean / no due date passes through)', async () => {
      vi.mocked(storage.createChecklistItem).mockResolvedValue({ id: 'ci2' } as any);
      const req = { body: { title: 't' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/checklist-items'](req, res);
      expect(storage.createChecklistItem).toHaveBeenCalledWith(expect.objectContaining({
        isCompleted: undefined, dueDate: undefined,
      }));
    });

    it('PATCH /api/checklist-items/:id (happy with isCompleted=false coerces to 0)', async () => {
      vi.mocked(storage.updateChecklistItem).mockResolvedValue({ id: 'ci1' } as any);
      const req = { params: { id: 'ci1' }, body: { isCompleted: false } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/checklist-items/:id'](req, res);
      expect(storage.updateChecklistItem).toHaveBeenCalledWith('ci1', expect.objectContaining({
        isCompleted: 0,
      }));
    });

    it('DELETE /api/checklist-items/:id', async () => {
      vi.mocked(storage.deleteChecklistItem).mockResolvedValue(true);
      const req = { params: { id: 'ci1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/checklist-items/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('Training schedules write paths', () => {
    it('GET /api/training-schedules/:id (happy)', async () => {
      vi.mocked(storage.getTrainingSchedule).mockResolvedValue({ id: 'ts1' } as any);
      const req = { params: { id: 'ts1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/training-schedules/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith({ id: 'ts1' });
    });

    it('POST /api/training-schedules with scheduledAt parsing', async () => {
      vi.mocked(storage.createTrainingSchedule).mockResolvedValue({ id: 'ts1' } as any);
      const req = { body: { topic: 'Onboarding', scheduledAt: '2025-12-31' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/training-schedules'](req, res);
      expect(storage.createTrainingSchedule).toHaveBeenCalledWith(expect.objectContaining({
        scheduledAt: expect.any(Date),
      }));
    });

    it('PATCH /api/training-schedules/:id (happy with scheduledAt parsing)', async () => {
      vi.mocked(storage.updateTrainingSchedule).mockResolvedValue({ id: 'ts1' } as any);
      const req = { params: { id: 'ts1' }, body: { scheduledAt: '2026-01-15' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/training-schedules/:id'](req, res);
      expect(storage.updateTrainingSchedule).toHaveBeenCalledWith('ts1', expect.objectContaining({
        scheduledAt: expect.any(Date),
      }));
    });

    it('DELETE /api/training-schedules/:id', async () => {
      vi.mocked(storage.deleteTrainingSchedule).mockResolvedValue(true);
      const req = { params: { id: 'ts1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/training-schedules/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  // Review fix (Task #550): a DELETE whose storage call matched no row must
  // answer 404 and mint NO governance_record_deleted audit row — the
  // entryBuilder returns null for a no-op, keeping the chain honest.
  describe('delete no-op honesty (missing id → 404, no audit row)', () => {
    const cases: Array<[string, string]> = [
      ['DELETE /api/roi-tracking/:id', 'deleteRoiTracking'],
      ['DELETE /api/adoption-analytics/:id', 'deleteAdoptionAnalytics'],
      ['DELETE /api/compliance-certifications/:id', 'deleteComplianceCertification'],
      ['DELETE /api/risk-scores/:id', 'deleteRiskScore'],
      ['DELETE /api/communications/:id', 'deleteCommunication'],
      ['DELETE /api/checklist-items/:id', 'deleteChecklistItem'],
      ['DELETE /api/training-schedules/:id', 'deleteTrainingSchedule'],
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
