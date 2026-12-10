import { describe, it, expect, vi, beforeEach } from 'vitest';
import express, { type Request, type Response, type NextFunction, type Express } from 'express';
import request from 'supertest';
import { csrfProtection } from '../middleware/csrf';

const analyzeGate = vi.hoisted(() => ({ authenticated: true }));

vi.mock('../storage', () => ({
  storage: {
    getDashboardStats: vi.fn(),
    getConversionJobs: vi.fn(),
    getDataSources: vi.fn(),
    getExpressions: vi.fn(),
    getAuditLogs: vi.fn(),
    getMigrationPhases: vi.fn(),
    getRiskScores: vi.fn(),
    getRoiSummary: vi.fn(),
    getAdoptionSummary: vi.fn(),
    getRegressionTests: vi.fn(),
    getChatWizards: vi.fn(),
    getChatWizard: vi.fn(),
    createChatWizard: vi.fn(),
    updateChatWizard: vi.fn(),
    getChatConversations: vi.fn(),
    getChatConversation: vi.fn(),
    createChatConversation: vi.fn(),
    updateChatConversation: vi.fn(),
    deleteChatConversation: vi.fn(),
    getChatMessages: vi.fn(),
    getChatMessage: vi.fn(),
    createChatMessage: vi.fn(),
    updateChatMessageFeedback: vi.fn(),
    getSmartAlerts: vi.fn(),
    createSmartAlert: vi.fn(),
    acknowledgeSmartAlert: vi.fn(),
    resolveSmartAlert: vi.fn(),
    dismissSmartAlert: vi.fn(),
    getSmartAlertByJobId: vi.fn(),
    getSharedConversation: vi.fn(),
    getSharedConversationById: vi.fn(),
    getSharedConversationsForConversation: vi.fn(),
    deleteSharedConversation: vi.fn(),
    createSharedConversation: vi.fn(),
    incrementSharedConversationAccess: vi.fn(),
    updateConversionJob: vi.fn(),
    retryFailedConversionJob: vi.fn(),
  },
}));

