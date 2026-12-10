import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Request, Response, NextFunction } from 'express';

vi.mock('../storage', () => ({
  storage: {
    getUserByUsername: vi.fn(),
    createUser: vi.fn(),
    bootstrapFirstAdmin: vi.fn(),
    getUsers: vi.fn(),
    // Task #292: sso-providers + login pre-check read the local-login toggle
    // via authSettings → storage.getAppSetting; undefined = default (enabled).
    getAppSetting: vi.fn(async () => undefined),
  },
}));

vi.mock('../middleware/auth', () => ({
  hashPassword: vi.fn(),
  requireAuth: (req: Request, res: Response, next: NextFunction) => next(),
  requireRole: () => (req: Request, res: Response, next: NextFunction) => next(),
  getEffectiveUser: (req: any) => (req.isAuthenticated && req.isAuthenticated() ? req.user : undefined),
  isAuthBypassed: () => false,
}));

vi.mock('../middleware/validate', () => ({
  validate: () => (req: Request, res: Response, next: NextFunction) => next(),
}));

vi.mock('../middleware/errorHandler', () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock('../auth/oidc', () => ({
  isOidcReady: () => Boolean(process.env.OIDC_ISSUER_URL && process.env.OIDC_CLIENT_ID && process.env.OIDC_CLIENT_SECRET && process.env.OIDC_CALLBACK_URL),
}));

vi.mock('../auth/saml', () => ({
  isSamlReady: () => Boolean(process.env.SAML_ENTRY_POINT && process.env.SAML_ISSUER && process.env.SAML_CALLBACK_URL && process.env.SAML_IDP_CERT),
}));

vi.mock('../audit/chain', () => ({
  appendAuditLog: vi.fn().mockResolvedValue(undefined),
}));

let passportAuthenticateCallback: Function | null = null;
vi.mock('passport', () => ({
  default: {
    authenticate: vi.fn((strategy: string, callback: Function) => {
      passportAuthenticateCallback = callback;
      return (req: Request, res: Response, next: NextFunction) => {
        callback(null, false, { message: 'Invalid credentials' });
      };
    }),
  },
}));

import { storage } from '../storage';
import { hashPassword } from '../middleware/auth';
import { appendAuditLog } from '../audit/chain';

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.clearCookie = vi.fn().mockReturnValue(res);
  return res as Response;
}

function getRouteHandlers(router: any) {
  const handlers: Record<string, Function> = {};
  if (router && router.stack) {
    for (const layer of router.stack) {
      if (layer.route) {
        const method = Object.keys(layer.route.methods)[0];
        const path = layer.route.path;
        const key = `${method.toUpperCase()} ${path}`;
        const lastHandler = layer.route.stack[layer.route.stack.length - 1].handle;
        handlers[key] = lastHandler;
      }
    }
  }
  return handlers;
}

