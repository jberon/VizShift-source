import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express, { type Request, type Response, type NextFunction, type Express } from 'express';
import request from 'supertest';
import { csrfProtection } from '../middleware/csrf';

const uploadGate = vi.hoisted(() => ({ authenticated: true }));

vi.mock('../storage', () => ({
  storage: {
    getConversionJobs: vi.fn(),
    getConversionJobsCount: vi.fn(),
    getConversionJob: vi.fn(),
    createConversionJob: vi.fn(),
    updateConversionJob: vi.fn(),
    retryFailedConversionJob: vi.fn(),
    deleteConversionJob: vi.fn(),
    createAuditLog: vi.fn(),
    getAuditLogs: vi.fn(),
    getAuditLogsCount: vi.fn(),
    getDataMappings: vi.fn(),
    createDataMappings: vi.fn(),
    replaceDataMappingsForJob: vi.fn(async (_jobId: any, m: any) => m ?? []),
  },
}));

vi.mock('../middleware/auth', () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) =>
    uploadGate.authenticated ? next() : res.status(401).json({ error: 'Authentication required' }),
  requireMinRole: () => (req: Request, res: Response, next: NextFunction) => next(),
  // Task #429: default to portal mode (bypassed) so pre-existing upload
  // tests keep their client-supplied submittedBy semantics; the pin tests
  // flip this per-test.
  isAuthBypassed: vi.fn(() => true),
  getEffectiveUser: vi.fn(() => null),
}));

vi.mock('../middleware/errorHandler', () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock('../conversion', () => ({
  parseQVDFile: vi.fn(),
  generatePBIXFile: vi.fn(),
}));

vi.mock('../expressionTranslator', () => ({
  translateQlikToDAX: vi.fn(() => ({
    translated: 'SUM(Sales)',
    type: 'measure',
    confidence: 'high',
    warnings: [],
    mustRewrite: false,
    mustRewriteReasons: [],
  })),
}));

vi.mock('../index', () => ({
  log: vi.fn(),
}));

const mockAdapter = {
  putBuffer: vi.fn().mockResolvedValue({ uploadURL: '', objectPath: '/objects/uploads/abc' }),
};
vi.mock('../storage-adapter', () => ({
  getStorageAdapter: vi.fn(() => mockAdapter),
}));

vi.mock('../worker/processor', () => ({
  runConversion: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../services/qvdRegistryLookup', () => ({
  buildQvdLookup: vi.fn().mockResolvedValue(() => null),
  qvdLookupCtxForJob: vi.fn().mockReturnValue(undefined),
}));

vi.mock('../services/measureNamingSettings', () => ({
  loadMeasureNamingConfig: vi.fn().mockResolvedValue(null),
}));
vi.mock('../services/brandingTheme', () => ({
  loadBrandingTheme: vi.fn().mockResolvedValue(null),
}));

import { storage } from '../storage';
import { registerJobRoutes } from './jobs';
import { generatePBIXFile } from '../conversion';
import { runConversion } from '../worker/processor';

function uploadApp() {
  const app = express();
  app.use(csrfProtection);
  // Mount exactly the production middleware stack for this path, without
  // booting the other job routes or a database.
  const onlyUpload = {
    post: (path: string, ...handlers: any[]) => {
      if (path === '/api/upload') app.post(path, ...handlers);
    },
    get: () => {}, put: () => {}, patch: () => {}, delete: () => {},
  } as unknown as Express;
  registerJobRoutes(onlyUpload);
  app.use((err: Error & { code?: string }, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ error: err.message, code: err.code });
  });
  return app;
}

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  res.setHeader = vi.fn().mockReturnValue(res);
  return res as Response;
}

function extractHandlers() {
  const routes: Record<string, Function> = {};
  const app: any = {};
  const methods = ['get', 'post', 'put', 'patch', 'delete'];
  for (const method of methods) {
    app[method] = vi.fn((...args: any[]) => {
      const path = args[0];
      const handler = args[args.length - 1];
      routes[`${method.toUpperCase()} ${path}`] = handler;
    });
  }
  registerJobRoutes(app);
  return routes;
}

