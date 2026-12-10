import { describe, it, expect, vi, beforeEach } from 'vitest';
import { requireAuth, requireRole, requireMinRole, requireSelfOrAdmin, hashPassword, comparePasswords } from './auth';
import type { Request, Response, NextFunction } from 'express';

function createMockReqResNext(overrides: {
  isAuthenticated?: boolean;
  user?: { id: string; username: string; role: string; email: string | null; department: string | null } | null;
} = {}) {
  const req = {
    isAuthenticated: vi.fn(() => overrides.isAuthenticated ?? false),
    user: overrides.user ?? undefined,
  } as unknown as Request;

  const jsonFn = vi.fn();
  const statusFn = vi.fn(() => ({ json: jsonFn }));
  const res = {
    status: statusFn,
    json: jsonFn,
  } as unknown as Response;

  const next = vi.fn() as NextFunction;

  return { req, res, next, statusFn, jsonFn };
}

describe('requireAuth', () => {
  it('calls next() for authenticated requests', () => {
    const { req, res, next } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '1', username: 'admin', role: 'admin', email: null, department: null },
    });
    requireAuth(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('returns 401 for unauthenticated requests', () => {
    const { req, res, next, statusFn, jsonFn } = createMockReqResNext({
      isAuthenticated: false,
    });
    requireAuth(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(401);
    expect(jsonFn).toHaveBeenCalledWith({ error: 'Authentication required' });
  });
});

describe('requireRole', () => {
  it('passes correct roles', () => {
    const middleware = requireRole('admin', 'analyst');
    const { req, res, next } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '1', username: 'admin', role: 'admin', email: null, department: null },
    });
    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('blocks wrong roles with 403', () => {
    const middleware = requireRole('admin');
    const { req, res, next, statusFn, jsonFn } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '1', username: 'viewer', role: 'viewer', email: null, department: null },
    });
    middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(403);
    expect(jsonFn).toHaveBeenCalledWith({ error: 'Insufficient permissions' });
  });

  it('returns 401 if not authenticated', () => {
    const middleware = requireRole('admin');
    const { req, res, next, statusFn, jsonFn } = createMockReqResNext({
      isAuthenticated: false,
    });
    middleware(req, res, next);
    expect(statusFn).toHaveBeenCalledWith(401);
    expect(jsonFn).toHaveBeenCalledWith({ error: 'Authentication required' });
  });

  it('passes analyst role when analyst is allowed', () => {
    const middleware = requireRole('analyst');
    const { req, res, next } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '2', username: 'analyst1', role: 'analyst', email: null, department: null },
    });
    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('blocks viewer when only admin and analyst allowed', () => {
    const middleware = requireRole('admin', 'analyst');
    const { req, res, next, statusFn } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '3', username: 'viewer1', role: 'viewer', email: null, department: null },
    });
    middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(403);
  });
});

describe('requireMinRole', () => {
  it('admin passes when min role is viewer', () => {
    const middleware = requireMinRole('viewer');
    const { req, res, next } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '1', username: 'admin', role: 'admin', email: null, department: null },
    });
    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('admin passes when min role is analyst', () => {
    const middleware = requireMinRole('analyst');
    const { req, res, next } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '1', username: 'admin', role: 'admin', email: null, department: null },
    });
    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('admin passes when min role is admin', () => {
    const middleware = requireMinRole('admin');
    const { req, res, next } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '1', username: 'admin', role: 'admin', email: null, department: null },
    });
    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('analyst passes when min role is viewer', () => {
    const middleware = requireMinRole('viewer');
    const { req, res, next } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '2', username: 'analyst', role: 'analyst', email: null, department: null },
    });
    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('analyst passes when min role is analyst', () => {
    const middleware = requireMinRole('analyst');
    const { req, res, next } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '2', username: 'analyst', role: 'analyst', email: null, department: null },
    });
    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('analyst fails when min role is admin', () => {
    const middleware = requireMinRole('admin');
    const { req, res, next, statusFn } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '2', username: 'analyst', role: 'analyst', email: null, department: null },
    });
    middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(403);
  });

  it('viewer passes when min role is viewer', () => {
    const middleware = requireMinRole('viewer');
    const { req, res, next } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '3', username: 'viewer', role: 'viewer', email: null, department: null },
    });
    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('viewer fails when min role is analyst', () => {
    const middleware = requireMinRole('analyst');
    const { req, res, next, statusFn } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '3', username: 'viewer', role: 'viewer', email: null, department: null },
    });
    middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(403);
  });

  it('viewer fails when min role is admin', () => {
    const middleware = requireMinRole('admin');
    const { req, res, next, statusFn } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: '3', username: 'viewer', role: 'viewer', email: null, department: null },
    });
    middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(403);
  });

  it('returns 401 if not authenticated', () => {
    const middleware = requireMinRole('viewer');
    const { req, res, next, statusFn } = createMockReqResNext({
      isAuthenticated: false,
    });
    middleware(req, res, next);
    expect(statusFn).toHaveBeenCalledWith(401);
  });
});

describe('requireSelfOrAdmin', () => {
  it('allows a user to access their own resource', () => {
    const middleware = requireSelfOrAdmin();
    const { req, res, next } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: 'u1', username: 'analyst1', role: 'analyst', email: null, department: null },
    });
    (req as unknown as { params: Record<string, string> }).params = { userId: 'u1' };
    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it("blocks a non-admin from another user's resource with 403", () => {
    const middleware = requireSelfOrAdmin();
    const { req, res, next, statusFn, jsonFn } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: 'u1', username: 'analyst1', role: 'analyst', email: null, department: null },
    });
    (req as unknown as { params: Record<string, string> }).params = { userId: 'u2' };
    middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(403);
    expect(jsonFn).toHaveBeenCalledWith({ error: 'Insufficient permissions' });
  });

  it("allows an admin to access any user's resource", () => {
    const middleware = requireSelfOrAdmin();
    const { req, res, next } = createMockReqResNext({
      isAuthenticated: true,
      user: { id: 'admin1', username: 'admin', role: 'admin', email: null, department: null },
    });
    (req as unknown as { params: Record<string, string> }).params = { userId: 'someone-else' };
    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('returns 401 when there is no authenticated user', () => {
    const middleware = requireSelfOrAdmin();
    const { req, res, next, statusFn, jsonFn } = createMockReqResNext({
      isAuthenticated: false,
    });
    (req as unknown as { params: Record<string, string> }).params = { userId: 'u1' };
    middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(401);
    expect(jsonFn).toHaveBeenCalledWith({ error: 'Authentication required' });
  });
});

describe('hashPassword and comparePasswords', () => {
  it('hashes and verifies a password correctly', async () => {
    const password = 'mySecretPassword123';
    const hashed = await hashPassword(password);
    expect(hashed).toContain('.');
    const isValid = await comparePasswords(password, hashed);
    expect(isValid).toBe(true);
  });

  it('rejects wrong password', async () => {
    const hashed = await hashPassword('correctPassword');
    const isValid = await comparePasswords('wrongPassword', hashed);
    expect(isValid).toBe(false);
  });

  it('produces different hashes for same password (due to salt)', async () => {
    const hash1 = await hashPassword('samePassword');
    const hash2 = await hashPassword('samePassword');
    expect(hash1).not.toBe(hash2);
  });
});