describe('Auth Routes', () => {
  let handlers: Record<string, Function>;

  beforeEach(async () => {
    vi.clearAllMocks();
    const mod = await import('./auth');
    handlers = getRouteHandlers(mod.default);
  });

  describe('POST /api/auth/register (removed — Task #279)', () => {
    it('no longer registers a handler for the old self-registration path', () => {
      // Open self-registration was replaced by admin-issued invite links
      // (server/routes/invitations.ts). The route must NOT exist; the global
      // apiAuthGate then 401s any stray request to it (fail-closed).
      expect(handlers['POST /api/auth/register']).toBeUndefined();
    });
  });

  describe('GET /api/auth/bootstrap-status', () => {
    it('reports needsBootstrap true when no users exist', async () => {
      vi.mocked(storage.getUsers).mockResolvedValue([] as any);
      const req = {} as unknown as Request;
      const res = createMockRes();

      const handler = handlers['GET /api/auth/bootstrap-status'];
      expect(handler).toBeDefined();
      await handler(req, res);
      expect(res.json).toHaveBeenCalledWith({ needsBootstrap: true });
    });

    it('reports needsBootstrap false once a user exists', async () => {
      vi.mocked(storage.getUsers).mockResolvedValue([{ id: '1' }] as any);
      const req = {} as unknown as Request;
      const res = createMockRes();

      await handlers['GET /api/auth/bootstrap-status'](req, res);
      expect(res.json).toHaveBeenCalledWith({ needsBootstrap: false });
    });
  });

  describe('POST /api/auth/bootstrap', () => {
    it('creates the first admin, audits it, and logs in', async () => {
      const mockUser = { id: '1', username: 'root', role: 'admin', email: 'a@b.com', department: null };
      vi.mocked(hashPassword).mockResolvedValue('hashedpw');
      vi.mocked(storage.bootstrapFirstAdmin).mockResolvedValue(mockUser as any);

      const req = {
        body: { username: 'root', password: 'password123', email: 'a@b.com' },
        ip: '10.0.0.1',
        get: vi.fn().mockReturnValue('test-agent'),
        login: vi.fn((user: any, cb: Function) => cb(null)),
      } as unknown as Request;
      const res = createMockRes();

      const handler = handlers['POST /api/auth/bootstrap'];
      expect(handler).toBeDefined();
      await handler(req, res);

      expect(hashPassword).toHaveBeenCalledWith('password123');
      expect(storage.bootstrapFirstAdmin).toHaveBeenCalledWith(expect.objectContaining({ role: 'admin', password: 'hashedpw' }));
      expect(appendAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: 'admin_created' }));
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ username: 'root', role: 'admin' }));
    });

    it('refuses (409) when the atomic bootstrap returns null (a user already exists)', async () => {
      // bootstrapFirstAdmin returns null when its in-transaction emptiness
      // check finds an existing user — the fail-closed, race-safe path.
      vi.mocked(hashPassword).mockResolvedValue('hashedpw');
      vi.mocked(storage.bootstrapFirstAdmin).mockResolvedValue(null as any);

      const req = {
        body: { username: 'root', password: 'password123' },
      } as unknown as Request;
      const res = createMockRes();

      await handlers['POST /api/auth/bootstrap'](req, res);
      expect(appendAuditLog).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(409);
    });

    it('still creates the admin even if the audit write fails', async () => {
      const mockUser = { id: '1', username: 'root', role: 'admin', email: null, department: null };
      vi.mocked(hashPassword).mockResolvedValue('hashedpw');
      vi.mocked(storage.bootstrapFirstAdmin).mockResolvedValue(mockUser as any);
      vi.mocked(appendAuditLog).mockRejectedValueOnce(new Error('chain down'));

      const req = {
        body: { username: 'root', password: 'password123' },
        ip: '10.0.0.1',
        get: vi.fn().mockReturnValue('test-agent'),
        login: vi.fn((user: any, cb: Function) => cb(null)),
      } as unknown as Request;
      const res = createMockRes();

      await handlers['POST /api/auth/bootstrap'](req, res);
      expect(storage.bootstrapFirstAdmin).toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('returns 500 if auto-login fails after creation', async () => {
      const mockUser = { id: '1', username: 'root', role: 'admin', email: null, department: null };
      vi.mocked(hashPassword).mockResolvedValue('hashedpw');
      vi.mocked(storage.bootstrapFirstAdmin).mockResolvedValue(mockUser as any);

      const req = {
        body: { username: 'root', password: 'password123' },
        ip: '10.0.0.1',
        get: vi.fn().mockReturnValue('test-agent'),
        login: vi.fn((user: any, cb: Function) => cb(new Error('login error'))),
      } as unknown as Request;
      const res = createMockRes();

      await handlers['POST /api/auth/bootstrap'](req, res);
      expect(res.status).toHaveBeenCalledWith(500);
    });
  });

  describe('POST /api/auth/login', () => {
    it('calls passport.authenticate with local strategy', async () => {
      const handler = handlers['POST /api/auth/login'];
      expect(handler).toBeDefined();

      const req = { body: { username: 'user', password: 'pass' } } as unknown as Request;
      const res = createMockRes();
      const next = vi.fn();

      await handler(req, res, next);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Invalid credentials' });
    });
  });

  describe('POST /api/auth/logout', () => {
    it('logs out successfully', () => {
      const handler = handlers['POST /api/auth/logout'];
      expect(handler).toBeDefined();

      const req = {
        logout: vi.fn((cb: Function) => cb(null)),
        session: {
          destroy: vi.fn((cb: Function) => cb(null)),
        },
      } as unknown as Request;
      const res = createMockRes();
      handler(req, res);
      expect(res.clearCookie).toHaveBeenCalledWith('connect.sid');
      expect(res.json).toHaveBeenCalledWith({ message: 'Logged out successfully' });
    });

    it('still succeeds when req.logout fails (best-effort, cookie always cleared)', () => {
      const handler = handlers['POST /api/auth/logout'];
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const destroy = vi.fn((cb: Function) => cb(null));
      const req = {
        logout: vi.fn((cb: Function) => cb(new Error('fail'))),
        session: { destroy },
      } as unknown as Request;
      const res = createMockRes();
      handler(req, res);
      expect(res.status).not.toHaveBeenCalledWith(500);
      expect(destroy).toHaveBeenCalled();
      expect(res.clearCookie).toHaveBeenCalledWith('connect.sid');
      expect(res.json).toHaveBeenCalledWith({ message: 'Logged out successfully' });
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('still succeeds when session destroy fails (store unreachable) — cookie cleared, failure logged', () => {
      const handler = handlers['POST /api/auth/logout'];
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const req = {
        logout: vi.fn((cb: Function) => cb(null)),
        session: {
          destroy: vi.fn((cb: Function) => cb(new Error('session error'))),
        },
      } as unknown as Request;
      const res = createMockRes();
      handler(req, res);
      expect(res.status).not.toHaveBeenCalledWith(500);
      expect(res.clearCookie).toHaveBeenCalledWith('connect.sid');
      expect(res.json).toHaveBeenCalledWith({ message: 'Logged out successfully' });
      // Honesty: the server-side session persisting until expiry is logged.
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('persists until its expiry'));
      warnSpy.mockRestore();
    });

    it('succeeds when there is no active session (idempotent logout)', () => {
      const handler = handlers['POST /api/auth/logout'];
      const req = {
        logout: vi.fn((cb: Function) => cb(null)),
        // no `session` at all — e.g. store outage prevented session load
      } as unknown as Request;
      const res = createMockRes();
      handler(req, res);
      expect(res.clearCookie).toHaveBeenCalledWith('connect.sid');
      expect(res.json).toHaveBeenCalledWith({ message: 'Logged out successfully' });
    });
  });

  describe('GET /api/auth/sso-providers', () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
      delete process.env.OIDC_ISSUER_URL;
      delete process.env.OIDC_CLIENT_ID;
      delete process.env.OIDC_CLIENT_SECRET;
      delete process.env.OIDC_CALLBACK_URL;
      delete process.env.SAML_ENTRY_POINT;
      delete process.env.SAML_ISSUER;
      delete process.env.SAML_CALLBACK_URL;
      delete process.env.SAML_IDP_CERT;
    });

    afterEach(() => {
      process.env = { ...originalEnv };
    });

    it('reports local-only when no SSO env vars are set', async () => {
      const handler = handlers['GET /api/auth/sso-providers'];
      const res = createMockRes();
      await handler({} as Request, res);
      expect(res.json).toHaveBeenCalledWith({ local: true, oidc: false, saml: false });
    });

    it('reports oidc=false when only OIDC_ISSUER_URL is set (partial config)', async () => {
      process.env.OIDC_ISSUER_URL = 'https://idp.example.com';
      const handler = handlers['GET /api/auth/sso-providers'];
      const res = createMockRes();
      await handler({} as Request, res);
      expect(res.json).toHaveBeenCalledWith({ local: true, oidc: false, saml: false });
    });

    it('reports oidc=true only when ALL required OIDC vars are present', async () => {
      process.env.OIDC_ISSUER_URL = 'https://idp.example.com';
      process.env.OIDC_CLIENT_ID = 'client-1';
      process.env.OIDC_CLIENT_SECRET = 'secret-1';
      process.env.OIDC_CALLBACK_URL = 'https://app.example.com/api/auth/oidc/callback';
      const handler = handlers['GET /api/auth/sso-providers'];
      const res = createMockRes();
      await handler({} as Request, res);
      expect(res.json).toHaveBeenCalledWith({ local: true, oidc: true, saml: false });
    });

    it('reports saml=true only when ALL required SAML vars are present', async () => {
      process.env.SAML_ENTRY_POINT = 'https://idp.example.com/saml';
      process.env.SAML_ISSUER = 'vizshift';
      process.env.SAML_CALLBACK_URL = 'https://app.example.com/api/auth/saml/callback';
      process.env.SAML_IDP_CERT = '-----BEGIN CERT-----abc-----END CERT-----';
      const handler = handlers['GET /api/auth/sso-providers'];
      const res = createMockRes();
      await handler({} as Request, res);
      expect(res.json).toHaveBeenCalledWith({ local: true, oidc: false, saml: true });
    });

    it('reports both when both are fully configured', async () => {
      process.env.OIDC_ISSUER_URL = 'https://idp.example.com';
      process.env.OIDC_CLIENT_ID = 'client-1';
      process.env.OIDC_CLIENT_SECRET = 'secret-1';
      process.env.OIDC_CALLBACK_URL = 'https://app.example.com/api/auth/oidc/callback';
      process.env.SAML_ENTRY_POINT = 'https://idp.example.com/saml';
      process.env.SAML_ISSUER = 'vizshift';
      process.env.SAML_CALLBACK_URL = 'https://app.example.com/api/auth/saml/callback';
      process.env.SAML_IDP_CERT = '-----BEGIN CERT-----abc-----END CERT-----';
      const handler = handlers['GET /api/auth/sso-providers'];
      const res = createMockRes();
      await handler({} as Request, res);
      expect(res.json).toHaveBeenCalledWith({ local: true, oidc: true, saml: true });
    });
  });

  describe('GET /api/auth/me', () => {
    it('returns user when authenticated', () => {
      const handler = handlers['GET /api/auth/me'];
      const user = { id: '1', username: 'admin', role: 'admin', email: 'a@b.com', department: 'IT' };
      const req = {
        isAuthenticated: vi.fn(() => true),
        user,
      } as unknown as Request;
      const res = createMockRes();
      handler(req, res);
      expect(res.json).toHaveBeenCalledWith({
        ...user,
        authBypassed: false,
        sessionPolicy: { idleMs: 30 * 60 * 1000, absoluteMs: 12 * 60 * 60 * 1000 },
        lastSeenAt: null,
        loginAt: null,
      });
    });

    it('returns 401 when not authenticated', () => {
      const handler = handlers['GET /api/auth/me'];
      const req = {
        isAuthenticated: vi.fn(() => false),
        user: undefined,
      } as unknown as Request;
      const res = createMockRes();
      handler(req, res);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Not authenticated' });
    });
  });

  describe('GET /api/auth/users', () => {
    it('returns list of users', async () => {
      const users = [
        { id: '1', username: 'admin', role: 'admin', email: null, department: null, createdAt: new Date() },
      ];
      vi.mocked(storage.getUsers).mockResolvedValue(users as any);

      const handler = handlers['GET /api/auth/users'];
      const req = {} as unknown as Request;
      const res = createMockRes();
      await handler(req, res);
      expect(res.json).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ username: 'admin' }),
        ])
      );
    });
  });
});