describe('Job Routes', () => {
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    uploadGate.authenticated = true;
    handlers = extractHandlers();
  });

  describe('GET /api/jobs', () => {
    it('returns all jobs', async () => {
      const jobs = [{ id: '1', name: 'test', status: 'completed' }];
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);

      const req = { query: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/jobs'](req, res);
      // Jobs are enriched with a zero-touch `triage` field before serialization,
      // so assert the caller-visible fields rather than strict object identity.
      expect(res.json).toHaveBeenCalledWith([
        expect.objectContaining({ id: '1', name: 'test', status: 'completed' }),
      ]);
    });

    it('returns paginated envelope when limit is provided', async () => {
      const jobs = [{ id: '1', name: 'test', status: 'completed' }];
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);
      vi.mocked(storage.getConversionJobsCount).mockResolvedValue(42);

      const req = { query: { limit: '10', offset: '0' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/jobs'](req, res);
      expect(res.json).toHaveBeenCalledWith({
        data: [expect.objectContaining({ id: '1', name: 'test', status: 'completed' })],
        total: 42,
        limit: 10,
        offset: 0,
      });
    });
  });

  describe('GET /api/jobs/:id', () => {
    it('returns a specific job', async () => {
      const job = { id: '1', name: 'test', status: 'completed' };
      vi.mocked(storage.getConversionJob).mockResolvedValue(job as any);

      const req = { params: { id: '1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/jobs/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ id: '1', name: 'test', status: 'completed' }),
      );
    });

    it('returns 404 for missing job', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/jobs/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: 'Job not found' });
    });
  });

  describe('POST /api/upload', () => {
    it('uses real multer for a normal upload and forwards exact bytes to storage', async () => {
      const previousMode = process.env.WORKER_MODE;
      process.env.WORKER_MODE = 'external';
      try {
        const bytes = Buffer.from('small qlik file');
        vi.mocked(storage.createConversionJob).mockResolvedValue({ id: 'job-upload' } as any);
        vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);
        mockAdapter.putBuffer.mockResolvedValue({ objectPath: '/objects/uploads/job-upload' });
        const res = await request(uploadApp()).post('/api/upload')
          .set('X-Requested-With', 'XMLHttpRequest')
          .field('priority', 'high')
          .attach('file', bytes, 'source.qvf');
        expect(res.status).toBe(200);
        expect(storage.createConversionJob).toHaveBeenCalledWith(expect.objectContaining({
          sourceFileName: 'source.qvf', sourceFileSize: bytes.length, sourceFileType: 'qvf', priority: 'high',
        }));
        expect(mockAdapter.putBuffer).toHaveBeenCalledWith(bytes);
        expect(res.body.id).toBe('job-upload');
      } finally {
        if (previousMode === undefined) delete process.env.WORKER_MODE;
        else process.env.WORKER_MODE = previousMode;
      }
    });

    it('rejects malformed, unexpected-field and disallowed-extension multipart inputs', async () => {
      const app = uploadApp();
      const malformed = await request(app).post('/api/upload')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Content-Type', 'multipart/form-data; boundary=truncated')
        .send('--truncated\r\nContent-Disposition: form-data; name="file"; filename="a.qvd"\r\n\r\npartial');
      expect(malformed.status).toBe(500);
      const wrongField = await request(app).post('/api/upload')
        .set('X-Requested-With', 'XMLHttpRequest')
        .attach('other', Buffer.from('x'), 'a.qvd');
      expect(wrongField.body.code).toBe('LIMIT_UNEXPECTED_FILE');
      const disallowed = await request(app).post('/api/upload')
        .set('X-Requested-With', 'XMLHttpRequest')
        .attach('file', Buffer.from('x'), 'a.txt');
      expect(disallowed.body.error).toMatch(/Only QVD, QVW, and QVF/);
      expect(storage.createConversionJob).not.toHaveBeenCalled();
    });

    it('checks auth and CSRF before invoking the multipart parser', async () => {
      const broken = (app: Express, csrf: boolean) => {
        const req = request(app).post('/api/upload')
          .set('Content-Type', 'multipart/form-data; boundary=truncated');
        if (csrf) req.set('X-Requested-With', 'XMLHttpRequest');
        return req.send('--truncated\r\nbroken');
      };
      uploadGate.authenticated = false;
      expect((await broken(uploadApp(), true)).status).toBe(401);
      uploadGate.authenticated = true;
      expect((await broken(uploadApp(), false)).status).toBe(403);
      expect(storage.createConversionJob).not.toHaveBeenCalled();
    });

    it('returns 400 when no file uploaded', async () => {
      const req = {
        file: undefined,
        body: {},
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/upload'](req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'No file uploaded' });
    });

    it('creates a job when file is uploaded', async () => {
      const mockJob = { id: '1', name: 'test', status: 'pending' };
      vi.mocked(storage.createConversionJob).mockResolvedValue(mockJob as any);
      vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);

      const req = {
        file: {
          originalname: 'test.qvd',
          size: 1024,
          buffer: Buffer.alloc(0),
        },
        body: { priority: 'high' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/upload'](req, res);
      expect(storage.createConversionJob).toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith(mockJob);
    });

    it('SECURITY (Task #429): with real auth on, submittedBy comes from the session — a client-sent value is ignored', async () => {
      const { isAuthBypassed, getEffectiveUser } = await import('../middleware/auth');
      vi.mocked(isAuthBypassed).mockReturnValueOnce(false);
      vi.mocked(getEffectiveUser).mockReturnValueOnce({ id: 'u1', username: 'alice', role: 'analyst' } as any);
      vi.mocked(storage.createConversionJob).mockResolvedValue({ id: '2' } as any);
      vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);

      const req = {
        file: { originalname: 'test.qvd', size: 1024, buffer: Buffer.alloc(0) },
        body: { priority: 'high', submittedBy: 'mallory' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/upload'](req, res);
      expect(storage.createConversionJob).toHaveBeenCalledWith(
        expect.objectContaining({ submittedBy: 'alice' }),
      );
    });

    it('portal mode (auth bypassed) keeps the client-supplied submittedBy — no account exists to derive it from', async () => {
      vi.mocked(storage.createConversionJob).mockResolvedValue({ id: '3' } as any);
      vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);

      const req = {
        file: { originalname: 'test.qvd', size: 1024, buffer: Buffer.alloc(0) },
        body: { submittedBy: 'walk-up-user' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/upload'](req, res);
      expect(storage.createConversionJob).toHaveBeenCalledWith(
        expect.objectContaining({ submittedBy: 'walk-up-user' }),
      );
    });
  });

  describe('DELETE /api/jobs/:id', () => {
    it('deletes a job', async () => {
      const job = { id: '1', name: 'test', sourceFileName: 'test.qvd' };
      vi.mocked(storage.getConversionJob).mockResolvedValue(job as any);
      vi.mocked(storage.deleteConversionJob).mockResolvedValue();
      vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);

      const req = {
        params: { id: '1' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/jobs/:id'](req, res);
      expect(storage.deleteConversionJob).toHaveBeenCalledWith('1');
      expect(res.json).toHaveBeenCalledWith({ success: true });
    });

    it('returns 404 for missing job', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue(undefined);

      const req = {
        params: { id: '999' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/jobs/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('POST /api/jobs/:id/retry', () => {
    it('retries a failed job', async () => {
      const job = { id: '1', name: 'test', status: 'failed', sourceFileName: 'test.qvd' };
      vi.mocked(storage.getConversionJob).mockResolvedValue(job as any);
      vi.mocked(storage.retryFailedConversionJob).mockResolvedValue({} as any);
      vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);

      const req = {
        params: { id: '1' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/jobs/:id/retry'](req, res);
      expect(storage.retryFailedConversionJob).toHaveBeenCalledWith('1');
      expect(res.json).toHaveBeenCalledWith({ success: true });
    });

    it('returns 409 without enqueue or audit when the atomic retry loses', async () => {
      const job = { id: '1', status: 'failed', sourceFileName: 'test.qvd', blobsPurgedAt: new Date() };
      vi.mocked(storage.getConversionJob).mockResolvedValue(job as any);
      vi.mocked(storage.retryFailedConversionJob).mockResolvedValue(undefined);
      const req = { params: { id: '1' }, headers: {}, socket: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/jobs/:id/retry'](req, res);
      expect(res.status).toHaveBeenCalledWith(409);
      expect(storage.createAuditLog).not.toHaveBeenCalled();
    });

    it('returns 404 for missing job', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue(undefined);

      const req = {
        params: { id: '999' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/jobs/:id/retry'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('returns 400 for non-failed job', async () => {
      const job = { id: '1', name: 'test', status: 'completed' };
      vi.mocked(storage.getConversionJob).mockResolvedValue(job as any);

      const req = {
        params: { id: '1' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/jobs/:id/retry'](req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'Can only retry failed jobs' });
    });
  });

  describe('GET /api/audit-logs', () => {
    it('returns audit logs', async () => {
      const logs = [{ id: '1', action: 'file_uploaded' }];
      vi.mocked(storage.getAuditLogs).mockResolvedValue(logs as any);

      const req = { query: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/audit-logs'](req, res);
      expect(res.json).toHaveBeenCalledWith(logs);
    });

    it('serializes the fixed corrupt marker and safe diagnostic without unsafe raw details', async () => {
      const logs = [{
        id: 'safe-row',
        action: 'file_uploaded',
        details: '[CORRUPT AUDIT DETAILS REDACTED]',
        detailsDiagnostic: { rowId: 'safe-row', provider: 'sqlite', reason: 'malformed_json' },
      }];
      vi.mocked(storage.getAuditLogs).mockResolvedValue(logs as any);
      const req = { query: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/audit-logs'](req, res);
      expect(res.json).toHaveBeenCalledWith(logs);
      expect(JSON.stringify(vi.mocked(res.json).mock.calls)).not.toContain('unsafe-secret');
    });

    it('returns paginated envelope when limit is provided', async () => {
      const logs = [{ id: '1', action: 'file_uploaded' }];
      vi.mocked(storage.getAuditLogs).mockResolvedValue(logs as any);
      vi.mocked(storage.getAuditLogsCount).mockResolvedValue(123);

      const req = { query: { limit: '25' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/audit-logs'](req, res);
      expect(res.json).toHaveBeenCalledWith({ data: logs, total: 123, limit: 25, offset: 0 });
    });
  });

  describe('GET /api/jobs/:id/mappings', () => {
    it('returns data mappings for a job', async () => {
      const mappings = [{ id: '1', sourceField: 'Name', targetField: 'Name' }];
      vi.mocked(storage.getDataMappings).mockResolvedValue(mappings as any);

      const req = { params: { id: '1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/jobs/:id/mappings'](req, res);
      expect(res.json).toHaveBeenCalledWith(mappings);
    });
  });

  describe('PATCH /api/jobs/:id', () => {
    it('updates job tags and category', async () => {
      const job = { id: '1', name: 'test' };
      vi.mocked(storage.getConversionJob)
        .mockResolvedValueOnce(job as any)
        .mockResolvedValueOnce({ ...job, tags: ['new'], category: 'cat1' } as any);
      vi.mocked(storage.updateConversionJob).mockResolvedValue({} as any);

      const req = {
        params: { id: '1' },
        body: { tags: ['new'], category: 'cat1' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/jobs/:id'](req, res);
      expect(storage.updateConversionJob).toHaveBeenCalled();
      expect(res.json).toHaveBeenCalled();
    });

    it('returns 404 for missing job', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/jobs/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('GET /api/categories', () => {
    it('returns categories and tags', async () => {
      const jobs = [
        { id: '1', category: 'Finance', tags: ['urgent'] },
        { id: '2', category: 'HR', tags: ['review'] },
        { id: '3', category: 'Finance', tags: ['urgent', 'dashboard'] },
      ];
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/categories'](req, res);
      expect(res.json).toHaveBeenCalledWith({
        categories: expect.arrayContaining(['Finance', 'HR']),
        tags: expect.arrayContaining(['urgent', 'review', 'dashboard']),
      });
    });
  });

  describe('POST /api/jobs/bulk-retry', () => {
    it('retries all failed jobs', async () => {
      const jobs = [
        { id: '1', status: 'failed' },
        { id: '2', status: 'completed' },
        { id: '3', status: 'failed' },
      ];
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);
      vi.mocked(storage.updateConversionJob).mockResolvedValue({} as any);

      const req = {
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/jobs/bulk-retry'](req, res);
      expect(res.json).toHaveBeenCalledWith({ success: true, retriedCount: 2 });
    });
  });

  describe('GET /api/jobs/bulk-reports', () => {
    it('returns reports for completed jobs', async () => {
      const jobs = [
        { id: '1', name: 'test', status: 'completed', conversionReport: {} },
        { id: '2', name: 'test2', status: 'pending' },
      ];
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/jobs/bulk-reports'](req, res);
      expect(res.json).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ id: '1' })])
      );
    });

    it('returns 400 when no completed jobs', async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([{ id: '1', status: 'pending' }] as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/jobs/bulk-reports'](req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    });
  });

  // ── Sprint #15: cover GET /api/download/:id (3 branches: 404 / not-completed / happy)
  describe('GET /api/download/:id', () => {
    it('returns 404 for missing job', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue(undefined);

      const req = {
        params: { id: '999' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/download/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('returns 400 for job not yet completed', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: '1', status: 'pending', outputFilePath: null,
      } as any);

      const req = {
        params: { id: '1' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/download/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    });

    it('streams the PBIX buffer for a completed job and writes audit log', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: '1',
        status: 'completed',
        outputFilePath: '/tmp/out.pbix',
        outputFileName: 'out.pbix',
      } as any);
      vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);
      vi.mocked(generatePBIXFile).mockResolvedValue(Buffer.from('PBIX-BYTES'));

      const req = {
        params: { id: '1' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/download/:id'](req, res);
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'application/octet-stream');
      expect(res.setHeader).toHaveBeenCalledWith(
        'Content-Disposition',
        'attachment; filename="out.pbix"',
      );
      expect(res.send).toHaveBeenCalledWith(Buffer.from('PBIX-BYTES'));
      expect(storage.createAuditLog).toHaveBeenCalledWith(expect.objectContaining({
        action: 'file_downloaded',
      }));
    });

    it('Task #56 — passes loaded theme when job has not opted out', async () => {
      const { loadBrandingTheme } = await import('../services/brandingTheme');
      vi.mocked(loadBrandingTheme).mockResolvedValueOnce({
        name: 'ExampleHealth', json: { name: 'ExampleHealth', dataColors: ['#003B71'] },
      });
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: '1', status: 'completed', outputFilePath: '/t/out.pbix', outputFileName: 'out.pbix',
        useTheme: true,
      } as any);
      vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);
      vi.mocked(generatePBIXFile).mockResolvedValue(Buffer.from('THEMED'));

      const req = { params: { id: '1' }, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' }, headers: { 'user-agent': 'test' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/download/:id'](req, res);

      const call = vi.mocked(generatePBIXFile).mock.calls[0];
      expect(call[3]).toMatchObject({ theme: expect.objectContaining({ name: 'ExampleHealth' }) });
    });

    it('Task #56 — passes theme=undefined when job opts out (useTheme=false)', async () => {
      const { loadBrandingTheme } = await import('../services/brandingTheme');
      vi.mocked(loadBrandingTheme).mockResolvedValueOnce({
        name: 'ExampleHealth', json: { name: 'ExampleHealth' },
      });
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: '1', status: 'completed', outputFilePath: '/t/out.pbix', outputFileName: 'out.pbix',
        useTheme: false,
      } as any);
      vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);
      vi.mocked(generatePBIXFile).mockResolvedValue(Buffer.from('PLAIN'));

      const req = { params: { id: '1' }, ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' }, headers: { 'user-agent': 'test' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/download/:id'](req, res);

      const call = vi.mocked(generatePBIXFile).mock.calls[0];
      expect(call[3]).toMatchObject({ theme: undefined });
    });

    it('returns 500 when generatePBIXFile throws', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: '1', status: 'completed', outputFilePath: '/tmp/out.pbix', outputFileName: 'out.pbix',
      } as any);
      vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);
      vi.mocked(generatePBIXFile).mockRejectedValue(new Error('disk full'));

      const req = {
        params: { id: '1' },
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/download/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Failed to download file' });
    });
  });

  // ── Sprint #15: cover GET /api/jobs/:id/readme (404 + full markdown body branches)
  describe('GET /api/jobs/:id/readme', () => {
    it('returns 404 for missing job', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/jobs/:id/readme'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('returns minimal readme for a job with no report and no mappings', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: '1', name: 'MinimalJob', status: 'pending', priority: 'normal',
        sourceFileName: 'in.qvd', sourceFileType: 'qvd',
        createdAt: new Date('2024-01-01T00:00:00Z'),
        outputFileName: null, completedAt: null, conversionReport: null,
        department: null, submittedBy: null, category: null, tags: null,
      } as any);
      vi.mocked(storage.getDataMappings).mockResolvedValue([]);

      const req = { params: { id: '1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/jobs/:id/readme'](req, res);
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/markdown');
      expect(res.setHeader).toHaveBeenCalledWith(
        'Content-Disposition',
        'attachment; filename="MinimalJob_README.md"',
      );
      const body = vi.mocked(res.send).mock.calls[0][0] as string;
      expect(body).toContain('# MinimalJob - Conversion Summary');
      expect(body).toContain('**Source File:** in.qvd');
      expect(body).toContain('**Output File:** Pending');
      // No "Source Metadata" section when no report
      expect(body).not.toContain('## Source Metadata');
      expect(body).not.toContain('## Field Mappings');
    });

    it('returns full readme with metadata, mappings, and expression conversions', async () => {
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: '1', name: 'FullJob', status: 'completed', priority: 'high',
        sourceFileName: 'src.qvf', sourceFileType: 'qvf', outputFileName: 'out.pbix',
        department: 'Finance', submittedBy: 'alice', category: 'Reports',
        tags: ['urgent', 'q4'],
        createdAt: new Date('2024-01-01T00:00:00Z'),
        completedAt: new Date('2024-01-02T00:00:00Z'),
        conversionReport: {
          qvdMetadata: {
            tableName: 'Sales', creator: 'qlik-engine',
            creationTime: '2024-01-01', recordCount: 1000, fieldCount: 5,
          },
          summary: {
            totalFields: 5, convertedFields: 5, recordsProcessed: 1000,
            warningsCount: 0, errorsCount: 0,
          },
          expressionConversions: [
            { type: 'measure', status: 'success', original: 'Sum(Sales)', converted: 'SUM(Sales)', notes: 'Direct map' },
          ],
        },
      } as any);
      vi.mocked(storage.getDataMappings).mockResolvedValue([
        { sourceField: 'Name', sourceType: 'string', targetField: 'Name', targetType: 'string' },
      ] as any);

      const req = { params: { id: '1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/jobs/:id/readme'](req, res);
      const body = vi.mocked(res.send).mock.calls[0][0] as string;
      expect(body).toContain('## Source Metadata');
      expect(body).toContain('**Table Name:** Sales');
      expect(body).toContain('**Department:** Finance');
      expect(body).toContain('**Tags:** urgent, q4');
      expect(body).toContain('## Field Mappings');
      expect(body).toContain('| Name | string | Name | string |');
      expect(body).toContain('## Expression Conversions');
      expect(body).toContain('Sum(Sales)');
      expect(body).toContain('**Notes:** Direct map');
    });
  });

  // ── Sprint #15: cover GET /api/jobs/bulk-download (400 empty + happy path streaming a real zip)
  describe('GET /api/jobs/bulk-download', () => {
    it('returns 400 when there are no completed jobs', async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        { id: '1', status: 'pending', outputFilePath: null },
      ] as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/jobs/bulk-download'](req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    });

    it('streams a zip archive of all completed jobs', async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        { id: '1', name: 'A', status: 'completed', outputFilePath: '/tmp/a.pbix', outputFileName: 'a.pbix' },
        { id: '2', name: 'B', status: 'completed', outputFilePath: '/tmp/b.pbix', outputFileName: null },
      ] as any);
      vi.mocked(generatePBIXFile).mockResolvedValue(Buffer.from('PBIX'));

      // Use a real Writable to collect zip bytes — archiver pipes into res
      const { Writable } = await import('stream');
      const chunks: Buffer[] = [];
      const writable = new Writable({
        write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); },
      });
      const res: any = writable;
      res.setHeader = vi.fn();
      res.status = vi.fn().mockReturnValue(res);
      res.json = vi.fn().mockReturnValue(res);

      const req = {} as Request;
      await handlers['GET /api/jobs/bulk-download'](req, res);
      // Give archiver a tick to flush
      await new Promise((r) => setTimeout(r, 50));
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'application/zip');
      const headerCalls = vi.mocked(res.setHeader).mock.calls;
      const dispoCall = headerCalls.find((c: any) => c[0] === 'Content-Disposition');
      expect(dispoCall?.[1]).toMatch(/^attachment; filename="vizshift_exports_\d+\.zip"$/);
      const body = Buffer.concat(chunks);
      expect(body.length).toBeGreaterThan(0);
      // Zip magic bytes
      expect(body.slice(0, 4).toString('hex')).toBe('504b0304');
    });

    it('returns 500 when generatePBIXFile throws inside the stream', async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        { id: '1', name: 'A', status: 'completed', outputFilePath: '/tmp/a.pbix', outputFileName: 'a.pbix' },
      ] as any);
      vi.mocked(generatePBIXFile).mockRejectedValue(new Error('boom'));

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/jobs/bulk-download'](req, res);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Failed to create bulk download' });
    });
  });

  // ── Sprint #15: cover enqueueOrRun branches via /api/upload with a real buffer
  // The earlier upload test uses Buffer.alloc(0), which short-circuits the adapter call.
  describe('enqueueOrRun (via POST /api/upload)', () => {
    let originalWorkerMode: string | undefined;
    beforeEach(() => { originalWorkerMode = process.env.WORKER_MODE; });
    afterEach(() => {
      if (originalWorkerMode === undefined) delete process.env.WORKER_MODE;
      else process.env.WORKER_MODE = originalWorkerMode;
    });

    it('persists the buffer via adapter.putBuffer and updates sourceFilePath (inline mode)', async () => {
      delete process.env.WORKER_MODE; // inline default
      vi.mocked(storage.createConversionJob).mockResolvedValue({ id: 'job-1' } as any);
      vi.mocked(storage.updateConversionJob).mockResolvedValue({} as any);
      vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);

      mockAdapter.putBuffer.mockReset();
      mockAdapter.putBuffer.mockResolvedValue({ uploadURL: '', objectPath: '/objects/uploads/persisted-id' });

      const req = {
        file: { originalname: 'real.qvd', size: 5, buffer: Buffer.from('hello') },
        body: {},
        ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/upload'](req, res);
      expect(mockAdapter.putBuffer).toHaveBeenCalledWith(Buffer.from('hello'));
      expect(storage.updateConversionJob).toHaveBeenCalledWith('job-1', { sourceFilePath: '/objects/uploads/persisted-id' });
    });

    it('marks job failed when adapter.putBuffer rejects under WORKER_MODE=external', async () => {
      process.env.WORKER_MODE = 'external';
      vi.mocked(storage.createConversionJob).mockResolvedValue({ id: 'job-2' } as any);
      vi.mocked(storage.updateConversionJob).mockResolvedValue({} as any);
      vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);

      mockAdapter.putBuffer.mockReset();
      mockAdapter.putBuffer.mockRejectedValue(new Error('bucket offline'));

      const req = {
        file: { originalname: 'real.qvd', size: 5, buffer: Buffer.from('hello') },
        body: {},
        ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/upload'](req, res);
      expect(storage.updateConversionJob).toHaveBeenCalledWith('job-2', expect.objectContaining({
        status: 'failed',
        errorMessage: expect.stringContaining('cannot use external worker mode'),
      }));
      // runConversion must NOT be invoked in external mode
      expect(runConversion).not.toHaveBeenCalled();
    });

    it('skips adapter call entirely when buffer is empty (e.g. retry path)', async () => {
      delete process.env.WORKER_MODE;
      vi.mocked(storage.getConversionJob).mockResolvedValue({
        id: 'job-3', status: 'failed', sourceFileName: 'orig.qvd',
      } as any);
      vi.mocked(storage.updateConversionJob).mockResolvedValue({} as any);
      vi.mocked(storage.createAuditLog).mockResolvedValue({} as any);

      mockAdapter.putBuffer.mockReset();
      mockAdapter.putBuffer.mockResolvedValue({ uploadURL: '', objectPath: '/x' });

      const req = {
        params: { id: 'job-3' },
        ip: '127.0.0.1', socket: { remoteAddress: '127.0.0.1' },
        headers: { 'user-agent': 'test' },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/jobs/:id/retry'](req, res);
      expect(mockAdapter.putBuffer).not.toHaveBeenCalled();
    });
  });
});