vi.mock('../middleware/auth', () => ({
  requireAuth: (req: Request, res: Response, next: NextFunction) =>
    analyzeGate.authenticated ? next() : res.status(401).json({ error: 'Authentication required' }),
  getEffectiveUser: vi.fn(),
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

// The audit chain is mocked so unit tests never touch a real database — the
// ownership/moderation tests below only assert WHAT lands on the chain. The
// sqlite integration suite (aiChat.ownership.integration.test.ts) proves the
// real end-to-end chain write.
vi.mock('../audit/chain', () => ({
  appendAuditLog: vi.fn().mockResolvedValue('mock-row-hash'),
}));

const { mockCreate, aiConfigured } = vi.hoisted(() => ({
  mockCreate: vi.fn(),
  aiConfigured: { value: true },
}));
vi.mock('openai', () => {
  class MockOpenAI {
    chat = {
      completions: {
        create: mockCreate,
      },
    };
  }
  return { default: MockOpenAI };
});
vi.mock('../services/openaiClient', () => ({
  getOpenAi: () => ({ chat: { completions: { create: mockCreate } } }),
  isAiConfigured: () => aiConfigured.value,
  runChatCompletion: async (params: any) => {
    const resp = await mockCreate({ ...params, stream: false });
    return resp?.choices?.[0]?.message?.content ?? '';
  },
  runChatCompletionStream: async (params: any) => {
    return mockCreate({ ...params, stream: true });
  },
}));

import { storage } from '../storage';
import { getEffectiveUser } from '../middleware/auth';
import { appendAuditLog } from '../audit/chain';
import { insertChatConversationSchema } from '@shared/schema';
import { registerAiChatRoutes } from './aiChat';

function analyzeApp() {
  const app = express();
  app.use(csrfProtection);
  const onlyAnalyze = {
    post: (path: string, ...handlers: any[]) => {
      if (path === '/api/analyze-file') app.post(path, ...handlers);
    },
    get: () => {}, put: () => {}, patch: () => {}, delete: () => {},
  } as unknown as Express;
  registerAiChatRoutes(onlyAnalyze);
  app.use((err: Error & { code?: string }, _req: Request, res: Response, _next: NextFunction) =>
    res.status(500).json({ error: err.message, code: err.code }));
  return app;
}

function createMockRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.send = vi.fn().mockReturnValue(res);
  res.setHeader = vi.fn().mockReturnValue(res);
  res.write = vi.fn().mockReturnValue(true);
  res.end = vi.fn();
  res.headersSent = false;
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
  registerAiChatRoutes(app);
  return routes;
}

describe('AI Chat Routes', () => {
  let handlers: Record<string, Function>;

  beforeEach(() => {
    vi.clearAllMocks();
    analyzeGate.authenticated = true;
    // Default the effective user to an admin so the pre-existing handler tests
    // (which don't care about ownership) keep their prior behavior. Ownership /
    // scoping tests override this per-test.
    vi.mocked(getEffectiveUser).mockReturnValue({ id: 'test-user', role: 'admin' } as any);
    handlers = extractHandlers();
  });

  describe('POST /api/ai/chat', () => {
    it('returns 400 when no message provided', async () => {
      const req = { body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/ai/chat'](req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'Message is required' });
    });

    it('returns 503 AI_NOT_CONFIGURED when no OpenAI key is set', async () => {
      aiConfigured.value = false;
      try {
        const req = { body: { message: 'hi' } } as unknown as Request;
        const res = createMockRes();
        await handlers['POST /api/ai/chat'](req, res);
        expect(res.status).toHaveBeenCalledWith(503);
        expect(res.json).toHaveBeenCalledWith(
          expect.objectContaining({ code: 'AI_NOT_CONFIGURED' }),
        );
      } finally {
        aiConfigured.value = true;
      }
    });
  });

  describe('GET /api/chat/wizards', () => {
    it('returns the caller\'s own wizards by default', async () => {
      const wizards = [{ id: 'w1' }];
      vi.mocked(storage.getChatWizards).mockResolvedValue(wizards as any);

      const req = { query: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/wizards'](req, res);
      expect(storage.getChatWizards).toHaveBeenCalledWith('test-user');
      expect(res.json).toHaveBeenCalledWith(wizards);
      expect(appendAuditLog).not.toHaveBeenCalled();
    });

    it('forces a non-admin list to the caller\'s own userId, ignoring ?userId= (Task #533)', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'u1', role: 'analyst' } as any);
      vi.mocked(storage.getChatWizards).mockResolvedValue([] as any);
      const req = { query: { userId: 'someone-else' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/wizards'](req, res);
      expect(storage.getChatWizards).toHaveBeenCalledWith('u1');
      expect(appendAuditLog).not.toHaveBeenCalled();
    });

    it('audits an admin explicitly listing another user\'s wizards', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'admin1', role: 'admin' } as any);
      vi.mocked(storage.getChatWizards).mockResolvedValue([{ id: 'w1' }] as any);
      const req = { query: { userId: 'u2' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/wizards'](req, res);
      expect(storage.getChatWizards).toHaveBeenCalledWith('u2');
      expect(appendAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'file_downloaded',
          userId: 'admin1',
          details: expect.objectContaining({
            op: 'chat_admin_list',
            surface: 'wizard_list',
            requestedUserId: 'u2',
            count: 1,
          }),
        }),
      );
    });
  });

  describe('GET /api/chat/wizards/:id', () => {
    it('returns the caller\'s own wizard, unaudited', async () => {
      const wizard = { id: 'w1', userId: 'test-user', wizardType: 'upload-workflow' };
      vi.mocked(storage.getChatWizard).mockResolvedValue(wizard as any);

      const req = { params: { id: 'w1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/wizards/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(wizard);
      expect(appendAuditLog).not.toHaveBeenCalled();
    });

    it('returns 404 for missing wizard', async () => {
      vi.mocked(storage.getChatWizard).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/wizards/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('404s a non-admin reading another user\'s wizard (Task #533)', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'u1', role: 'analyst' } as any);
      vi.mocked(storage.getChatWizard).mockResolvedValue({ id: 'w1', userId: 'u2' } as any);
      const req = { params: { id: 'w1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/wizards/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(appendAuditLog).not.toHaveBeenCalled();
    });

    it('audits an admin reading another user\'s wizard', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'admin1', role: 'admin' } as any);
      const wizard = { id: 'w1', userId: 'u2' };
      vi.mocked(storage.getChatWizard).mockResolvedValue(wizard as any);
      const req = { params: { id: 'w1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/wizards/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(wizard);
      expect(appendAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'file_downloaded',
          userId: 'admin1',
          details: expect.objectContaining({
            op: 'chat_admin_read',
            surface: 'wizard_get',
            wizardId: 'w1',
            ownerUserId: 'u2',
          }),
        }),
      );
    });
  });

  describe('POST /api/chat/wizards', () => {
    it('creates a wizard owned by the session user — never a client-supplied owner (Task #533)', async () => {
      const wizard = { id: 'w1' };
      vi.mocked(storage.createChatWizard).mockResolvedValue(wizard as any);

      // A userId here can only appear when the real validate middleware is
      // bypassed (it rejects the key outright); the handler must still pin
      // the owner to the session user.
      const req = { body: { wizardType: 'upload-workflow', totalSteps: 5, userId: 'attacker' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/wizards'](req, res);
      expect(storage.createChatWizard).toHaveBeenCalledWith(
        expect.objectContaining({ wizardType: 'upload-workflow', userId: 'test-user' }),
      );
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('404s a wizard linked to another user\'s conversation without creating it', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'u2' } as any);
      const req = { body: { wizardType: 'upload-workflow', totalSteps: 5, conversationId: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/wizards'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.createChatWizard).not.toHaveBeenCalled();
    });
  });

  describe('PATCH /api/chat/wizards/:id', () => {
    it('updates the caller\'s own wizard with a storage-level owner assertion', async () => {
      vi.mocked(storage.getChatWizard).mockResolvedValue({ id: 'w1', userId: 'test-user' } as any);
      const wizard = { id: 'w1', currentStep: 2 };
      vi.mocked(storage.updateChatWizard).mockResolvedValue(wizard as any);

      const req = { params: { id: 'w1' }, body: { currentStep: 2 } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/chat/wizards/:id'](req, res);
      expect(storage.updateChatWizard).toHaveBeenCalledWith(
        'w1',
        { currentStep: 2 },
        { expectOwnerUserId: 'test-user' },
      );
      expect(res.json).toHaveBeenCalledWith(wizard);
    });

    it('strips a userId that bypassed validation before it reaches storage', async () => {
      vi.mocked(storage.getChatWizard).mockResolvedValue({ id: 'w1', userId: 'test-user' } as any);
      vi.mocked(storage.updateChatWizard).mockResolvedValue({ id: 'w1' } as any);

      const req = { params: { id: 'w1' }, body: { currentStep: 3, userId: 'attacker' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/chat/wizards/:id'](req, res);
      expect(storage.updateChatWizard).toHaveBeenCalledWith(
        'w1',
        { currentStep: 3 },
        { expectOwnerUserId: 'test-user' },
      );
    });

    it('returns 404 for missing wizard', async () => {
      vi.mocked(storage.getChatWizard).mockResolvedValue(undefined);

      const req = { params: { id: '999' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/chat/wizards/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.updateChatWizard).not.toHaveBeenCalled();
    });

    it('404s a non-admin updating another user\'s wizard — nothing written, nothing audited', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'u1', role: 'analyst' } as any);
      vi.mocked(storage.getChatWizard).mockResolvedValue({ id: 'w1', userId: 'u2' } as any);
      const req = { params: { id: 'w1' }, body: { currentStep: 2 } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/chat/wizards/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.updateChatWizard).not.toHaveBeenCalled();
      expect(appendAuditLog).not.toHaveBeenCalled();
    });

    it('refuses an admin updating another user\'s wizard with 403 and audits the denial', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'admin1', role: 'admin' } as any);
      vi.mocked(storage.getChatWizard).mockResolvedValue({ id: 'w1', userId: 'u2' } as any);
      const req = { params: { id: 'w1' }, body: { currentStep: 2 } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/chat/wizards/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'CHAT_ADMIN_WRITE_BLOCKED' }),
      );
      expect(storage.updateChatWizard).not.toHaveBeenCalled();
      expect(appendAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'abac_scope_denied',
          userId: 'admin1',
          details: expect.objectContaining({
            op: 'chat_admin_write_denied',
            surface: 'wizard_update',
            wizardId: 'w1',
            ownerUserId: 'u2',
          }),
        }),
      );
    });
  });

  describe('GET /api/chat/wizard-templates', () => {
    it('returns templates', async () => {
      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/wizard-templates'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.arrayContaining([
        expect.objectContaining({ id: 'upload-workflow' }),
      ]));
    });
  });

  describe('GET /api/best-practices', () => {
    it('returns best practices', async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([]);
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 0, completedJobs: 0, failedJobs: 0, pendingJobs: 0, successRate: 0,
      } as any);

      const req = { query: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/best-practices'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        practices: expect.any(Array),
      }));
    });
  });

  describe('POST /api/analyze-file', () => {
    it('parses a real multipart Qlik file and returns its size-based analysis', async () => {
      const bytes = Buffer.from('small qlik file');
      const res = await request(analyzeApp()).post('/api/analyze-file')
        .set('X-Requested-With', 'XMLHttpRequest')
        .attach('file', bytes, 'source.QVW');
      expect(res.status).toBe(200);
      expect(res.body.fileName).toBe('source.QVW');
      expect(res.body.metrics).toContainEqual({ label: 'File Size', value: '0 KB' });
      expect(res.body.complexityScore).toBe(60);
    });

    it('rejects malformed, unexpected-field, and non-Qlik multipart bodies', async () => {
      const app = analyzeApp();
      const bad = await request(app).post('/api/analyze-file')
        .set('X-Requested-With', 'XMLHttpRequest')
        .set('Content-Type', 'multipart/form-data; boundary=truncated')
        .send('--truncated\r\nContent-Disposition: form-data; name="file"; filename="a.qvd"\r\n\r\npartial');
      expect(bad.status).toBe(500);
      const extra = await request(app).post('/api/analyze-file')
        .set('X-Requested-With', 'XMLHttpRequest')
        .attach('wrong', Buffer.from('x'), 'a.qvd');
      expect(extra.body.code).toBe('LIMIT_UNEXPECTED_FILE');
      const wrongType = await request(app).post('/api/analyze-file')
        .set('X-Requested-With', 'XMLHttpRequest')
        .attach('file', Buffer.from('x'), 'a.txt');
      expect(wrongType.body.error).toMatch(/Only Qlik files/);
      expect((await request(app).post('/api/analyze-file')
        .set('X-Requested-With', 'XMLHttpRequest')
        .attach('file', Buffer.from('healthy'), 'ok.qvd')).status).toBe(200);
    });

    it('preserves auth and CSRF checks ahead of multipart parsing', async () => {
      const broken = (csrf: boolean) => {
        const req = request(analyzeApp()).post('/api/analyze-file')
          .set('Content-Type', 'multipart/form-data; boundary=truncated');
        if (csrf) req.set('X-Requested-With', 'XMLHttpRequest');
        return req.send('--truncated\r\nbroken');
      };
      analyzeGate.authenticated = false;
      expect((await broken(true)).status).toBe(401);
      analyzeGate.authenticated = true;
      expect((await broken(false)).status).toBe(403);
    });

    it('returns 400 when no file uploaded', async () => {
      const req = { file: undefined } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/analyze-file'](req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    });

    it('analyzes an uploaded file', async () => {
      const req = {
        file: { originalname: 'test.qvd', size: 1024 * 1024 },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/analyze-file'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        fileName: 'test.qvd',
        complexityScore: expect.any(Number),
        complexityLevel: expect.any(String),
      }));
    });
  });

  describe('GET /api/chat/conversations', () => {
    it('returns conversations', async () => {
      const convos = [{ id: 'c1' }];
      vi.mocked(storage.getChatConversations).mockResolvedValue(convos as any);

      const req = { query: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations'](req, res);
      expect(res.json).toHaveBeenCalledWith(convos);
    });
  });

  describe('GET /api/chat/conversations/:id', () => {
    it('returns 404 for missing conversation', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue(undefined);

      const req = { params: { id: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('POST /api/chat/conversations', () => {
    it('creates a conversation', async () => {
      const convo = { id: 'c1' };
      vi.mocked(storage.createChatConversation).mockResolvedValue(convo as any);

      const req = { body: { title: 'New Chat' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/conversations'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });
  });

  describe('DELETE /api/chat/conversations/:id', () => {
    it('deletes a conversation', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'test-user' } as any);
      vi.mocked(storage.deleteChatConversation).mockResolvedValue();

      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/chat/conversations/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
    });
  });

  describe('chat conversation ownership scoping (Task #244 / G1)', () => {
    it('forces a non-admin list to the caller\'s own userId, ignoring ?userId=', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'u1', role: 'analyst' } as any);
      vi.mocked(storage.getChatConversations).mockResolvedValue([] as any);
      const req = { query: { userId: 'someone-else' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations'](req, res);
      expect(storage.getChatConversations).toHaveBeenCalledWith('u1');
    });

    it('pins an admin list with no ?userId= to the admin\'s OWN conversations (Task #246)', async () => {
      // Ambient all-users listing is gone: the chat widget polls this
      // endpoint, so an implicit cross-user read would be invisible and
      // unaudited. Cross-user listing now requires an explicit ?userId=.
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'admin1', role: 'admin' } as any);
      vi.mocked(storage.getChatConversations).mockResolvedValue([] as any);
      const req = { query: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations'](req, res);
      expect(storage.getChatConversations).toHaveBeenCalledWith('admin1');
      expect(appendAuditLog).not.toHaveBeenCalled();
    });

    it('audits an admin explicitly listing another user\'s conversations', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'admin1', role: 'admin' } as any);
      vi.mocked(storage.getChatConversations).mockResolvedValue([{ id: 'c1' }] as any);
      const req = { query: { userId: 'u2' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations'](req, res);
      expect(storage.getChatConversations).toHaveBeenCalledWith('u2');
      expect(appendAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'file_downloaded',
          userId: 'admin1',
          details: expect.objectContaining({
            op: 'chat_admin_list',
            requestedUserId: 'u2',
            count: 1,
          }),
        }),
      );
    });

    it('does not audit an admin explicitly listing their own conversations', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'admin1', role: 'admin' } as any);
      vi.mocked(storage.getChatConversations).mockResolvedValue([] as any);
      const req = { query: { userId: 'admin1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations'](req, res);
      expect(storage.getChatConversations).toHaveBeenCalledWith('admin1');
      expect(appendAuditLog).not.toHaveBeenCalled();
    });

    it('404s a non-admin reading another user\'s conversation', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'u1', role: 'analyst' } as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'u2' } as any);
      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('returns a non-admin\'s own conversation', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'u1', role: 'analyst' } as any);
      const convo = { id: 'c1', userId: 'u1' };
      vi.mocked(storage.getChatConversation).mockResolvedValue(convo as any);
      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(convo);
    });

    it('404s a non-admin reading another user\'s messages without touching getChatMessages', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'u1', role: 'analyst' } as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'u2' } as any);
      const req = { params: { conversationId: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations/:conversationId/messages'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.getChatMessages).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/smart-alerts', () => {
    it('returns smart alerts', async () => {
      const alerts = [{ id: 'a1' }];
      vi.mocked(storage.getSmartAlerts).mockResolvedValue(alerts as any);

      const req = { query: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/smart-alerts'](req, res);
      expect(res.json).toHaveBeenCalledWith(alerts);
    });
  });

  describe('GET /api/smart-alerts/active-count', () => {
    it('returns active alert count', async () => {
      vi.mocked(storage.getSmartAlerts).mockResolvedValue([{ id: 'a1' }, { id: 'a2' }] as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/smart-alerts/active-count'](req, res);
      expect(res.json).toHaveBeenCalledWith({ count: 2 });
    });
  });

  describe('POST /api/chat/actions/retry-job', () => {
    it('retries a job', async () => {
      vi.mocked(storage.retryFailedConversionJob).mockResolvedValue({} as any);

      const req = { body: { jobId: 'j1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/actions/retry-job'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });

    it('returns 400 when no jobId', async () => {
      const req = { body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/actions/retry-job'](req, res);
      expect(res.status).toHaveBeenCalledWith(400);
    });
  });

  describe('POST /api/chat/actions/retry-all-failed', () => {
    it('retries all failed jobs', async () => {
      const jobs = [
        { id: '1', status: 'failed' },
        { id: '2', status: 'completed' },
      ];
      vi.mocked(storage.getConversionJobs).mockResolvedValue(jobs as any);
      vi.mocked(storage.retryFailedConversionJob).mockResolvedValue({} as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/actions/retry-all-failed'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });
  });

  describe('POST /api/chat/share', () => {
    it('shares a conversation', async () => {
      const convo = { id: 'c1' };
      vi.mocked(storage.getChatConversation).mockResolvedValue(convo as any);
      vi.mocked(storage.createSharedConversation).mockResolvedValue({ id: 'sh1', shareToken: 'token' } as any);

      const req = { body: { conversationId: 'c1', expiresInDays: 7, allowAnonymous: false } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/share'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('returns 404 for missing conversation', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue(undefined);

      const req = { body: { conversationId: '999' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/share'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });
  });

  describe('GET /api/chat/shared/:token', () => {
    it('returns 404 for missing shared conversation', async () => {
      vi.mocked(storage.getSharedConversation).mockResolvedValue(undefined);

      const req = { params: { token: 'bad-token' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/shared/:token'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('returns 410 for expired shared conversation', async () => {
      vi.mocked(storage.getSharedConversation).mockResolvedValue({
        id: 'sh1',
        expiresAt: new Date(Date.now() - 86400000),
      } as any);

      const req = { params: { token: 'old-token' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/shared/:token'](req, res);
      expect(res.status).toHaveBeenCalledWith(410);
    });
  });

  describe('GET /api/chat/insights/predictions', () => {
    it('returns predictions', async () => {
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 5, completedJobs: 3, failedJobs: 0, pendingJobs: 2, successRate: 100,
      } as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        { id: '1', status: 'completed', completedAt: new Date().toISOString(), createdAt: new Date(Date.now() - 3600000).toISOString() },
      ] as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/insights/predictions'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        estimatedCompletionDate: expect.any(String),
        confidenceLevel: expect.any(String),
      }));
    });

    it('returns predictions with no completed jobs (default avg = 2)', async () => {
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 0, completedJobs: 0, failedJobs: 0, pendingJobs: 0, successRate: 0,
      } as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue([] as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/insights/predictions'](req, res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        avgCompletionTimeHours: 2,
        confidenceLevel: 'low',
        riskFactors: [],
      }));
    });

    it('flags high failure rate as a risk factor', async () => {
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 10, completedJobs: 3, failedJobs: 5, pendingJobs: 2, successRate: 30,
      } as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue([] as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/insights/predictions'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.riskFactors).toContain('High failure rate detected');
    });
  });

  // ── Sprint #15 turn 5: AI chat streaming + error branches
  describe('POST /api/ai/chat (streaming)', () => {
    function setupPlatformContext() {
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 1, completedJobs: 1, failedJobs: 0, pendingJobs: 0, successRate: 100,
      } as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue([] as any);
      vi.mocked(storage.getDataSources).mockResolvedValue([] as any);
      vi.mocked(storage.getExpressions).mockResolvedValue([] as any);
      vi.mocked(storage.getAuditLogs).mockResolvedValue([] as any);
      vi.mocked(storage.getMigrationPhases).mockResolvedValue([] as any);
      vi.mocked(storage.getRiskScores).mockResolvedValue([] as any);
      vi.mocked(storage.getRoiSummary).mockResolvedValue({
        totalHoursSaved: 0, totalCostSavings: 0, avgConversionTime: 0,
      } as any);
      vi.mocked(storage.getAdoptionSummary).mockResolvedValue({
        totalDashboards: 0, avgAdoptionRate: 0, lowAdoptionCount: 0, trainingNeeded: 0,
      } as any);
      vi.mocked(storage.getRegressionTests).mockResolvedValue([] as any);
    }

    async function runChat(stream: AsyncIterable<any>) {
      mockCreate.mockReset();
      mockCreate.mockResolvedValue(stream);
      const req = {
        body: { message: 'hello', history: [{ role: 'user', content: 'prior' }] },
        ip: '127.0.0.1',
        get: () => undefined,
        user: {
          role: 'viewer',
          departmentAllowlist: ['cardiology'],
          dataClassAllowlist: ['limited_dataset'],
        },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/ai/chat'](req, res);
      return res;
    }

    it('streams chunks and parses suggestions block', async () => {
      setupPlatformContext();
      async function* gen() {
        yield { choices: [{ delta: { content: 'Hello ' } }] };
        yield { choices: [{ delta: { content: 'world.' } }] };
        yield { choices: [{ delta: { content: '\n---SUGGESTIONS---\n1. Q1\n2. Q2\n3. Q3\n---END---' } }] };
      }
      const res = await runChat(gen());
      expect(storage.getRegressionTests).toHaveBeenCalledWith({
        role: 'viewer',
        departmentAllowlist: ['cardiology'],
        dataClassAllowlist: ['limited_dataset'],
      });
      expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/event-stream');
      expect(res.write).toHaveBeenCalled();
      expect(res.end).toHaveBeenCalled();
      const lastWrite = vi.mocked(res.write).mock.calls.at(-1)?.[0] as string;
      expect(lastWrite).toContain('"done":true');
      expect(lastWrite).toContain('Q1');
      expect(lastWrite).toContain('Q3');
      // Clean response should NOT contain the SUGGESTIONS marker
      expect(lastWrite).not.toContain('---SUGGESTIONS---');
    });

    it('handles empty delta chunks without writing', async () => {
      setupPlatformContext();
      async function* gen() {
        yield { choices: [{ delta: {} }] };
        yield { choices: [{ delta: { content: '' } }] };
        yield { choices: [{ delta: { content: 'X' } }] };
      }
      const res = await runChat(gen());
      const writes = vi.mocked(res.write).mock.calls.map((c) => c[0] as string);
      const contentFrames = writes.filter((w) => w.includes('{"content":"X"}'));
      expect(contentFrames.length).toBe(1);
      // Empty/missing-content chunks must NOT produce a content frame
      expect(writes.some((w) => w.includes('{"content":""}'))).toBe(false);
    });

    it('survives a bare { body } req without a TypeError', async () => {
      setupPlatformContext();
      async function* gen() {
        yield { choices: [{ delta: { content: 'ok' } }] };
      }
      mockCreate.mockReset();
      mockCreate.mockResolvedValue(gen());
      const req = { body: { message: 'hello' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/ai/chat'](req, res);
      expect(res.status).not.toHaveBeenCalledWith(500);
      expect(res.write).toHaveBeenCalled();
      expect(res.end).toHaveBeenCalled();
    });

    it('returns 500 when stream throws and headers not yet sent', async () => {
      setupPlatformContext();
      mockCreate.mockReset();
      mockCreate.mockRejectedValue(new Error('upstream down'));
      const req = { body: { message: 'hi' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/ai/chat'](req, res);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Failed to get AI response' });
    });

    it('writes SSE error frame when headers already sent', async () => {
      setupPlatformContext();
      async function* gen() {
        yield { choices: [{ delta: { content: 'partial' } }] };
        throw new Error('mid-stream boom');
      }
      mockCreate.mockReset();
      mockCreate.mockResolvedValue(gen());
      const req = { body: { message: 'hi' } } as unknown as Request;
      const res = createMockRes();
      res.headersSent = true; // simulate the route already streaming
      await handlers['POST /api/ai/chat'](req, res);
      const writes = vi.mocked(res.write).mock.calls.map((c) => c[0] as string);
      expect(writes.some((w) => w.includes('"error"'))).toBe(true);
      expect(res.end).toHaveBeenCalled();
    });
  });

  // ── Sprint #15 turn 5: cover GET /api/best-practices conditional branches
  describe('GET /api/best-practices (branches)', () => {
    it('emits failure + low-success-rate practices when stats warrant', async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue(
        Array.from({ length: 11 }, (_, i) => ({ id: String(i), status: 'completed' })) as any,
      );
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 20, completedJobs: 11, failedJobs: 5, pendingJobs: 4, successRate: 55,
      } as any);

      const req = { query: { context: 'validation' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/best-practices'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      const ids = body.practices.map((p: any) => p.id);
      expect(ids).toContain('bp-validate-sample');
      expect(ids).toContain('bp-address-failures');
      expect(ids).toContain('bp-improve-success');
      expect(body.context).toBe('validation');
    });

    it('emits upload context practices', async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([] as any);
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 0, completedJobs: 0, failedJobs: 0, pendingJobs: 0, successRate: 100,
      } as any);

      const req = { query: { context: 'upload' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/best-practices'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      const ids = body.practices.map((p: any) => p.id);
      expect(ids).toContain('bp-batch-upload');
      expect(ids).toContain('bp-file-naming');
    });
  });

  // ── Sprint #15 turn 5: POST /api/chat/generate-report (3 type branches)
  describe('POST /api/chat/generate-report', () => {
    beforeEach(() => {
      vi.mocked(storage.getDashboardStats).mockResolvedValue({
        totalJobs: 3, completedJobs: 2, failedJobs: 1, pendingJobs: 0, successRate: 67,
      } as any);
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        { id: '1', sourceFileName: 'a.qvd', status: 'completed', priority: 'high', sourceFileType: 'qvd', sourceFileSize: 2048 },
        { id: '2', sourceFileName: 'b.qvd', status: 'failed', priority: 'normal', sourceFileType: 'qvd', errorMessage: 'oops', completedAt: '2024-01-01' },
        { id: '3', sourceFileName: 'c.qvd', status: 'pending', priority: 'low', sourceFileType: 'qvd', sourceFileSize: null },
      ] as any);
    });

    it('summary report renders metrics and recommendations', async () => {
      const req = { body: { type: 'summary', format: 'markdown' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/generate-report'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.report).toContain('# Migration Executive Summary');
      expect(body.report).toContain('Address failed conversions');
      expect(body.metadata.completedCount).toBe(1);
    });

    it('executive type renders the same template as summary', async () => {
      const req = { body: { type: 'executive', format: 'markdown' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/generate-report'](req, res);
      expect((vi.mocked(res.json).mock.calls[0][0] as any).report).toContain('# Migration Executive Summary');
    });

    it('detailed type renders inventory + error analysis', async () => {
      const req = { body: { type: 'detailed', format: 'markdown' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/generate-report'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.report).toContain('# Detailed Migration Report');
      expect(body.report).toContain('| File Name | Status |');
      expect(body.report).toContain('### b.qvd');
      expect(body.report).toContain('Error: oops');
    });
  });

  // ── Sprint #15 turn 5: small CRUD route handlers we hadn't covered yet
  describe('chat conversations / messages CRUD', () => {
    it('GET /api/chat/conversations/:id returns the conversation when present', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1' } as any);
      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith({ id: 'c1' });
    });

    it('PATCH /api/chat/conversations/:id forwards updates to storage', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'test-user' } as any);
      vi.mocked(storage.updateChatConversation).mockResolvedValue({ id: 'c1', title: 'New' } as any);
      const req = { params: { id: 'c1' }, body: { title: 'New' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/chat/conversations/:id'](req, res);
      expect(storage.updateChatConversation).toHaveBeenCalledWith('c1', { title: 'New' });
      expect(res.json).toHaveBeenCalledWith({ id: 'c1', title: 'New' });
    });

    it('GET /api/chat/conversations/:conversationId/messages returns messages', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1' } as any);
      vi.mocked(storage.getChatMessages).mockResolvedValue([{ id: 'm1' }] as any);
      const req = { params: { conversationId: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations/:conversationId/messages'](req, res);
      expect(res.json).toHaveBeenCalledWith([{ id: 'm1' }]);
    });

    it('POST /api/chat/conversations/:conversationId/messages persists the message', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'test-user' } as any);
      vi.mocked(storage.createChatMessage).mockResolvedValue({ id: 'm1' } as any);
      const req = { params: { conversationId: 'c1' }, body: { role: 'user', content: 'hi' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/conversations/:conversationId/messages'](req, res);
      // The storage layer independently re-verifies the parent owner
      // (Task #246): the route must pass the acting user as expected owner.
      expect(storage.createChatMessage).toHaveBeenCalledWith(
        { role: 'user', content: 'hi', conversationId: 'c1' },
        { expectOwnerUserId: 'test-user' },
      );
      // createChatMessage bumps message_count/last_message_at in storage —
      // the route must NOT issue a second redundant conversation update.
      expect(storage.updateChatConversation).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('PATCH /api/chat/messages/:id/feedback forwards rating + note', async () => {
      vi.mocked(storage.getChatMessage).mockResolvedValue({ id: 'm1', conversationId: 'c1' } as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'test-user' } as any);
      vi.mocked(storage.updateChatMessageFeedback).mockResolvedValue({ id: 'm1', rating: 1 } as any);
      const req = { params: { id: 'm1' }, body: { rating: 1, note: 'great' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/chat/messages/:id/feedback'](req, res);
      expect(storage.updateChatMessageFeedback).toHaveBeenCalledWith('m1', 1, 'great');
    });
  });

  // ── IDOR guards on chat mutations: non-owners get the same 404 the read
  // paths return (never 403 — existence must not leak), writes never happen,
  // and userId can be neither chosen at create nor changed via PATCH.
  describe('chat ownership enforcement', () => {
    const asNonAdmin = (id: string) =>
      vi.mocked(getEffectiveUser).mockReturnValue({ id, role: 'analyst' } as any);

    it('POST /api/chat/share: non-owner gets 404 and no share token is minted', async () => {
      asNonAdmin('mallory');
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'victim' } as any);
      const req = { body: { conversationId: 'c1', expiresInDays: 7, allowAnonymous: true } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/share'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.createSharedConversation).not.toHaveBeenCalled();
    });

    it('POST /api/chat/conversations/:id/share: non-owner gets 404 and no share token is minted', async () => {
      asNonAdmin('mallory');
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'victim' } as any);
      const req = { params: { id: 'c1' }, body: { isPublic: true } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/conversations/:id/share'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.createSharedConversation).not.toHaveBeenCalled();
    });

    it('share routes stamp sharedBy from the session, ignoring body userId', async () => {
      asNonAdmin('me');
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'me' } as any);
      vi.mocked(storage.createSharedConversation).mockResolvedValue({ id: 'sh1', shareToken: 'T' } as any);
      const req = { params: { id: 'c1' }, body: { userId: 'victim', isPublic: false } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/conversations/:id/share'](req, res);
      expect(storage.createSharedConversation).toHaveBeenCalledWith(
        expect.objectContaining({ sharedBy: 'me' }),
      );
    });

    it("admin can mint a share link for another user's conversation (support path, audited atomically)", async () => {
      // default beforeEach user is the admin test-user
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'someone-else' } as any);
      vi.mocked(storage.createSharedConversation).mockResolvedValue({ id: 'sh1', shareToken: 'T' } as any);
      const req = { body: { conversationId: 'c1', expiresInDays: 7 } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/share'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
      // Task #246 — the support path is no longer silent: the audit payload
      // travels INTO storage so the insert and chain row are one transaction
      // (a failed append rolls the share capability back).
      expect(storage.createSharedConversation).toHaveBeenCalledWith(
        expect.objectContaining({ sharedBy: 'test-user' }),
        expect.objectContaining({ audit: expect.any(Function) }),
      );
      const [, shareOpts] = vi.mocked(storage.createSharedConversation).mock.calls[0] as any[];
      const payload = shareOpts.audit({ id: 'sh1', shareToken: 'SECRET-TOKEN' });
      expect(payload).toEqual(
        expect.objectContaining({
          action: 'file_downloaded',
          userId: 'test-user',
          details: expect.objectContaining({
            op: 'chat_admin_share_created',
            conversationId: 'c1',
            ownerUserId: 'someone-else',
            sharedConversationId: 'sh1',
          }),
        }),
      );
      // The bearer token must never land in the audit chain.
      expect(JSON.stringify(payload.details)).not.toContain('SECRET-TOKEN');
      expect(payload.details).not.toHaveProperty('shareToken');
      // No separate post-mutation append — atomicity lives at the storage layer.
      expect(appendAuditLog).not.toHaveBeenCalled();
    });

    it('POST /api/chat/conversations forces userId to the authenticated user', async () => {
      asNonAdmin('me');
      vi.mocked(storage.createChatConversation).mockResolvedValue({ id: 'c9' } as any);
      const req = { body: { title: 'hi', userId: 'victim' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/conversations'](req, res);
      expect(storage.createChatConversation).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'me' }),
      );
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('PATCH conversation: non-owner gets 404 and nothing is written', async () => {
      asNonAdmin('me');
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'someone-else' } as any);
      const req = { params: { id: 'c1' }, body: { title: 'x' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/chat/conversations/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.updateChatConversation).not.toHaveBeenCalled();
    });

    it('PATCH conversation strips userId so ownership cannot be reassigned', async () => {
      asNonAdmin('me');
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'me' } as any);
      vi.mocked(storage.updateChatConversation).mockResolvedValue({ id: 'c1' } as any);
      const req = { params: { id: 'c1' }, body: { title: 'x', userId: 'victim' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/chat/conversations/:id'](req, res);
      expect(storage.updateChatConversation).toHaveBeenCalledWith('c1', { title: 'x' });
    });

    it('DELETE conversation: non-owner gets 404 and nothing is deleted', async () => {
      asNonAdmin('me');
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'someone-else' } as any);
      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/chat/conversations/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.deleteChatConversation).not.toHaveBeenCalled();
    });

    it('POST message into a non-owned conversation: 404, nothing persisted', async () => {
      asNonAdmin('me');
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'someone-else' } as any);
      const req = { params: { conversationId: 'c1' }, body: { role: 'user', content: 'hi' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/conversations/:conversationId/messages'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.createChatMessage).not.toHaveBeenCalled();
    });

    it('feedback on a message in a non-owned conversation: 404, no write', async () => {
      asNonAdmin('me');
      vi.mocked(storage.getChatMessage).mockResolvedValue({ id: 'm1', conversationId: 'c1' } as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'someone-else' } as any);
      const req = { params: { id: 'm1' }, body: { rating: 1 } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/chat/messages/:id/feedback'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.updateChatMessageFeedback).not.toHaveBeenCalled();
    });

    it('feedback rejects an out-of-range rating with 400', async () => {
      const req = { params: { id: 'm1' }, body: { rating: 5 } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/chat/messages/:id/feedback'](req, res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(storage.updateChatMessageFeedback).not.toHaveBeenCalled();
    });

    it('admins may DELETE any conversation (moderation) — audit rides the same transaction', async () => {
      // default beforeEach user is an admin
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'someone-else', messageCount: 3 } as any);
      vi.mocked(storage.deleteChatConversation).mockResolvedValue();
      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/chat/conversations/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(204);
      // Task #246 — the audit payload travels INTO storage (delete + chain
      // append commit or roll back together), not a separate post-delete append.
      expect(storage.deleteChatConversation).toHaveBeenCalledWith(
        'c1',
        expect.objectContaining({
          audit: expect.objectContaining({
            action: 'file_deleted',
            userId: 'test-user',
            details: expect.objectContaining({
              op: 'chat_admin_delete',
              conversationId: 'c1',
              ownerUserId: 'someone-else',
              messageCount: 3,
            }),
          }),
        }),
      );
      expect(appendAuditLog).not.toHaveBeenCalled();
    });

    it('unauthenticated mutation gets 401', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue(null as any);
      const req = { params: { id: 'c1' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/chat/conversations/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(storage.deleteChatConversation).not.toHaveBeenCalled();
    });
  });

  // ── Task #246: admin cross-user moderation boundary. Admins keep read /
  // list / delete for moderation (every cross-user access audited), but can
  // no longer WRITE inside another user's conversation — those attempts get
  // 403 + an abac_scope_denied audit row. Owner access stays unaudited.
  describe('admin cross-user moderation boundary (Task #246)', () => {
    const foreignConvo = { id: 'c1', userId: 'someone-else' };
    // default beforeEach user is the admin { id: 'test-user', role: 'admin' }

    it('admin reading another user\'s conversation succeeds and is audited', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue(foreignConvo as any);
      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations/:id'](req, res);
      expect(res.json).toHaveBeenCalledWith(foreignConvo);
      expect(appendAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'file_downloaded',
          userId: 'test-user',
          details: expect.objectContaining({
            op: 'chat_admin_read',
            surface: 'conversation_get',
            conversationId: 'c1',
            ownerUserId: 'someone-else',
          }),
        }),
      );
    });

    it('admin reading their OWN conversation is not audited', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'test-user' } as any);
      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations/:id'](req, res);
      expect(res.json).toHaveBeenCalled();
      expect(appendAuditLog).not.toHaveBeenCalled();
    });

    it('admin reading another user\'s messages succeeds and is audited', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue(foreignConvo as any);
      vi.mocked(storage.getChatMessages).mockResolvedValue([{ id: 'm1' }] as any);
      const req = { params: { conversationId: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations/:conversationId/messages'](req, res);
      expect(res.json).toHaveBeenCalledWith([{ id: 'm1' }]);
      expect(appendAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'file_downloaded',
          details: expect.objectContaining({ op: 'chat_admin_read', surface: 'messages_get' }),
        }),
      );
    });

    it('admin posting a message into another user\'s conversation: 403, nothing persisted, denial audited', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue(foreignConvo as any);
      const req = { params: { conversationId: 'c1' }, body: { role: 'user', content: 'hi' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/conversations/:conversationId/messages'](req, res);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ code: 'CHAT_ADMIN_WRITE_BLOCKED' }),
      );
      expect(storage.createChatMessage).not.toHaveBeenCalled();
      expect(appendAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'abac_scope_denied',
          userId: 'test-user',
          details: expect.objectContaining({
            op: 'chat_admin_write_denied',
            surface: 'message_post',
            conversationId: 'c1',
            ownerUserId: 'someone-else',
          }),
        }),
      );
    });

    it('admin editing feedback in another user\'s conversation: 403, no write, denial audited', async () => {
      vi.mocked(storage.getChatMessage).mockResolvedValue({ id: 'm1', conversationId: 'c1' } as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue(foreignConvo as any);
      const req = { params: { id: 'm1' }, body: { rating: 1 } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/chat/messages/:id/feedback'](req, res);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(storage.updateChatMessageFeedback).not.toHaveBeenCalled();
      expect(appendAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'abac_scope_denied',
          details: expect.objectContaining({ op: 'chat_admin_write_denied', surface: 'feedback_edit' }),
        }),
      );
    });

    it('admin PATCHing another user\'s conversation record: 403, no write, denial audited', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue(foreignConvo as any);
      const req = { params: { id: 'c1' }, body: { title: 'renamed by admin' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/chat/conversations/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(403);
      expect(storage.updateChatConversation).not.toHaveBeenCalled();
      expect(appendAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'abac_scope_denied',
          details: expect.objectContaining({ op: 'chat_admin_write_denied', surface: 'conversation_update' }),
        }),
      );
    });

    it('non-admin cross-user access still gets 404 with NO audit row (existence stays hidden)', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'mallory', role: 'analyst' } as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue(foreignConvo as any);
      const req = { params: { conversationId: 'c1' }, body: { role: 'user', content: 'hi' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/conversations/:conversationId/messages'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(appendAuditLog).not.toHaveBeenCalled();
    });
  });

  // ── Task #246: validation-layer rejection. Zod strips unknown keys by
  // default, so the schema carries an explicit rejecting `userId` key — a
  // client-supplied owner fails validation outright instead of being
  // silently dropped. (The mocked validate() above bypasses this in route
  // tests; these hit the real schema directly.)
  describe('insertChatConversationSchema rejects client-supplied ownership', () => {
    it('rejects a create payload carrying userId', () => {
      const result = insertChatConversationSchema.safeParse({ title: 'hi', userId: 'victim' });
      expect(result.success).toBe(false);
      const issue = (result as any).error.issues.find((i: any) => i.path[0] === 'userId');
      expect(issue.message).toMatch(/server-derived/i);
    });

    it('rejects userId: null too (present key, not just truthy values)', () => {
      expect(insertChatConversationSchema.safeParse({ userId: null }).success).toBe(false);
    });

    it('rejects userId on partial (PATCH) payloads', () => {
      expect(insertChatConversationSchema.partial().safeParse({ userId: 'victim' }).success).toBe(false);
    });

    it('accepts payloads without userId', () => {
      const result = insertChatConversationSchema.safeParse({ title: 'hi', messageCount: 0 });
      expect(result.success).toBe(true);
      expect((result as any).data).not.toHaveProperty('userId');
    });
  });

  describe('smart-alerts CRUD', () => {
    it('POST /api/smart-alerts creates an alert', async () => {
      vi.mocked(storage.createSmartAlert).mockResolvedValue({ id: 'a1' } as any);
      const req = { body: { alertType: 'stalled_job', severity: 'warning', title: 't', message: 'm' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/smart-alerts'](req, res);
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it('PATCH /api/smart-alerts/:id/acknowledge', async () => {
      vi.mocked(storage.acknowledgeSmartAlert).mockResolvedValue({ id: 'a1' } as any);
      const req = { params: { id: 'a1' }, body: { acknowledgedBy: 'alice' } } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/smart-alerts/:id/acknowledge'](req, res);
      expect(storage.acknowledgeSmartAlert).toHaveBeenCalledWith('a1', 'alice');
    });

    it('PATCH /api/smart-alerts/:id/resolve', async () => {
      vi.mocked(storage.resolveSmartAlert).mockResolvedValue({ id: 'a1', status: 'resolved' } as any);
      const req = { params: { id: 'a1' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/smart-alerts/:id/resolve'](req, res);
      expect(storage.resolveSmartAlert).toHaveBeenCalledWith('a1');
    });

    it('PATCH /api/smart-alerts/:id/dismiss', async () => {
      vi.mocked(storage.dismissSmartAlert).mockResolvedValue({ id: 'a1', status: 'dismissed' } as any);
      const req = { params: { id: 'a1' }, body: {} } as unknown as Request;
      const res = createMockRes();
      await handlers['PATCH /api/smart-alerts/:id/dismiss'](req, res);
      expect(storage.dismissSmartAlert).toHaveBeenCalledWith('a1');
    });
  });

  describe('share + shared conversation CRUD', () => {
    it('POST /api/chat/conversations/:id/share creates a share token + share URL (sharedBy from session, not body)', async () => {
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'test-user' } as any);
      vi.mocked(storage.createSharedConversation).mockResolvedValue({ id: 'sh1', shareToken: 'TOKEN' } as any);
      const req = {
        params: { id: 'c1' },
        body: { userId: 'alice', expiresAt: '2025-12-31T00:00:00Z', allowComments: true, isPublic: true },
      } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/conversations/:id/share'](req, res);
      expect(storage.createSharedConversation).toHaveBeenCalledWith(expect.objectContaining({
        conversationId: 'c1', sharedBy: 'test-user', isPublic: 1,
      }));
      // Task #532 — allowComments is retired: even a body that smuggles it
      // past validation is never forwarded to storage.
      const [insertArg] = vi.mocked(storage.createSharedConversation).mock.calls[0] as any[];
      expect(insertArg).not.toHaveProperty('allowComments');
      expect(res.status).toHaveBeenCalledWith(201);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.shareUrl).toMatch(/^\/shared\/chat\//);
    });

    it('GET /api/shared/chat/:token: 404 when missing', async () => {
      vi.mocked(storage.getSharedConversation).mockResolvedValue(undefined);
      const req = { params: { token: 'bad' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/shared/chat/:token'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
    });

    it('GET /api/shared/chat/:token: 410 when expired', async () => {
      vi.mocked(storage.getSharedConversation).mockResolvedValue({
        id: 'sh1', conversationId: 'c1', expiresAt: new Date(Date.now() - 86400000),
      } as any);
      const req = { params: { token: 'old' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/shared/chat/:token'](req, res);
      expect(res.status).toHaveBeenCalledWith(410);
    });

    it('GET /api/shared/chat/:token: happy path returns shared bundle and bumps access count', async () => {
      vi.mocked(storage.getSharedConversation).mockResolvedValue({
        id: 'sh1', conversationId: 'c1', expiresAt: null, accessCount: 0,
      } as any);
      vi.mocked(storage.incrementSharedConversationAccess).mockResolvedValue();
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1' } as any);
      vi.mocked(storage.getChatMessages).mockResolvedValue([{ id: 'm1' }] as any);

      const req = { params: { token: 'good' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/shared/chat/:token'](req, res);
      expect(storage.incrementSharedConversationAccess).toHaveBeenCalledWith('sh1');
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        conversation: { id: 'c1' },
        messages: [{ id: 'm1' }],
      }));
    });

    it('GET /api/chat/shared/:token: happy path bundles conversation + messages', async () => {
      vi.mocked(storage.getSharedConversation).mockResolvedValue({
        id: 'sh1', conversationId: 'c1', expiresAt: null, accessCount: 7, createdAt: new Date('2024-01-01'),
      } as any);
      vi.mocked(storage.incrementSharedConversationAccess).mockResolvedValue();
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1' } as any);
      vi.mocked(storage.getChatMessages).mockResolvedValue([{ id: 'm1' }] as any);

      const req = { params: { token: 'good' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/shared/:token'](req, res);
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.accessCount).toBe(8);
      expect(body.conversation).toEqual({ id: 'c1' });
      expect(body.messages).toEqual([{ id: 'm1' }]);
    });
  });

  // ── Task #532: the isPublic flag is ENFORCED at the two public token
  // endpoints — non-public shares require a signed-in session; public
  // shares stay anonymously readable. Refused reads never bump the
  // access counter.
  describe('share-link visibility enforcement (Task #532)', () => {
    const privateShare = {
      id: 'sh1', conversationId: 'c1', expiresAt: null, accessCount: 0,
      isPublic: 0, createdAt: new Date('2024-01-01'),
    };
    const TOKEN_ROUTES = ['GET /api/chat/shared/:token', 'GET /api/shared/chat/:token'];

    it('anonymous caller on a non-public share: 401 SHARE_SIGNIN_REQUIRED on both endpoints, no bump, no content', async () => {
      for (const route of TOKEN_ROUTES) {
        vi.clearAllMocks();
        vi.mocked(getEffectiveUser).mockReturnValue(null);
        vi.mocked(storage.getSharedConversation).mockResolvedValue(privateShare as any);
        const req = { params: { token: 't' } } as unknown as Request;
        const res = createMockRes();
        await handlers[route](req, res);
        expect(res.status, route).toHaveBeenCalledWith(401);
        expect(res.json, route).toHaveBeenCalledWith(
          expect.objectContaining({ code: 'SHARE_SIGNIN_REQUIRED' }),
        );
        expect(storage.incrementSharedConversationAccess, route).not.toHaveBeenCalled();
        expect(storage.getChatMessages, route).not.toHaveBeenCalled();
      }
    });

    it('anonymous caller on a PUBLIC share is served on both endpoints', async () => {
      for (const route of TOKEN_ROUTES) {
        vi.clearAllMocks();
        vi.mocked(getEffectiveUser).mockReturnValue(null);
        vi.mocked(storage.getSharedConversation).mockResolvedValue({ ...privateShare, isPublic: 1 } as any);
        vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1' } as any);
        vi.mocked(storage.getChatMessages).mockResolvedValue([{ id: 'm1' }] as any);
        const req = { params: { token: 't' } } as unknown as Request;
        const res = createMockRes();
        await handlers[route](req, res);
        expect(res.status, route).not.toHaveBeenCalledWith(401);
        expect(storage.incrementSharedConversationAccess, route).toHaveBeenCalledWith('sh1');
        expect((vi.mocked(res.json).mock.calls[0][0] as any).messages, route).toEqual([{ id: 'm1' }]);
      }
    });

    it('ANY signed-in session may read a non-public share (org-internal link semantics)', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'someone-else', role: 'viewer' } as any);
      vi.mocked(storage.getSharedConversation).mockResolvedValue(privateShare as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1' } as any);
      vi.mocked(storage.getChatMessages).mockResolvedValue([] as any);
      const req = { params: { token: 't' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/shared/:token'](req, res);
      expect(res.status).not.toHaveBeenCalledWith(401);
      expect(storage.incrementSharedConversationAccess).toHaveBeenCalledWith('sh1');
    });

    it('for an anonymous caller the 401 wins over expiry (no lifecycle leak outside a session)', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue(null);
      vi.mocked(storage.getSharedConversation).mockResolvedValue({
        ...privateShare, expiresAt: new Date(Date.now() - 1000),
      } as any);
      const req = { params: { token: 't' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/shared/:token'](req, res);
      expect(res.status).toHaveBeenCalledWith(401);
    });

    it('a signed-in caller still gets 410 for an expired share, without an access bump', async () => {
      vi.mocked(storage.getSharedConversation).mockResolvedValue({
        ...privateShare, expiresAt: new Date(Date.now() - 1000),
      } as any);
      const req = { params: { token: 't' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/shared/chat/:token'](req, res);
      expect(res.status).toHaveBeenCalledWith(410);
      expect(storage.incrementSharedConversationAccess).not.toHaveBeenCalled();
    });
  });

  // ── Task #532: share links are discoverable (owner/admin listing) and
  // revocable (sharer, conversation owner, admin — admin revocation of a
  // foreign share carries an atomic audit payload).
  describe('share listing + revocation (Task #532)', () => {
    const share = { id: 'sh1', conversationId: 'c1', sharedBy: 'alice', isPublic: 0 };

    it("GET /api/chat/conversations/:id/shares returns the owner's inventory, unaudited", async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'alice', role: 'analyst' } as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'alice' } as any);
      vi.mocked(storage.getSharedConversationsForConversation).mockResolvedValue([share] as any);
      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations/:id/shares'](req, res);
      expect(res.json).toHaveBeenCalledWith([share]);
      expect(appendAuditLog).not.toHaveBeenCalled();
    });

    it("admin listing another user's shares is audited as a moderation read (surface shares_list)", async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'adm', role: 'admin' } as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'alice' } as any);
      vi.mocked(storage.getSharedConversationsForConversation).mockResolvedValue([] as any);
      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations/:id/shares'](req, res);
      expect(appendAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'file_downloaded',
          userId: 'adm',
          details: expect.objectContaining({ op: 'chat_admin_read', surface: 'shares_list' }),
        }),
      );
      expect(res.json).toHaveBeenCalledWith([]);
    });

    it('non-admin non-owner listing gets the uniform 404', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'bob', role: 'analyst' } as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'alice' } as any);
      const req = { params: { id: 'c1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['GET /api/chat/conversations/:id/shares'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.getSharedConversationsForConversation).not.toHaveBeenCalled();
    });

    it('DELETE /api/chat/shares/:id — the sharer revokes self-service (no audit payload)', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'alice', role: 'analyst' } as any);
      vi.mocked(storage.getSharedConversationById).mockResolvedValue(share as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'owner-x' } as any);
      const req = { params: { id: 'sh1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/chat/shares/:id'](req, res);
      expect(storage.deleteSharedConversation).toHaveBeenCalledWith('sh1');
      expect(res.status).toHaveBeenCalledWith(204);
    });

    it('the conversation owner revokes a share minted by someone else (support-link cleanup)', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'owner-x', role: 'analyst' } as any);
      vi.mocked(storage.getSharedConversationById).mockResolvedValue({ ...share, sharedBy: 'adm' } as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'owner-x' } as any);
      const req = { params: { id: 'sh1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/chat/shares/:id'](req, res);
      expect(storage.deleteSharedConversation).toHaveBeenCalledWith('sh1');
      expect(res.status).toHaveBeenCalledWith(204);
    });

    it("admin revoking another user's share passes an atomic audit payload — token never recorded", async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'adm', role: 'admin' } as any);
      vi.mocked(storage.getSharedConversationById).mockResolvedValue({ ...share, shareToken: 'SECRET-TOKEN' } as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'alice' } as any);
      const req = { params: { id: 'sh1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/chat/shares/:id'](req, res);
      const call = vi.mocked(storage.deleteSharedConversation).mock.calls[0];
      expect(call[0]).toBe('sh1');
      const audit = (call[1] as any).audit;
      expect(audit.action).toBe('file_deleted');
      expect(audit.userId).toBe('adm');
      expect(audit.details).toEqual(expect.objectContaining({
        op: 'chat_admin_share_revoked',
        sharedConversationId: 'sh1',
        conversationId: 'c1',
        ownerUserId: 'alice',
        sharedBy: 'alice',
      }));
      expect(JSON.stringify(audit)).not.toContain('SECRET-TOKEN');
      expect(res.status).toHaveBeenCalledWith(204);
    });

    it('non-sharer non-owner non-admin gets the uniform 404 and the row survives', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'bob', role: 'analyst' } as any);
      vi.mocked(storage.getSharedConversationById).mockResolvedValue(share as any);
      vi.mocked(storage.getChatConversation).mockResolvedValue({ id: 'c1', userId: 'alice' } as any);
      const req = { params: { id: 'sh1' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/chat/shares/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.deleteSharedConversation).not.toHaveBeenCalled();
    });

    it('unknown share id → 404', async () => {
      vi.mocked(getEffectiveUser).mockReturnValue({ id: 'alice', role: 'analyst' } as any);
      vi.mocked(storage.getSharedConversationById).mockResolvedValue(undefined);
      const req = { params: { id: 'nope' } } as unknown as Request;
      const res = createMockRes();
      await handlers['DELETE /api/chat/shares/:id'](req, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(storage.deleteSharedConversation).not.toHaveBeenCalled();
    });
  });

  describe('chat actions', () => {
    it('POST /api/chat/actions/prioritize-job updates priority', async () => {
      vi.mocked(storage.updateConversionJob).mockResolvedValue({} as any);
      const req = { body: { jobId: 42, priority: 'high' } } as unknown as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/actions/prioritize-job'](req, res);
      expect(storage.updateConversionJob).toHaveBeenCalledWith(42, { priority: 'high' });
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });
  });

  describe('POST /api/chat/insights/scan-alerts', () => {
    const old = new Date(Date.now() - 48 * 3600 * 1000).toISOString(); // 48h ago
    const fresh = new Date(Date.now() - 1 * 3600 * 1000).toISOString();

    it('creates stalled_job + failed_job alerts only when none exist yet', async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        { id: 'j1', name: 'StalledOne', status: 'pending', createdAt: old, updatedAt: old },
        { id: 'j2', name: 'FreshPending', status: 'pending', createdAt: fresh, updatedAt: fresh },
        { id: 'j3', name: 'RecentFailure', status: 'failed', createdAt: old, updatedAt: fresh, errorMessage: 'boom' },
        { id: 'j4', name: 'OldFailure', status: 'failed', createdAt: old, updatedAt: old },
      ] as any);
      // j1 has no existing stalled alert; j3 already has a failed alert
      vi.mocked(storage.getSmartAlertByJobId).mockImplementation(async (jobId: string, alertType: string) => {
        if (jobId === 'j3' && alertType === 'failed_job') return { id: 'existing' } as any;
        return undefined;
      });
      vi.mocked(storage.createSmartAlert)
        .mockResolvedValueOnce({ id: 'new-stalled' } as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/insights/scan-alerts'](req, res);

      // stalled: only j1 (j2 is fresh)
      // failed: only j3 within last 24h, but it already has an alert → 0 new
      expect(storage.createSmartAlert).toHaveBeenCalledTimes(1);
      expect(storage.createSmartAlert).toHaveBeenCalledWith(expect.objectContaining({
        alertType: 'stalled_job', jobId: 'j1', severity: 'warning',
      }));
      const body = vi.mocked(res.json).mock.calls[0][0] as any;
      expect(body.scanned).toBe(4);
      expect(body.newAlerts).toBe(1);
    });

    it('creates a failed_job alert when no existing alert exists', async () => {
      vi.mocked(storage.getConversionJobs).mockResolvedValue([
        { id: 'j5', name: 'BrandNewFail', status: 'failed', createdAt: fresh, updatedAt: fresh, errorMessage: 'kaboom' },
      ] as any);
      vi.mocked(storage.getSmartAlertByJobId).mockResolvedValue(undefined);
      vi.mocked(storage.createSmartAlert).mockResolvedValue({ id: 'new-failed' } as any);

      const req = {} as Request;
      const res = createMockRes();
      await handlers['POST /api/chat/insights/scan-alerts'](req, res);
      expect(storage.createSmartAlert).toHaveBeenCalledWith(expect.objectContaining({
        alertType: 'failed_job', jobId: 'j5', severity: 'critical',
        message: expect.stringContaining('kaboom'),
      }));
    });
  });
});
