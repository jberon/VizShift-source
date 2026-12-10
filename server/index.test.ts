import { describe, it, expect, vi } from 'vitest';

vi.mock('./routes', () => ({
  registerRoutes: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('./static', () => ({
  serveStatic: vi.fn(),
}));

vi.mock('./vite', () => ({
  setupVite: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('http', () => {
  const mockServer = {
    listen: vi.fn(),
    on: vi.fn(),
    close: vi.fn(),
  };
  return {
    createServer: vi.fn(() => mockServer),
  };
});

describe('server/index', () => {
  it('exports log function', async () => {
    const { log } = await import('./index');
    expect(typeof log).toBe('function');
  });

  // Sprint #10: log() now delegates to the pino logger so every line
  // lands in the same structured shipping pipeline. The contract under
  // test is therefore "log(msg, source) calls logger.info({source}, msg)",
  // not the legacy console.log timestamp format.
  it('log delegates message + source to pino', async () => {
    const { logger } = await import('./middleware/logger');
    const { log } = await import('./index');
    const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => {});
    log('test message', 'test-source');
    expect(infoSpy).toHaveBeenCalledWith({ source: 'test-source' }, 'test message');
    infoSpy.mockRestore();
  });

  it('log uses "express" as default source', async () => {
    const { logger } = await import('./middleware/logger');
    const { log } = await import('./index');
    const infoSpy = vi.spyOn(logger, 'info').mockImplementation(() => {});
    log('test message');
    expect(infoSpy).toHaveBeenCalledWith({ source: 'express' }, 'test message');
    infoSpy.mockRestore();
  });
});
