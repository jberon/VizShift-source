import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

vi.mock('../storage', () => ({
  storage: {
    getDashboardStats: vi.fn(),
    getConversionJobs: vi.fn(),
    getDataSources: vi.fn(),
    getNotificationPreferences: vi.fn(),
    upsertNotificationPreferences: vi.fn(),
    getScheduledConversions: vi.fn(),
    createScheduledConversion: vi.fn(),
    deleteScheduledConversion: vi.fn(),
    getExportHistory: vi.fn(),
    getExportHistoryById: vi.fn(),
    createExportHistory: vi.fn(),
    incrementExportDownloadCount: vi.fn(),
    getUserPreferences: vi.fn(),
    upsertUserPreferences: vi.fn(),
    updateCustomTerminology: vi.fn(),
    addRecentPage: vi.fn(),
    getAuditLogs: vi.fn(),
    getDeployments: vi.fn(),
    getExpressions: vi.fn(),
    getConversionJob: vi.fn(),
    getDataMappings: vi.fn(),
    getExpressionsByJob: vi.fn(),
    getModelAnalysis: vi.fn(),
    regenerateAutoValidationRules: vi.fn(),
    getValidationSuiteSummary: vi.fn(),
    getValidationSuiteAggregate: vi.fn(),
    createAuditLog: vi.fn(),
  },
}));

vi.mock('./clientInfo', () => ({
  getClientInfo: vi.fn(() => ({ ipAddress: '127.0.0.1', userAgent: 'test', userId: 'u1', username: 'alice' })),
}));

vi.mock('../middleware/auth', () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) => next(),
  requireRole: () => (req: Request, res: Response, next: NextFunction) => next(),
  requireMinRole: () => (req: Request, res: Response, next: NextFunction) => next(),
  requireSelfOrAdmin: () => (req: Request, res: Response, next: NextFunction) => next(),
  getEffectiveUser: vi.fn(() => ({ id: 'admin', role: 'admin' })),
}));

vi.mock('../middleware/errorHandler', () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock('../middleware/validate', () => ({
  validate: () => (req: Request, res: Response, next: NextFunction) => next(),
}));

vi.mock('../demo/demoData', () => ({
  seedDemoData: vi.fn(() => Promise.resolve({ alreadySeeded: false, seeded: true, jobs: [] })),
  removeDemoData: vi.fn(() => Promise.resolve({ removed: 0, names: [] })),
  getDemoDataStatus: vi.fn(() => Promise.resolve({ present: false, jobCount: 0, jobs: [] })),
}));

vi.mock('../services/reportGuidanceBackfill', () => ({
  runReportGuidanceBackfill: vi.fn(() =>
    Promise.resolve({
      dryRun: false,
      scanned: 4,
      updated: 2,
      guidanceEnriched: 1,
      skippedActive: 1,
      skippedUpToDate: 1,
      skippedIneligible: 0,
      failed: 0,
      limitReached: false,
    }),
  ),
}));

import { storage } from '../storage';
import { registerAdminRoutes } from './admin';
import { seedDemoData, removeDemoData, getDemoDataStatus } from '../demo/demoData';
import { runReportGuidanceBackfill } from '../services/reportGuidanceBackfill';
import { getEffectiveUser } from '../middleware/auth';

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  res.redirect = vi.fn().mockReturnValue(res);
  return res as Response;
}

function extractHandlers() {
  const routes: Record<string, Function> = {};
  const app: any = {};
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    app[method] = vi.fn((...args: any[]) => {
      const key = `${method.toUpperCase()} ${args[0]}`;
      routes[key] = args[args.length - 1];
    });
  }
  registerAdminRoutes(app);
  return routes;
}

