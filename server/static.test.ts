import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('fs', () => ({
  default: {
    existsSync: vi.fn(),
  },
}));

vi.mock('path', () => ({
  default: {
    resolve: vi.fn((...args: string[]) => args.join('/')),
  },
}));

describe('server/static', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('exports serveStatic function', async () => {
    const mod = await import('./static');
    expect(typeof mod.serveStatic).toBe('function');
  });

  it('throws if dist directory does not exist', async () => {
    const fs = await import('fs');
    vi.mocked(fs.default.existsSync).mockReturnValue(false);

    const { serveStatic } = await import('./static');
    const mockApp = {
      use: vi.fn(),
    } as any;

    expect(() => serveStatic(mockApp)).toThrow('Could not find the build directory');
  });

  it('configures static serving if dist exists', async () => {
    const fs = await import('fs');
    vi.mocked(fs.default.existsSync).mockReturnValue(true);

    const { serveStatic } = await import('./static');
    const mockApp = {
      use: vi.fn(),
    } as any;

    serveStatic(mockApp);
    expect(mockApp.use).toHaveBeenCalled();
  });
});
