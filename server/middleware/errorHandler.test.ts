import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { asyncHandler, errorHandler } from './errorHandler';
import type { Request, Response, NextFunction } from 'express';

vi.mock('../log', () => ({
  log: vi.fn(),
}));

function createMockReqResNext() {
  const req = {
    method: 'GET',
    path: '/test',
  } as unknown as Request;

  const jsonFn = vi.fn();
  const statusFn = vi.fn(() => ({ json: jsonFn }));
  const res = {
    status: statusFn,
    json: jsonFn,
    statusCode: 200,
  } as unknown as Response;

  const next = vi.fn() as NextFunction;

  return { req, res, next, statusFn, jsonFn };
}

describe('asyncHandler', () => {
  it('wraps async function and calls it', async () => {
    const handler = vi.fn(async (_req: Request, res: Response) => {
      (res as any).status(200).json({ ok: true });
    });
    const wrapped = asyncHandler(handler);
    const { req, res, next } = createMockReqResNext();

    await wrapped(req, res, next);
    expect(handler).toHaveBeenCalledWith(req, res, next);
  });

  it('catches errors from async functions and passes to next', async () => {
    const error = new Error('async failure');
    const handler = vi.fn(async () => {
      throw error;
    });
    const wrapped = asyncHandler(handler);
    const { req, res, next } = createMockReqResNext();

    await wrapped(req, res, next);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(next).toHaveBeenCalledWith(error);
  });

  it('catches rejected promises and passes to next', async () => {
    const error = new Error('rejected');
    const handler = vi.fn(() => Promise.reject(error));
    const wrapped = asyncHandler(handler);
    const { req, res, next } = createMockReqResNext();

    await wrapped(req, res, next);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(next).toHaveBeenCalledWith(error);
  });
});

describe('errorHandler', () => {
  const originalEnv = process.env.NODE_ENV;

  beforeEach(() => {
    process.env.NODE_ENV = 'development';
  });

  it('returns 500 with error message in development', () => {
    const { req, res, next, statusFn, jsonFn } = createMockReqResNext();
    const error = new Error('Something went wrong');

    errorHandler(error, req, res, next);
    expect(statusFn).toHaveBeenCalledWith(500);
    expect(jsonFn).toHaveBeenCalledWith({ error: 'Something went wrong' });
  });

  it('returns 400 for QVD-related errors', () => {
    const { req, res, next, statusFn, jsonFn } = createMockReqResNext();
    const error = new Error('Only QVD files are supported');

    errorHandler(error, req, res, next);
    expect(statusFn).toHaveBeenCalledWith(400);
    expect(jsonFn).toHaveBeenCalledWith({ error: 'Only QVD files are supported' });
  });

  it('returns 400 for Qlik-related errors', () => {
    const { req, res, next, statusFn, jsonFn } = createMockReqResNext();
    const error = new Error('Only Qlik files are accepted');

    errorHandler(error, req, res, next);
    expect(statusFn).toHaveBeenCalledWith(400);
    expect(jsonFn).toHaveBeenCalledWith({ error: 'Only Qlik files are accepted' });
  });

  it('returns generic message in production', () => {
    process.env.NODE_ENV = 'production';
    const { req, res, next, statusFn, jsonFn } = createMockReqResNext();
    const error = new Error('Sensitive error details');

    errorHandler(error, req, res, next);
    expect(statusFn).toHaveBeenCalledWith(500);
    expect(jsonFn).toHaveBeenCalledWith({ error: 'Internal server error' });
  });

  it('preserves status code if already set to >= 400', () => {
    const { req, res, next, statusFn } = createMockReqResNext();
    (res as any).statusCode = 422;
    const error = new Error('Validation error');

    errorHandler(error, req, res, next);
    expect(statusFn).toHaveBeenCalledWith(422);
  });

  it('defaults to 500 if status code is not an error', () => {
    const { req, res, next, statusFn } = createMockReqResNext();
    (res as any).statusCode = 200;
    const error = new Error('Unexpected');

    errorHandler(error, req, res, next);
    expect(statusFn).toHaveBeenCalledWith(500);
  });

  describe('DB-unreachable → honest 503 (DB_UNAVAILABLE)', () => {
    const expected503Body = {
      error: 'Service temporarily unavailable — the database could not be reached. Please retry shortly.',
      code: 'DB_UNAVAILABLE',
    };

    it('maps tedious ConnectionError (by name) to 503', () => {
      const { req, res, next, statusFn, jsonFn } = createMockReqResNext();
      const error = new Error('Failed to connect to 127.0.0.1:1433 - Could not connect (sequence)');
      error.name = 'ConnectionError';

      errorHandler(error, req, res, next);
      expect(statusFn).toHaveBeenCalledWith(503);
      expect(jsonFn).toHaveBeenCalledWith(expected503Body);
    });

    it('maps tarn pool-acquire TimeoutError to 503', () => {
      const { req, res, next, statusFn, jsonFn } = createMockReqResNext();
      const error = new Error('Timeout: could not acquire a connection from the pool');
      error.name = 'TimeoutError';

      errorHandler(error, req, res, next);
      expect(statusFn).toHaveBeenCalledWith(503);
      expect(jsonFn).toHaveBeenCalledWith(expected503Body);
    });

    it('maps ECONNREFUSED-style socket errors to 503', () => {
      const { req, res, next, statusFn, jsonFn } = createMockReqResNext();
      const error = new Error('connect ECONNREFUSED 127.0.0.1:1433');

      errorHandler(error, req, res, next);
      expect(statusFn).toHaveBeenCalledWith(503);
      expect(jsonFn).toHaveBeenCalledWith(expected503Body);
    });

    it('never leaks the DB host/port even in production', () => {
      process.env.NODE_ENV = 'production';
      const { req, res, next, statusFn, jsonFn } = createMockReqResNext();
      const error = new Error('Failed to connect to db.internal.example:1433 - socket hang up');
      error.name = 'ConnectionError';

      errorHandler(error, req, res, next);
      expect(statusFn).toHaveBeenCalledWith(503);
      expect(jsonFn).toHaveBeenCalledWith(expected503Body);
      const sent = (jsonFn.mock.calls[0] as any[])[0];
      expect(JSON.stringify(sent)).not.toContain('db.internal.example');
    });

    it('does NOT map a non-acquire TimeoutError to 503', () => {
      const { req, res, next, statusFn } = createMockReqResNext();
      const error = new Error('operation timed out');
      error.name = 'TimeoutError';

      errorHandler(error, req, res, next);
      expect(statusFn).toHaveBeenCalledWith(500);
    });

    it('does NOT map a generic application error to 503', () => {
      const { req, res, next, statusFn, jsonFn } = createMockReqResNext();
      const error = new Error('Cannot read properties of undefined');

      errorHandler(error, req, res, next);
      expect(statusFn).toHaveBeenCalledWith(500);
      expect(jsonFn).toHaveBeenCalledWith({ error: 'Cannot read properties of undefined' });
    });
  });

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
  });
});
