import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

vi.mock('../storage', () => ({
  storage: {
    getDashboardStats: vi.fn(),
    createAuditLog: vi.fn(async () => ({})),
  },
}));

vi.mock('../middleware/auth', () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) => next(),
  requireRole: () => (req: Request, res: Response, next: NextFunction) => next(),
  getEffectiveUser: vi.fn(() => ({ id: 'admin', role: 'admin' })),
}));

vi.mock('../middleware/errorHandler', () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock('../middleware/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('./clientInfo', () => ({
  getClientInfo: vi.fn(() => ({ ipAddress: '127.0.0.1', userAgent: 'test', userId: 'admin', username: 'admin' })),
}));

const { dbPingMock, adapterPingMock, secretMock } = vi.hoisted(() => ({
  dbPingMock: vi.fn(),
  adapterPingMock: vi.fn(),
  secretMock: vi.fn(),
}));

vi.mock('../db', () => ({ ping: dbPingMock }));
vi.mock('../storage-adapter', () => ({
  getStorageAdapter: () => ({ ping: adapterPingMock }),
}));
vi.mock('../services/secrets/provider', () => ({ getSecretSync: secretMock }));
vi.mock('../services/securityPosture', () => ({
  computeSecurityPosture: vi.fn(() => ({ grade: 'A', strict: true })),
}));
vi.mock('../services/openaiClient', () => ({
  isAiConfigured: () => false,
}));

import { storage } from '../storage';
import { registerDiagnosticsRoutes } from './diagnostics';

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.setHeader = vi.fn().mockReturnValue(res);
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
  registerDiagnosticsRoutes(app);
  return routes;
}

describe('GET /api/admin/diagnostics', () => {
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    dbPingMock.mockResolvedValue(undefined);
    adapterPingMock.mockResolvedValue({ ok: true });
    secretMock.mockReturnValue('some-secret-value');
    vi.mocked(storage.getDashboardStats).mockResolvedValue({ totalJobs: 3, processing: 1 } as any);
    handlers = extractHandlers();
  });

  it('returns a downloadable bundle with the expected sections', async () => {
    const req = {} as unknown as Request;
    const res = createMockRes();
    await handlers['GET /api/admin/diagnostics'](req, res);

    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Disposition',
      expect.stringContaining('attachment; filename="vizshift-diagnostics-'),
    );
    const body = vi.mocked(res.json).mock.calls[0][0] as any;
    expect(body.bundle).toBe('vizshift-diagnostics');
    expect(body.app.name).toBe('vizshift');
    expect(body.runtime.node).toBe(process.version);
    expect(body.health.db.ok).toBe(true);
    expect(body.health.storage.ok).toBe(true);
    expect(body.health.ai).toEqual({ configured: false, outboundProxy: 'not_configured' });
    expect(body.queue).toEqual({ totalJobs: 3, processing: 1 });
    expect(body.securityPosture).toEqual({ grade: 'A', strict: true });
  });

  it('reports config presence as set/unset without ever echoing values', async () => {
    const canary = 'super-secret-canary-93cfe1';
    secretMock.mockReturnValue(canary);
    const req = {} as unknown as Request;
    const res = createMockRes();
    await handlers['GET /api/admin/diagnostics'](req, res);

    const body = vi.mocked(res.json).mock.calls[0][0] as any;
    expect(body.config.secrets.SESSION_SECRET).toBe('set');
    expect(JSON.stringify(body)).not.toContain(canary);
  });

  it('degrades to a generic error category when the DB probe fails', async () => {
    dbPingMock.mockRejectedValue(new Error('login failed for host=10.1.2.3:1433'));
    const req = {} as unknown as Request;
    const res = createMockRes();
    await handlers['GET /api/admin/diagnostics'](req, res);

    const body = vi.mocked(res.json).mock.calls[0][0] as any;
    expect(body.health.db.ok).toBe(false);
    expect(body.health.db.error).toBe('probe failed');
    expect(JSON.stringify(body)).not.toContain('10.1.2.3');
  });

  it('still returns a bundle when queue stats are unavailable', async () => {
    vi.mocked(storage.getDashboardStats).mockRejectedValue(new Error('db down'));
    const req = {} as unknown as Request;
    const res = createMockRes();
    await handlers['GET /api/admin/diagnostics'](req, res);

    const body = vi.mocked(res.json).mock.calls[0][0] as any;
    expect(body.queue).toEqual({ error: 'unavailable' });
  });
});
