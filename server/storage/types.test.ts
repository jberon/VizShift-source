import { describe, it, expect } from 'vitest';

describe('server/storage/types', () => {
  it('module can be imported without errors', async () => {
    const mod = await import('./types');
    expect(mod).toBeDefined();
  });

  it('is a type-only module (no runtime exports)', async () => {
    const mod = await import('./types');
    expect(Object.keys(mod).length).toBe(0);
  });
});
