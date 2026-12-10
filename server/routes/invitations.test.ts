/**
 * Task #279 — unit tests for the invite-link routes.
 *
 * Hermetic: storage / auth middleware / audit chain are mocked, mirroring
 * auth.test.ts. The atomic-accept concurrency guarantee itself lives in the
 * storage layer (transaction + applock) — here we verify the ROUTE contract:
 * status mapping, minimal public disclosure, token handling (hash only,
 * raw token returned exactly once), and audit emission.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'crypto';
import type { Request, Response, NextFunction } from 'express';

vi.mock('../storage', () => ({
  storage: {
    createUserInvitation: vi.fn(),
    getUserInvitations: vi.fn(),
    getUserInvitation: vi.fn(),
    getUserInvitationByTokenHash: vi.fn(),
    revokeUserInvitation: vi.fn(),
    acceptUserInvitation: vi.fn(),
  },
}));

vi.mock('../middleware/auth', () => ({
  hashPassword: vi.fn().mockResolvedValue('scrypt-hashed'),
  requireAuth: (req: Request, res: Response, next: NextFunction) => next(),
  requireRole: () => (req: Request, res: Response, next: NextFunction) => next(),
}));

vi.mock('../middleware/validate', () => ({
  validate: () => (req: Request, res: Response, next: NextFunction) => next(),
}));

vi.mock('../middleware/errorHandler', () => ({
  asyncHandler: (fn: Function) => fn,
}));

vi.mock('../audit/chain', () => ({
  appendAuditLog: vi.fn().mockResolvedValue('hash'),
}));

vi.mock('./clientInfo', () => ({
  getClientInfo: () => ({ ipAddress: '127.0.0.1', userAgent: 'vitest' }),
}));

import { storage } from '../storage';
import { appendAuditLog } from '../audit/chain';
import { registerInvitationRoutes } from './invitations';

function sha256Hex(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

// 64-hex raw token (matches the shape the create endpoint mints).
const RAW_TOKEN = 'a'.repeat(64);
const TOKEN_HASH = sha256Hex(RAW_TOKEN);

function captureHandlers() {
  const handlers: Record<string, Function> = {};
  const app: any = {};
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    app[method] = (path: string, ...fns: Function[]) => {
      handlers[`${method.toUpperCase()} ${path}`] = fns[fns.length - 1];
    };
  }
  registerInvitationRoutes(app);
  return handlers;
}

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res as Response & { status: any; json: any };
}

function makeReq(overrides: Record<string, unknown> = {}): Request {
  return {
    params: {},
    body: {},
    protocol: 'https',
    get: vi.fn().mockReturnValue('vizshift.example.com'),
    user: { id: 'admin-1', username: 'admin' },
    login: vi.fn((user: any, cb: Function) => cb(null)),
    ...overrides,
  } as unknown as Request;
}

const pendingInvite = {
  id: 'inv-1',
  tokenHash: TOKEN_HASH,
  role: 'analyst' as const,
  email: 'a@b.com',
  department: 'BI',
  invitedByUserId: 'admin-1',
  invitedByUsername: 'admin',
  createdAt: new Date('2026-07-01T00:00:00Z'),
  expiresAt: new Date(Date.now() + 86_400_000),
  acceptedAt: null,
  acceptedByUserId: null,
  revokedAt: null,
  status: 'pending' as const,
};

let handlers: Record<string, Function>;
beforeEach(() => {
  vi.clearAllMocks();
  handlers = captureHandlers();
});

describe('POST /api/admin/invitations', () => {
  it('creates an invite, stores only the hash, returns the URL once', async () => {
    vi.mocked(storage.createUserInvitation).mockImplementation(async (i: any) => ({
      ...pendingInvite,
      tokenHash: i.tokenHash,
    }));

    const req = makeReq({ body: { role: 'analyst', email: 'a@b.com', department: 'BI' } });
    const res = createMockRes();
    await handlers['POST /api/admin/invitations'](req, res);

    expect(res.status).toHaveBeenCalledWith(201);
    const payload = res.json.mock.calls[0][0];
    // Raw token: 64 hex chars in the URL, and its SHA-256 is what was stored.
    const m = /\/invite\/([a-f0-9]{64})$/.exec(payload.inviteUrl);
    expect(m).not.toBeNull();
    const stored = vi.mocked(storage.createUserInvitation).mock.calls[0][0];
    expect(stored.tokenHash).toBe(sha256Hex(m![1]));
    // The raw token is NEVER in the persisted record and never equal to hash.
    expect(stored.tokenHash).not.toBe(m![1]);
    // 7-day expiry (± slack).
    const ttlMs = new Date(stored.expiresAt).getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(6.9 * 86_400_000);
    expect(ttlMs).toBeLessThan(7.1 * 86_400_000);
    // Audited.
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'user_invited' }),
    );
    // Response never echoes the token hash.
    expect(payload.tokenHash).toBeUndefined();
  });
});

describe('GET /api/admin/invitations', () => {
  it('lists invites without token hashes', async () => {
    vi.mocked(storage.getUserInvitations).mockResolvedValue([pendingInvite] as any);
    const res = createMockRes();
    await handlers['GET /api/admin/invitations'](makeReq(), res);
    const list = res.json.mock.calls[0][0];
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe('inv-1');
    expect(list[0].tokenHash).toBeUndefined();
  });
});

describe('POST /api/admin/invitations/:id/revoke', () => {
  it('revokes a pending invite and audits', async () => {
    vi.mocked(storage.getUserInvitation).mockResolvedValue(pendingInvite as any);
    vi.mocked(storage.revokeUserInvitation).mockResolvedValue({
      ...pendingInvite,
      revokedAt: new Date(),
      status: 'revoked',
    } as any);
    const res = createMockRes();
    await handlers['POST /api/admin/invitations/:id/revoke'](
      makeReq({ params: { id: 'inv-1' } }),
      res,
    );
    expect(storage.revokeUserInvitation).toHaveBeenCalledWith('inv-1');
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'user_invite_revoked' }),
    );
    expect(res.json.mock.calls[0][0].status).toBe('revoked');
  });

  it('404s for a missing invite and 409s for a non-pending one', async () => {
    vi.mocked(storage.getUserInvitation).mockResolvedValue(undefined);
    let res = createMockRes();
    await handlers['POST /api/admin/invitations/:id/revoke'](
      makeReq({ params: { id: 'nope' } }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(404);

    vi.mocked(storage.getUserInvitation).mockResolvedValue({
      ...pendingInvite,
      status: 'accepted',
    } as any);
    res = createMockRes();
    await handlers['POST /api/admin/invitations/:id/revoke'](
      makeReq({ params: { id: 'inv-1' } }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(409);
    expect(storage.revokeUserInvitation).not.toHaveBeenCalled();
  });
});

describe('GET /api/invitations/:token/status', () => {
  it('returns minimal fields for a valid pending token', async () => {
    vi.mocked(storage.getUserInvitationByTokenHash).mockResolvedValue(pendingInvite as any);
    const res = createMockRes();
    await handlers['GET /api/invitations/:token/status'](
      makeReq({ params: { token: RAW_TOKEN } }),
      res,
    );
    expect(storage.getUserInvitationByTokenHash).toHaveBeenCalledWith(TOKEN_HASH);
    const body = res.json.mock.calls[0][0];
    expect(body.status).toBe('pending');
    expect(body.role).toBe('analyst');
    // Never disclose the inviter or internal ids.
    expect(body.invitedByUsername).toBeUndefined();
    expect(body.id).toBeUndefined();
    expect(body.tokenHash).toBeUndefined();
  });

  it('404s for malformed and unknown tokens identically', async () => {
    let res = createMockRes();
    await handlers['GET /api/invitations/:token/status'](
      makeReq({ params: { token: 'not-hex!' } }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(404);
    // Malformed tokens never touch the DB.
    expect(storage.getUserInvitationByTokenHash).not.toHaveBeenCalled();

    vi.mocked(storage.getUserInvitationByTokenHash).mockResolvedValue(undefined);
    res = createMockRes();
    await handlers['GET /api/invitations/:token/status'](
      makeReq({ params: { token: RAW_TOKEN } }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(404);
  });
});

describe('POST /api/invitations/:token/accept', () => {
  const newUser = {
    id: 'u-2',
    username: 'newbie',
    password: 'scrypt-hashed',
    role: 'analyst',
    email: 'a@b.com',
    department: 'BI',
    departmentAllowlist: null,
    dataClassAllowlist: null,
    scopeOverridden: false,
    createdAt: new Date(),
  };

  it('accepts a pending invite, creates the user, logs them in, audits', async () => {
    vi.mocked(storage.getUserInvitationByTokenHash).mockResolvedValue(pendingInvite as any);
    vi.mocked(storage.acceptUserInvitation).mockResolvedValue({ ok: true, user: newUser } as any);

    const req = makeReq({
      params: { token: RAW_TOKEN },
      body: { username: 'newbie', password: 'password123' },
    });
    const res = createMockRes();
    await handlers['POST /api/invitations/:token/accept'](req, res);

    expect(storage.acceptUserInvitation).toHaveBeenCalledWith({
      tokenHash: TOKEN_HASH,
      username: 'newbie',
      hashedPassword: 'scrypt-hashed',
    });
    expect((req as any).login).toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
    // Response omits password + token material.
    const body = res.json.mock.calls[0][0];
    expect(body.password).toBeUndefined();
    expect(body.username).toBe('newbie');
    expect(appendAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'user_invite_accepted', userId: 'u-2' }),
    );
  });

  it('410s for expired/revoked/accepted invites', async () => {
    for (const status of ['expired', 'revoked', 'accepted'] as const) {
      vi.mocked(storage.getUserInvitationByTokenHash).mockResolvedValue({
        ...pendingInvite,
        status,
      } as any);
      const res = createMockRes();
      await handlers['POST /api/invitations/:token/accept'](
        makeReq({ params: { token: RAW_TOKEN }, body: { username: 'x', password: 'password123' } }),
        res,
      );
      expect(res.status).toHaveBeenCalledWith(410);
      expect(storage.acceptUserInvitation).not.toHaveBeenCalled();
    }
  });

  it('maps atomic-accept race outcomes (username_taken → 409, revoked → 410)', async () => {
    vi.mocked(storage.getUserInvitationByTokenHash).mockResolvedValue(pendingInvite as any);

    vi.mocked(storage.acceptUserInvitation).mockResolvedValue({
      ok: false,
      reason: 'username_taken',
    } as any);
    let res = createMockRes();
    await handlers['POST /api/invitations/:token/accept'](
      makeReq({ params: { token: RAW_TOKEN }, body: { username: 'taken', password: 'password123' } }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(409);

    // Invite was revoked between the advisory pre-check and the atomic accept.
    vi.mocked(storage.acceptUserInvitation).mockResolvedValue({
      ok: false,
      reason: 'revoked',
    } as any);
    res = createMockRes();
    await handlers['POST /api/invitations/:token/accept'](
      makeReq({ params: { token: RAW_TOKEN }, body: { username: 'x', password: 'password123' } }),
      res,
    );
    expect(res.status).toHaveBeenCalledWith(410);
  });
});
