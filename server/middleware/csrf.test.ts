import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { csrfProtection } from './csrf';
import type { Request, Response, NextFunction } from 'express';

function createMockReqResNext(method: string, headers: Record<string, string> = {}, path = "/api/test") {
  const req = {
    method,
    headers,
    path,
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

describe('csrfProtection', () => {
  describe('safe methods pass through', () => {
    it('GET requests pass through', () => {
      const { req, res, next } = createMockReqResNext('GET');
      csrfProtection(req, res, next);
      expect(next).toHaveBeenCalled();
    });

    it('HEAD requests pass through', () => {
      const { req, res, next } = createMockReqResNext('HEAD');
      csrfProtection(req, res, next);
      expect(next).toHaveBeenCalled();
    });

    it('OPTIONS requests pass through', () => {
      const { req, res, next } = createMockReqResNext('OPTIONS');
      csrfProtection(req, res, next);
      expect(next).toHaveBeenCalled();
    });
  });

  describe('unsafe methods without header return 403', () => {
    it('POST without X-Requested-With returns 403', () => {
      const { req, res, next, statusFn, jsonFn } = createMockReqResNext('POST');
      csrfProtection(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(statusFn).toHaveBeenCalledWith(403);
      expect(jsonFn).toHaveBeenCalledWith({ error: 'CSRF validation failed' });
    });

    it('PUT without X-Requested-With returns 403', () => {
      const { req, res, next, statusFn } = createMockReqResNext('PUT');
      csrfProtection(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(statusFn).toHaveBeenCalledWith(403);
    });

    it('PATCH without X-Requested-With returns 403', () => {
      const { req, res, next, statusFn } = createMockReqResNext('PATCH');
      csrfProtection(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(statusFn).toHaveBeenCalledWith(403);
    });

    it('DELETE without X-Requested-With returns 403', () => {
      const { req, res, next, statusFn } = createMockReqResNext('DELETE');
      csrfProtection(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(statusFn).toHaveBeenCalledWith(403);
    });
  });

  describe('unsafe methods with correct header pass through', () => {
    it('POST with X-Requested-With: XMLHttpRequest passes', () => {
      const { req, res, next } = createMockReqResNext('POST', {
        'x-requested-with': 'XMLHttpRequest',
      });
      csrfProtection(req, res, next);
      expect(next).toHaveBeenCalled();
    });

    it('PUT with X-Requested-With: XMLHttpRequest passes', () => {
      const { req, res, next } = createMockReqResNext('PUT', {
        'x-requested-with': 'XMLHttpRequest',
      });
      csrfProtection(req, res, next);
      expect(next).toHaveBeenCalled();
    });

    it('DELETE with X-Requested-With: XMLHttpRequest passes', () => {
      const { req, res, next } = createMockReqResNext('DELETE', {
        'x-requested-with': 'XMLHttpRequest',
      });
      csrfProtection(req, res, next);
      expect(next).toHaveBeenCalled();
    });

    it('PATCH with X-Requested-With: XMLHttpRequest passes', () => {
      const { req, res, next } = createMockReqResNext('PATCH', {
        'x-requested-with': 'XMLHttpRequest',
      });
      csrfProtection(req, res, next);
      expect(next).toHaveBeenCalled();
    });
  });

  describe('wrong header value still fails', () => {
    it('POST with wrong X-Requested-With value returns 403', () => {
      const { req, res, next, statusFn } = createMockReqResNext('POST', {
        'x-requested-with': 'SomethingElse',
      });
      csrfProtection(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(statusFn).toHaveBeenCalledWith(403);
    });
  });
});

describe('csrfProtection — local upload exemption', () => {
  it('PUT to /api/local-uploads/<token> bypasses CSRF (HMAC token is the auth)', () => {
    const { req, res, next } = createMockReqResNext('PUT', {}, '/api/local-uploads/abc123');
    csrfProtection(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('POST to non-exempt /api path still requires X-Requested-With', () => {
    const { req, res, next, statusFn } = createMockReqResNext('POST', {}, '/api/jobs');
    csrfProtection(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(403);
  });
});

describe('csrfProtection — mounted at /api (production routing)', () => {
  function makeApp() {
    const app = express();
    app.use('/api', csrfProtection);
    app.use('/api', (_req, res) => res.status(204).end());
    return app;
  }

  it('allows a signed-upload PUT without X-Requested-With', async () => {
    const res = await request(makeApp())
      .put('/api/local-uploads/abc123')
      .send('payload');
    expect(res.status).toBe(204);
  });

  it('does not exempt a lookalike upload path', async () => {
    const res = await request(makeApp()).put('/api/local-uploads-other/abc123');
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'CSRF validation failed' });
  });

  it('rejects an ordinary unsafe request without X-Requested-With', async () => {
    const res = await request(makeApp()).post('/api/jobs');
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: 'CSRF validation failed' });
  });

  it('allows an ordinary same-origin XHR unsafe request', async () => {
    const res = await request(makeApp())
      .post('/api/jobs')
      .set('Origin', 'https://vizshift.local')
      .set('Host', 'vizshift.local')
      .set('X-Requested-With', 'XMLHttpRequest');
    expect(res.status).toBe(204);
  });

  it('allows the existing SAML ACS exemption from a cross-origin IdP', async () => {
    const res = await request(makeApp())
      .post('/api/auth/saml/callback')
      .set('Origin', 'https://idp.example.org')
      .set('Host', 'vizshift.local');
    expect(res.status).toBe(204);
  });
});

describe('csrfProtection — SAML 2.0 ACS exemption', () => {
  // The SAML ACS receives a browser-driven HTTP-POST binding from the IdP
  // (form-encoded SAMLResponse) and cannot send X-Requested-With. Anti-replay
  // is enforced by passport-saml (signed assertion + InResponseTo). If CSRF
  // blocks this endpoint, SAML SSO is unusable. See server/middleware/csrf.ts.
  it('POST to /api/auth/saml/callback bypasses CSRF (IdP cannot send X-Requested-With)', () => {
    const { req, res, next } = createMockReqResNext('POST', {}, '/api/auth/saml/callback');
    csrfProtection(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('POST to a similarly-named but non-exempt path is still blocked', () => {
    const { req, res, next, statusFn } = createMockReqResNext('POST', {}, '/api/auth/saml-other');
    csrfProtection(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(403);
  });
});

describe('csrfProtection — same-origin lock (Task #250)', () => {
  // Defense-in-depth on top of X-Requested-With. Rejects state-changing
  // requests whose Origin is positively cross-origin; fails open on any
  // ambiguity so a proxied prod topology never 403s legitimate writes.
  it('rejects a cross-origin POST even with a valid X-Requested-With', () => {
    const { req, res, next, statusFn, jsonFn } = createMockReqResNext(
      'POST',
      {
        origin: 'https://evil.example.com',
        host: 'vizshift.local',
        'x-requested-with': 'XMLHttpRequest',
      },
      '/api/jobs',
    );
    csrfProtection(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(403);
    expect(jsonFn).toHaveBeenCalledWith({ error: 'Cross-origin request rejected' });
  });

  it('rejects a cross-origin POST that also lacks X-Requested-With', () => {
    const { req, res, next, statusFn, jsonFn } = createMockReqResNext(
      'POST',
      { origin: 'https://evil.example.com', host: 'vizshift.local' },
      '/api/jobs',
    );
    csrfProtection(req, res, next);
    expect(next).not.toHaveBeenCalled();
    // Origin check fires before the X-Requested-With gate.
    expect(jsonFn).toHaveBeenCalledWith({ error: 'Cross-origin request rejected' });
  });

  it('allows a same-origin POST (Origin host === request host) with X-Requested-With', () => {
    const { req, res, next } = createMockReqResNext(
      'POST',
      {
        origin: 'https://vizshift.local',
        host: 'vizshift.local',
        'x-requested-with': 'XMLHttpRequest',
      },
      '/api/jobs',
    );
    csrfProtection(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('is port-agnostic (dev vite origin vs app host on different ports)', () => {
    const { req, res, next } = createMockReqResNext(
      'POST',
      {
        origin: 'https://vizshift.local:5173',
        host: 'vizshift.local:5000',
        'x-requested-with': 'XMLHttpRequest',
      },
      '/api/jobs',
    );
    csrfProtection(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('prefers X-Forwarded-Host over Host for the same-origin compare', () => {
    const { req, res, next } = createMockReqResNext(
      'POST',
      {
        origin: 'https://vizshift.example.org',
        host: 'app-internal:5000',
        'x-forwarded-host': 'vizshift.example.org',
        'x-requested-with': 'XMLHttpRequest',
      },
      '/api/jobs',
    );
    csrfProtection(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('fails open on opaque Origin: null (still requires X-Requested-With)', () => {
    const { req, res, next } = createMockReqResNext(
      'POST',
      { origin: 'null', host: 'vizshift.local', 'x-requested-with': 'XMLHttpRequest' },
      '/api/jobs',
    );
    csrfProtection(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('fails open when the request host cannot be determined', () => {
    const { req, res, next } = createMockReqResNext(
      'POST',
      { origin: 'https://evil.example.com', 'x-requested-with': 'XMLHttpRequest' },
      '/api/jobs',
    );
    csrfProtection(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('never rejects a same-origin request that omits Origin (server-to-server)', () => {
    const { req, res, next } = createMockReqResNext(
      'POST',
      { host: 'vizshift.local', 'x-requested-with': 'XMLHttpRequest' },
      '/api/jobs',
    );
    csrfProtection(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('exempt SAML ACS bypasses the Origin check even from the IdP origin', () => {
    const { req, res, next } = createMockReqResNext(
      'POST',
      { origin: 'https://idp.example.org', host: 'vizshift.local' },
      '/api/auth/saml/callback',
    );
    csrfProtection(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('honors the CSRF_ORIGIN_CHECK=off kill-switch', () => {
    const saved = process.env.CSRF_ORIGIN_CHECK;
    process.env.CSRF_ORIGIN_CHECK = 'off';
    try {
      const { req, res, next } = createMockReqResNext(
        'POST',
        {
          origin: 'https://evil.example.com',
          host: 'vizshift.local',
          'x-requested-with': 'XMLHttpRequest',
        },
        '/api/jobs',
      );
      csrfProtection(req, res, next);
      expect(next).toHaveBeenCalled();
    } finally {
      if (saved === undefined) delete process.env.CSRF_ORIGIN_CHECK;
      else process.env.CSRF_ORIGIN_CHECK = saved;
    }
  });
});
