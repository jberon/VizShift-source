import { describe, it, expect, vi } from 'vitest';
import { validate } from './validate';
import { z } from 'zod';
import type { Request, Response, NextFunction } from 'express';

function createMockReqResNext(body: unknown) {
  const req = { body } as Request;

  const jsonFn = vi.fn();
  const statusFn = vi.fn(() => ({ json: jsonFn }));
  const res = {
    status: statusFn,
    json: jsonFn,
  } as unknown as Response;

  const next = vi.fn() as NextFunction;

  return { req, res, next, statusFn, jsonFn };
}

describe('validate middleware', () => {
  const schema = z.object({
    name: z.string().min(1),
    age: z.number().int().positive(),
  });

  it('passes valid body and calls next', () => {
    const { req, res, next } = createMockReqResNext({ name: 'Alice', age: 30 });
    const middleware = validate(schema);
    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(req.body).toEqual({ name: 'Alice', age: 30 });
  });

  it('returns 400 for invalid body', () => {
    const { req, res, next, statusFn, jsonFn } = createMockReqResNext({ name: '', age: -1 });
    const middleware = validate(schema);
    middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(400);
    const response = jsonFn.mock.calls[0][0];
    expect(response.error).toBe('Validation failed');
    expect(response.details).toBeDefined();
    expect(Array.isArray(response.details)).toBe(true);
  });

  it('returns 400 for missing required fields', () => {
    const { req, res, next, statusFn, jsonFn } = createMockReqResNext({});
    const middleware = validate(schema);
    middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(400);
    const response = jsonFn.mock.calls[0][0];
    expect(response.details.length).toBeGreaterThan(0);
  });

  it('returns 400 for wrong types', () => {
    const { req, res, next, statusFn } = createMockReqResNext({ name: 123, age: 'not a number' });
    const middleware = validate(schema);
    middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(statusFn).toHaveBeenCalledWith(400);
  });

  it('error details include path and message', () => {
    const { req, res, next, jsonFn } = createMockReqResNext({ name: 123, age: 'bad' });
    const middleware = validate(schema);
    middleware(req, res, next);
    const details = jsonFn.mock.calls[0][0].details;
    for (const detail of details) {
      expect(detail).toHaveProperty('path');
      expect(detail).toHaveProperty('message');
    }
  });

  it('strips unknown fields from body', () => {
    const strictSchema = z.object({ name: z.string() }).strict();
    const { req, res, next, statusFn } = createMockReqResNext({ name: 'Alice', extra: 'field' });
    const middleware = validate(strictSchema);
    middleware(req, res, next);
    expect(statusFn).toHaveBeenCalledWith(400);
  });

  it('works with different Zod schemas', () => {
    const emailSchema = z.object({
      email: z.string().email(),
      message: z.string().min(5),
    });
    const { req, res, next } = createMockReqResNext({ email: 'test@example.com', message: 'Hello World' });
    const middleware = validate(emailSchema);
    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
  });

  it('rejects invalid email with email schema', () => {
    const emailSchema = z.object({
      email: z.string().email(),
    });
    const { req, res, next, statusFn } = createMockReqResNext({ email: 'not-an-email' });
    const middleware = validate(emailSchema);
    middleware(req, res, next);
    expect(statusFn).toHaveBeenCalledWith(400);
  });

  it('replaces req.body with parsed data', () => {
    const transformSchema = z.object({
      count: z.coerce.number(),
    });
    const { req, res, next } = createMockReqResNext({ count: '42' });
    const middleware = validate(transformSchema);
    middleware(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(req.body.count).toBe(42);
  });
});