describe('Admin Routes', () => {
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    handlers = extractHandlers();
  });

  describe('sample-data endpoints', () => {
    const makeReq = () =>
      ({
        headers: {},
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        get: () => undefined,
      }) as unknown as Request;

    it('POST /api/seed loads the demo data and returns 201', async () => {
      const res = createMockRes();
      await handlers['POST /api/seed'](makeReq(), res);
      expect(seedDemoData).toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ alreadySeeded: false, seeded: true }),
      );
    });

    it('POST /api/seed returns 200 when already seeded', async () => {
      vi.mocked(seedDemoData).mockResolvedValueOnce({
        alreadySeeded: true,
        jobs: [{ id: 'j1', name: 'Cardiology KPI Dashboard', status: 'completed', progress: 100 }],
      });
      const res = createMockRes();
      await handlers['POST /api/seed'](makeReq(), res);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ alreadySeeded: true }),
      );
    });

    it('DELETE /api/seed removes the demo data', async () => {
      vi.mocked(removeDemoData).mockResolvedValueOnce({ removed: 3, names: ['a', 'b', 'c'] });
      const res = createMockRes();
      await handlers['DELETE /api/seed'](makeReq(), res);
      expect(removeDemoData).toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({ removed: 3, names: ['a', 'b', 'c'] });
    });

    it('GET /api/seed/status reports presence', async () => {
      vi.mocked(getDemoDataStatus).mockResolvedValueOnce({
        present: true,
        jobCount: 3,
        jobs: [],
      });
      const res = createMockRes();
      await handlers['GET /api/seed/status'](makeReq(), res);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ present: true, jobCount: 3 }),
      );
    });
  });

  describe('POST /api/admin/report-guidance-backfill', () => {
    const makeReq = (body?: unknown) =>
      ({
        headers: {},
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        get: () => undefined,
        body,
      }) as unknown as Request;

    it('runs the backfill with the requested limit/dryRun and returns its counts', async () => {
      const res = createMockRes();
      await handlers['POST /api/admin/report-guidance-backfill'](makeReq({ limit: 25, dryRun: true }), res);
      expect(runReportGuidanceBackfill).toHaveBeenCalledWith(
        expect.objectContaining({
          storage,
          limit: 25,
          dryRun: true,
          triggeredBy: 'admin',
          ipAddress: '127.0.0.1',
        }),
      );
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ scanned: 4, updated: 2, guidanceEnriched: 1 }),
      );
    });

    it('defaults to limit=1000 and a real (non-dry) run when the body is empty', async () => {
      const res = createMockRes();
      await handlers['POST /api/admin/report-guidance-backfill'](makeReq(undefined), res);
      expect(runReportGuidanceBackfill).toHaveBeenCalledWith(
        expect.objectContaining({ limit: 1000, dryRun: false }),
      );
    });
  });

  describe('GET /api/stats', () => {
    it('returns dashboard stats', async () => {
      const stats = { totalJobs: 10, completedJobs: 5, failedJobs: 1, pendingJobs: 4, successRate: 83.3 };
      vi.mocked(storage.getDashboardStats).mockResolvedValue(stats as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/stats'](req, res);
      expect(res.json).toHaveBeenCalledWith(stats);
    });
  });

  describe('GET /api/predictive-insights', () => {
    it('returns predictive insights', async () => {
      const stats = { totalJobs: 10, completedJobs: 5, failedJobs: 1, pendingJobs: 4, successRate: 83.3 };
      const jobs = [
        { id: '1', status: 'completed', completedAt: new Date().toISOString() },
        { id: '2', status: 'pending' },
      ];
      vi.mocked(storage.getDashboardStats).mockResolvedValue(stats as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/predictive-insights'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        dailyVelocity: expect.any(Number),
        paceStatus: expect.any(String),
      }));
    });
  });

  describe('GET /api/risk-detection', () => {
    it('returns risk detection results', async () => {
      const jobs = [{ id: '1', status: 'completed' }];
      const dataSources = [{ id: 's1', credentialStatus: 'configured' }];
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);
      vi.mocked(storage.getDataSources).mockResolvedValue(dataSources as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/risk-detection'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        overallRiskScore: expect.any(Number),
        riskLevel: expect.any(String),
        risks: expect.any(Array),
      }));
    });
  });

  describe('GET /api/notification-preferences', () => {
    it('returns preferences for user', async () => {
      const prefs = { userId: 'user1', emailEnabled: 'true' };
      vi.mocked(storage.getNotificationPreferences).mockResolvedValue(prefs as any);

      const req = { query: { userId: 'user1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/notification-preferences'](req, res);
      expect(res.json).toHaveBeenCalledWith(prefs);
    });

    it('returns default preferences when none exist', async () => {
      vi.mocked(storage.getNotificationPreferences).mockResolvedValue(undefined);

      const req = { query: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/notification-preferences'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ userId: 'default' }));
    });
  });

  describe('scheduled-conversions surface (REMOVED — Task #550)', () => {
    it('no scheduled-conversions route is registered anymore', () => {
      // The surface was removed outright (dead feature; its client-supplied
      // source_file_path was poisoned evidence for object entitlement).
      expect(handlers['GET /api/scheduled-conversions']).toBeUndefined();
      expect(handlers['POST /api/scheduled-conversions']).toBeUndefined();
      expect(handlers['DELETE /api/scheduled-conversions/:id']).toBeUndefined();
    });
  });

  describe('GET /api/export-history', () => {
    it('returns export history', async () => {
      const history = [{ id: 'eh1' }];
      vi.mocked(storage.getExportHistory).mockResolvedValue(history as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/export-history'](req, res);
      expect(res.json).toHaveBeenCalledWith(history);
    });

    it('queries only owner-and-scope-visible rows for a non-admin', async () => {
      vi.mocked(getEffectiveUser).mockReturnValueOnce({
        id: 'u1',
        username: 'alice',
        role: 'viewer',
      } as any);
      vi.mocked(storage.getExportHistory).mockResolvedValue([]);
      const req = {
        user: {
          role: 'viewer',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['limited_dataset'],
        },
      } as unknown as Request;
      const res = createMockRes();

      await handlers['GET /api/export-history'](req, res);

      expect(storage.getExportHistory).toHaveBeenCalledWith({
        submittedBy: 'alice',
        scope: {
          role: 'viewer',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['limited_dataset'],
        },
      });
    });
  });

  describe('export-history mutation and download routes (removed)', () => {
    it('does not expose browser writes or re-downloads for untrusted file paths', () => {
      expect(handlers['POST /api/export-history']).toBeUndefined();
      expect(handlers['GET /api/exports/:id/download']).toBeUndefined();
    });
  });

  describe('GET /api/source-systems', () => {
    it('returns empty array', async () => {
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/source-systems'](req, res);
      expect(res.json).toHaveBeenCalledWith([]);
    });
  });

  describe('GET /api/source-systems/:id', () => {
    it('returns 404', async () => {
      const req = { params: { id: '1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/source-systems/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('GET /api/user-preferences/:userId', () => {
    it('returns preferences for user', async () => {
      const prefs = { userId: 'u1' };
      vi.mocked(storage.getUserPreferences).mockResolvedValue(prefs as any);

      const req = { params: { userId: 'u1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/user-preferences/:userId'](req, res);
      expect(res.json).toHaveBeenCalledWith(prefs);
    });

    it('returns defaults when no preferences', async () => {
      vi.mocked(storage.getUserPreferences).mockResolvedValue(undefined);

      const req = { params: { userId: 'u1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/user-preferences/:userId'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1' }));
    });
  });

  describe('PATCH /api/user-preferences/:userId/terminology', () => {
    it('updates custom terminology', async () => {
      const prefs = { userId: 'u1', customTerminology: { term1: 'value1' } };
      vi.mocked(storage.updateCustomTerminology).mockResolvedValue(prefs as any);

      const req = { params: { userId: 'u1' }, body: { term1: 'value1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/user-preferences/:userId/terminology'](req, res);
      expect(res.json).toHaveBeenCalledWith(prefs);
    });
  });

  describe('PATCH /api/user-preferences/:userId/recent-pages', () => {
    it('adds a recent page', async () => {
      const prefs = { userId: 'u1', recentPages: ['/dashboard'] };
      vi.mocked(storage.addRecentPage).mockResolvedValue(prefs as any);

      const req = { params: { userId: 'u1' }, body: { page: '/dashboard' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/user-preferences/:userId/recent-pages'](req, res);
      expect(storage.addRecentPage).toHaveBeenCalledWith('u1', '/dashboard');
      expect(res.json).toHaveBeenCalledWith(prefs);
    });
  });

  // ── Sprint #15 turn 6: predictive-insights branches
  // Helper: build a stats+jobs pair where stats counts mirror the jobs array (production-realistic).
  function buildStatsAndJobs(opts: {
    completed: { count: number; daysAgo: number };
    failed?: number;
    pending?: number;
    inProgress?: number;
  }) {
    const completedJobs = Array.from({ length: opts.completed.count }, (_, i) => ({
      id: 'c' + i,
      status: 'completed',
      completedAt: new Date(Date.now() - opts.completed.daysAgo * 86400000).toISOString(),
    }));
    const failedJobs = Array.from({ length: opts.failed ?? 0 }, (_, i) => ({
      id: 'f' + i, status: 'failed',
    }));
    const inProgressJobs = Array.from({ length: opts.inProgress ?? 0 }, (_, i) => ({
      id: 'p' + i, status: 'parsing',
    }));
    const allJobs = [...completedJobs, ...failedJobs, ...inProgressJobs];
    const totalDone = (opts.completed.count) + (opts.failed ?? 0);
    return {
      jobs: allJobs,
      stats: {
        totalJobs: allJobs.length + (opts.pending ?? 0),
        completedJobs: opts.completed.count,
        failedJobs: opts.failed ?? 0,
        pendingJobs: opts.pending ?? 0,
        successRate: totalDone > 0 ? Math.round((opts.completed.count / totalDone) * 100) : 0,
      },
    };
  }

  describe('GET /api/predictive-insights (branches)', () => {
    it('flags high failure rate when stats.failedJobs exceeds 10% of completed', async () => {
      // Realistic: 50 completed (recent) + 30 failed → failure rate ~37%, well above 10% threshold.
      const { jobs, stats } = buildStatsAndJobs({
        completed: { count: 50, daysAgo: 5 }, failed: 30, pending: 20,
      });
      vi.mocked(storage.getDashboardStats).mockResolvedValue(stats as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/predictive-insights'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.riskFactors.some((r: any) => r.type === 'high_failure_rate')).toBe(true);
    });

    it('flags low throughput when backlog>100 AND dailyVelocity<3', async () => {
      // 60 completions over 30 days → velocity = 2.0/day (below 3 threshold).
      // stats.pendingJobs = 150 → pendingAndInProgress > 100.
      const completedJobs = Array.from({ length: 60 }, (_, i) => ({
        id: 'c' + i, status: 'completed',
        completedAt: new Date(Date.now() - (i % 30) * 86400000).toISOString(),
      }));
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 210, completedJobs: 60, failedJobs: 0, pendingJobs: 150, successRate: 100,
      } as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue(completedJobs as any);
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/predictive-insights'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.dailyVelocity).toBeCloseTo(2, 1);
      expect(body.riskFactors.some((r: any) => r.type === 'low_throughput')).toBe(true);
    });

    it('reports paceStatus = ahead when dailyVelocity > expected * 1.2 (>6/day)', async () => {
      // 240 recent completions / 30 days = 8/day, > 6 threshold.
      const completedJobs = Array.from({ length: 240 }, (_, i) => ({
        id: 'c' + i, status: 'completed',
        completedAt: new Date(Date.now() - (i % 25) * 86400000).toISOString(),
      }));
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 290, completedJobs: 240, failedJobs: 0, pendingJobs: 50, successRate: 100,
      } as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue(completedJobs as any);
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/predictive-insights'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.dailyVelocity).toBe(8);
      expect(body.paceStatus).toBe('ahead');
    });

    it('command-center: stats endpoint aggregates from real schema (jobs + deployments + expressions)', async () => {
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 10, completedJobs: 4, failedJobs: 2, pendingJobs: 4, successRate: 67,
      } as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        { id: '1', status: 'completed', priority: 'normal' },
        { id: '2', status: 'completed', priority: 'high'   },
        { id: '3', status: 'completed', priority: 'normal' },
        { id: '4', status: 'completed', priority: 'low'    },
        { id: '5', status: 'failed',    priority: 'high'   },
        { id: '6', status: 'failed',    priority: 'normal' },
        { id: '7', status: 'pending',   priority: 'critical'},
        { id: '8', status: 'pending',   priority: 'normal' },
      ] as any);
      // deployments uses real deployment_status enum: only 'completed' counts.
      // Two completions for job '1' should still count once (distinct jobIds).
      vi.mocked(storage.getDeployments).mockResolvedValue([
        { id: 'd1', jobId: '1', status: 'completed' },
        { id: 'd2', jobId: '1', status: 'completed' },
        { id: 'd3', jobId: '2', status: 'pending' },
        { id: 'd4', jobId: '3', status: 'failed' },
      ] as any);
      // expressions uses real translation_status enum: 'translated' | 'needs_review' | 'manual_required' | 'not_translatable'.
      // Job '1' has 2 expressions, both translated → validated.
      // Job '2' has 1 translated + 1 needs_review → NOT validated.
      // Job '3' has 1 translated → validated.
      // Job '4' has no expressions → NOT validated.
      vi.mocked(storage.getExpressions).mockResolvedValue([
        { id: 'e1', jobId: '1', translationStatus: 'translated',     complexity: 'simple'   },
        { id: 'e2', jobId: '1', translationStatus: 'translated',     complexity: 'moderate' },
        { id: 'e3', jobId: '2', translationStatus: 'translated',     complexity: 'complex'  }, // translated but high-complex → not high-confidence
        { id: 'e4', jobId: '2', translationStatus: 'needs_review',   complexity: 'simple'   },
        { id: 'e5', jobId: '3', translationStatus: 'translated',     complexity: 'simple'   },
        { id: 'e6', jobId: '5', translationStatus: 'manual_required',complexity: 'complex'  },
      ] as any);

      // Task #14: stats endpoint now uses a single-query aggregate
      // (`getValidationSuiteAggregate`) instead of fanning out
      // `getValidationSuiteSummary` per completed job — fixes the N+1
      // architect flagged. Stub the aggregate result directly.
      vi.mocked(storage.getValidationSuiteAggregate).mockResolvedValue({
        autoRulesTotal: 20,
        manualRulesTotal: 8,
        jobsWithAutoSuite: 4,
      });

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/migration-projects/stats'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body).toEqual({
        totalApps: 10,
        convertedApps: 4,        // status==='completed'
        validatedApps: 2,        // jobs '1' and '3' (all expressions translated)
        deployedApps: 1,         // distinct jobIds with status='completed' deployment
        expressionsConverted: 4, // e1,e2,e3,e5
        highConfidence: 3,       // e1,e2,e5 (translated AND complexity in {simple,moderate})
        blockers: 3,             // 2 failed + 1 critical-pending
        validationSuites: {
          autoRulesTotal: 20,    // 4 completed × 5
          manualRulesTotal: 8,   // 4 completed × 2
          totalRules: 28,
          jobsWithAutoSuite: 4,  // every summary has auto > 0
          jobsCompleted: 4,
        },
      });
      // Critical: the per-job summary fan-out MUST NOT be invoked from
      // this hot endpoint anymore — that's the regression guard against
      // re-introducing the N+1.
      expect(storage.getValidationSuiteSummary).not.toHaveBeenCalled();
      expect(storage.getValidationSuiteAggregate).toHaveBeenCalledTimes(1);
    });

    it('command-center: recommendations surfaces failed-jobs, critical backlog, batch-upload, low-success', async () => {
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 200, completedJobs: 8, failedJobs: 12, pendingJobs: 60, successRate: 40,
      } as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        ...Array.from({ length: 12 }, (_, i) => ({ id: 'f' + i, status: 'failed', priority: 'normal' })),
        ...Array.from({ length: 3 }, (_, i) => ({ id: 'c' + i, status: 'pending', priority: 'critical' })),
      ] as any);
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/recommendations'](req, res);
      const recs = vi.mocked(res.json).mock.calls[0][0] as any[];
      const types = recs.map(r => r.type);
      expect(types).toContain('risk_mitigation');
      expect(types).toContain('next_step');
      expect(types).toContain('tool_suggestion');
      expect(types).toContain('optimization');
      expect(recs.find(r => r.type === 'risk_mitigation').priority).toBe('high'); // 12 > 5
      expect(recs.find(r => r.type === 'optimization').description).toContain('40%');
    });

    it('command-center: recommendations falls back to onboarding when nothing else applies', async () => {
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 0, completedJobs: 0, failedJobs: 0, pendingJobs: 0, successRate: 100,
      } as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue([] as any);
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/recommendations'](req, res);
      const recs = vi.mocked(res.json).mock.calls[0][0] as any[];
      expect(recs).toHaveLength(1);
      expect(recs[0].id).toBe('rec-onboard');
      expect(recs[0].actionUrl).toBe('/upload');
    });

    it('command-center: recommendations does NOT claim "upload your first" when completed jobs exist (incl. sample data)', async () => {
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 3, completedJobs: 3, failedJobs: 0, pendingJobs: 0, successRate: 100,
      } as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        { id: 's1', status: 'completed', priority: 'normal' },
        { id: 's2', status: 'completed', priority: 'normal' },
        { id: 's3', status: 'completed_unverified', priority: 'normal' },
      ] as any);
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/recommendations'](req, res);
      const recs = vi.mocked(res.json).mock.calls[0][0] as any[];
      expect(recs).toHaveLength(1);
      expect(recs[0].id).toBe('rec-review-3');
      expect(recs[0].title).toBe('Review your conversion results');
      expect(recs[0].actionUrl).toBe('/queue');
    });

    it('command-center: recommendations shows in-progress fallback when jobs exist but none are done', async () => {
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 2, completedJobs: 0, failedJobs: 0, pendingJobs: 2, successRate: 100,
      } as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        { id: 'p1', status: 'pending', priority: 'normal' },
        { id: 'p2', status: 'processing', priority: 'normal' },
      ] as any);
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/recommendations'](req, res);
      const recs = vi.mocked(res.json).mock.calls[0][0] as any[];
      expect(recs).toHaveLength(1);
      expect(recs[0].id).toBe('rec-progress-2');
      expect(recs[0].actionUrl).toBe('/queue');
    });

    it('command-center: activity-feed maps every real auditActionEnum value', async () => {
      const now = new Date('2026-05-06T00:00:00Z');
      // Use ALL real values from auditActionEnum (shared/schema.ts:171).
      vi.mocked(storage.getAuditLogs).mockResolvedValue([
        { id: 'a1', action: 'conversion_completed', username: 'sarah', createdAt: now,
          details: { fileName: 'Sales.qvf', message: 'Conversion done' } },
        { id: 'a2', action: 'conversion_started',  username: 'mike',  createdAt: now, details: {} },
        { id: 'a3', action: 'conversion_progress', username: 'mike',  createdAt: now, details: {} },
        { id: 'a4', action: 'conversion_failed',   username: null,    createdAt: now,
          details: { summary: 'Parser crashed' } },
        { id: 'a5', action: 'file_uploaded',       username: 'alice', createdAt: now,
          details: { fileName: 'Q4.qvw' } },
        { id: 'a6', action: 'file_downloaded',     username: 'bob',   createdAt: now, details: {} },
        { id: 'a7', action: 'file_deleted',        username: 'admin', createdAt: now, details: {} },
      ] as any);
      const req = { query: { limit: '7' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/activity-feed'](req, res);
      expect(vi.mocked(storage.getAuditLogs)).toHaveBeenCalledWith({ limit: 7, offset: 0 });
      const items = vi.mocked(res.json).mock.calls[0][0] as any[];
      expect(items).toHaveLength(7);
      // conversion_completed
      expect(items[0]).toMatchObject({
        type: 'conversion', title: 'Conversion completed',
        actor: 'sarah', entityName: 'Sales.qvf', description: 'Conversion done',
      });
      // All conversion_* + file_uploaded → conversion bucket
      expect(items[1].type).toBe('conversion'); // conversion_started
      expect(items[2].type).toBe('conversion'); // conversion_progress
      expect(items[3]).toMatchObject({ type: 'conversion', actor: 'system', description: 'Parser crashed' });
      expect(items[4]).toMatchObject({ type: 'conversion', title: 'File uploaded', entityName: 'Q4.qvw' });
      // file_downloaded → deployment, file_deleted → comment
      expect(items[5]).toMatchObject({ type: 'deployment', title: 'File downloaded' });
      expect(items[6]).toMatchObject({ type: 'comment',    title: 'File deleted' });
    });

    it('command-center: activity-feed defaults limit to 20 and clamps absurd values', async () => {
      vi.mocked(storage.getAuditLogs).mockResolvedValue([] as any);
      // No query: default 20
      await handlers['GET /api/activity-feed']({ query: {} } as unknown as Request, createMockRes());
      expect(vi.mocked(storage.getAuditLogs)).toHaveBeenLastCalledWith({ limit: 20, offset: 0 });
      // Huge query: clamped to 50
      await handlers['GET /api/activity-feed']({ query: { limit: '9999' } } as unknown as Request, createMockRes());
      expect(vi.mocked(storage.getAuditLogs)).toHaveBeenLastCalledWith({ limit: 50, offset: 0 });
    });

    it('reports paceStatus = behind when no recent completions (velocity falls to historical/90)', async () => {
      // Only old completions (60 days ago) → recentCompletions=0 → dailyVelocity = 5 / 90 ≈ 0.06 < 4.
      const completedJobs = Array.from({ length: 5 }, (_, i) => ({
        id: 'c' + i, status: 'completed',
        completedAt: new Date(Date.now() - 60 * 86400000).toISOString(),
      }));
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 10, completedJobs: 5, failedJobs: 0, pendingJobs: 5, successRate: 100,
      } as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue(completedJobs as any);
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/predictive-insights'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.paceStatus).toBe('behind');
    });
  });

  // ── Sprint #15 turn 6: risk-detection all 4 risk-emitting branches
  describe('GET /api/risk-detection (branches)', () => {
    it('emits high_complexity, stalled_jobs, error_pattern, unmapped_sources together', async () => {
      const old = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        { id: 'big', sourceFileName: 'huge.qvd', status: 'pending', sourceFileSize: 100 * 1024 * 1024 },
        { id: 'st1', sourceFileName: 'st1.qvd', status: 'parsing', createdAt: old },
        { id: 'f1', sourceFileName: 'f1.qvd', status: 'failed', errorMessage: 'CONNECT_ERROR: down' },
        { id: 'f2', sourceFileName: 'f2.qvd', status: 'failed', errorMessage: 'CONNECT_ERROR: down' },
        { id: 'f3', sourceFileName: 'f3.qvd', status: 'failed', errorMessage: 'CONNECT_ERROR: down' },
      ] as any);
      vi.mocked(storage.getDataSources).mockResolvedValue(
        Array.from({ length: 6 }, (_, i) => ({ id: 'ds' + i, name: 'ds' + i, credentialStatus: 'pending' })) as any,
      );
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/risk-detection'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      const types = body.risks.map((r: any) => r.type);
      expect(types).toContain('high_complexity');
      expect(types).toContain('stalled_jobs');
      expect(types).toContain('error_pattern');
      expect(types).toContain('unmapped_sources');
      expect(['critical', 'high', 'medium']).toContain(body.riskLevel);
      expect(body.overallRiskScore).toBeGreaterThan(0);
    });
  });

  // ── Sprint #15 turn 6: write/CRUD endpoints we hadn't covered
  describe('POST /api/notification-preferences', () => {
    it('upserts preferences with default userId', async () => {
      vi.mocked(storage.upsertNotificationPreferences).mockResolvedValue({ userId: 'default' } as any);
      const req = { body: { emailEnabled: 'true' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/notification-preferences'](req, res);
      expect(storage.upsertNotificationPreferences).toHaveBeenCalledWith('default', { emailEnabled: 'true' });
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('notification-preferences ownership (own-or-admin)', () => {
    it('GET: a non-admin reads their own preferences', async () => {
      vi.mocked(getEffectiveUser).mockReturnValueOnce({ id: 'u1', role: 'analyst' } as any);
      vi.mocked(storage.getNotificationPreferences).mockResolvedValue({ userId: 'u1' } as any);
      const req = { query: { userId: 'u1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/notification-preferences'](req, res);
      expect(storage.getNotificationPreferences).toHaveBeenCalledWith('u1');
      expect(res.json).toHaveBeenCalled();
    });

    it("GET: a non-admin cannot read another user's preferences (403)", async () => {
      vi.mocked(getEffectiveUser).mockReturnValueOnce({ id: 'u1', role: 'analyst' } as any);
      const req = { query: { userId: 'u2' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/notification-preferences'](req, res);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(storage.getNotificationPreferences).not.toHaveBeenCalled();
    });

    it("POST: a client-supplied userId is DISCARDED — the write pins to the actor (Task #536)", async () => {
      // In production the schema's z.never() userId already 400s such a
      // request at the validate() middleware; validate is mocked here, so
      // this asserts the route-level defense-in-depth: even if a userId
      // reaches the handler, it is ignored and the session decides.
      vi.mocked(getEffectiveUser).mockReturnValueOnce({ id: 'u1', role: 'analyst' } as any);
      vi.mocked(storage.upsertNotificationPreferences).mockResolvedValue({ userId: 'u1' } as any);
      const req = { body: { userId: 'u2', emailEnabled: 'true' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/notification-preferences'](req, res);
      expect(storage.upsertNotificationPreferences).toHaveBeenCalledWith('u1', { emailEnabled: 'true' });
      expect(storage.upsertNotificationPreferences).not.toHaveBeenCalledWith('u2', expect.anything());
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('POST: a non-admin write is pinned to their own id', async () => {
      vi.mocked(getEffectiveUser).mockReturnValueOnce({ id: 'u1', role: 'analyst' } as any);
      vi.mocked(storage.upsertNotificationPreferences).mockResolvedValue({ userId: 'u1' } as any);
      const req = { body: { emailEnabled: 'true' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/notification-preferences'](req, res);
      expect(storage.upsertNotificationPreferences).toHaveBeenCalledWith('u1', { emailEnabled: 'true' });
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it("POST: an admin's body-based write targets the shared default bucket (symmetric with GET)", async () => {
      vi.mocked(getEffectiveUser).mockReturnValueOnce({ id: 'a1', role: 'admin' } as any);
      vi.mocked(storage.upsertNotificationPreferences).mockResolvedValue({ userId: 'default' } as any);
      const req = { body: { userId: 'u2', emailEnabled: 'true' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/notification-preferences'](req, res);
      // Even an admin cannot smuggle a target through the body — per-user
      // targeting goes through the URL-scoped route where the target is
      // middleware-checked evidence.
      expect(storage.upsertNotificationPreferences).toHaveBeenCalledWith('default', { emailEnabled: 'true' });
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('POST /:userId — the URL-scoped write targets the URL user', async () => {
      // requireSelfOrAdmin (mocked in this harness) guards the real route;
      // its own allow/deny matrix is covered by the middleware suite. Here
      // we assert the handler derives the owner from the URL, not the body.
      vi.mocked(storage.upsertNotificationPreferences).mockResolvedValue({ userId: 'u2' } as any);
      const req = { params: { userId: 'u2' }, body: { emailEnabled: 'true' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/notification-preferences/:userId'](req, res);
      expect(storage.upsertNotificationPreferences).toHaveBeenCalledWith('u2', { emailEnabled: 'true' });
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('POST /api/export-history (removed)', () => {
    it('does not expose a browser-write route for trusted export records', () => {
      expect(handlers['POST /api/export-history']).toBeUndefined();
    });
  });

  describe('POST /api/source-systems', () => {
    it('echoes the body with a demo id and 201', async () => {
      const req = { body: { name: 'SAP', type: 'erp' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/source-systems'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({ id: 'demo-id', name: 'SAP', type: 'erp' });
    });
  });

  describe('lineage / impact / orphaned / credential placeholder endpoints', () => {
    it.each([
      'GET /api/data-lineage/nodes',
      'GET /api/data-lineage/edges',
      'GET /api/impact-matrix',
      'GET /api/orphaned-data',
      'GET /api/credential-inventory',
    ])('%s returns []', async (route) => {
      const req = {} as Request;
      const res = createMockRes();
      await handlers[route](req, res);
      expect(res.json).toHaveBeenCalledWith([]);
    });
  });

  describe('POST /api/user-preferences', () => {
    it('upserts the preferences under the authenticated actor and returns 201', async () => {
      vi.mocked(storage.upsertUserPreferences).mockResolvedValue({ userId: 'admin' } as any);
      const req = { body: { chatbotVoiceEnabled: 1 } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/user-preferences'](req, res);
      expect(storage.upsertUserPreferences).toHaveBeenCalledWith({
        chatbotVoiceEnabled: 1,
        userId: 'admin',
      });
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('pins the owner to the actor even when a userId bypasses validation (Task #533)', async () => {
      // The real validate middleware rejects a client-supplied userId with
      // 400 (z.never() in shared/schema.ts); this proves the handler never
      // trusts one that sneaks past a bypassed/mocked validator either.
      vi.mocked(storage.upsertUserPreferences).mockResolvedValue({ userId: 'admin' } as any);
      const req = { body: { userId: 'someone-else', chatbotVoiceEnabled: 1 } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/user-preferences'](req, res);
      expect(storage.upsertUserPreferences).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'admin' }),
      );
    });

    it('returns 401 when no effective user can be resolved', async () => {
      vi.mocked(getEffectiveUser).mockReturnValueOnce(null as any);
      const req = { body: { chatbotVoiceEnabled: 1 } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/user-preferences'](req, res);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(storage.upsertUserPreferences).not.toHaveBeenCalled();
    });
  });

  // ── Task #14: validation-suite endpoints ──────────────────────────────────
  describe('POST /api/jobs/:id/validation-suite/regenerate', () => {
    it('returns 404 when the job does not exist', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue(undefined as any);
      const req = { params: { id: 'missing' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/jobs/:id/validation-suite/regenerate'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.regenerateAutoValidationRules).not.toHaveBeenCalled();
    });

    it('regenerates the auto suite, writes a regenerated audit log, and returns counts', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'j1',
        sourceFileName: 'Sales.qvd',
        conversionReport: { qvdMetadata: { tableName: 'Sales' } },
      } as any);
      vi.mocked(storage.getDataMappings).mockResolvedValue([
        { id: 'm1', jobId: 'j1', targetField: 'Region', targetType: 'Text' } as any,
      ]);
      vi.mocked(storage.getExpressionsByJob).mockResolvedValue([] as any);
      vi.mocked(storage.getModelAnalysis).mockResolvedValue(undefined as any);
      vi.mocked(storage.regenerateAutoValidationRules).mockResolvedValue({ deleted: 4, created: 2 });

      const req = { params: { id: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/jobs/:id/validation-suite/regenerate'](req, res);

      expect(storage.regenerateAutoValidationRules).toHaveBeenCalledWith(
        'j1',
        expect.arrayContaining([expect.objectContaining({ source: 'auto' })]),
      );
      expect(storage.createAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          jobId: 'j1',
          action: 'validation_suite_regenerated',
          details: expect.objectContaining({ deleted: 4, created: 2 }),
        }),
      );
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ deleted: 4, created: 2 }));
    });
  });

  describe('GET /api/jobs/:id/validation-suite/summary', () => {
    it('returns the summary from storage', async () => {
      vi.mocked(storage.getValidationSuiteSummary).mockResolvedValue({ auto: 7, manual: 3, total: 10 });
      const req = { params: { id: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/jobs/:id/validation-suite/summary'](req, res);
      expect(storage.getValidationSuiteSummary).toHaveBeenCalledWith('j1');
      expect(res.json).toHaveBeenCalledWith({ auto: 7, manual: 3, total: 10 });
    });
  });
});
