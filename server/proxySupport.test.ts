/**
 * Task #309 — outbound proxy wiring tests.
 *
 * The module has an import-time side effect (installs undici's
 * EnvHttpProxyAgent as the global dispatcher when proxy env vars are set),
 * so each case resets the module registry and dynamically imports a fresh
 * copy. The original dispatcher is restored after every test.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getGlobalDispatcher, setGlobalDispatcher } from 'undici';

const PROXY_KEYS = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'http_proxy',
  'https_proxy',
  'NO_PROXY',
  'no_proxy',
] as const;

describe('proxySupport (Task #309)', () => {
  const saved: Record<string, string | undefined> = {};
  let originalDispatcher: ReturnType<typeof getGlobalDispatcher>;

  beforeEach(() => {
    originalDispatcher = getGlobalDispatcher();
    for (const k of PROXY_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
    vi.resetModules();
  });

  afterEach(() => {
    setGlobalDispatcher(originalDispatcher);
    for (const k of PROXY_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('leaves the default dispatcher alone when no proxy env vars are set', async () => {
    const before = getGlobalDispatcher();
    const mod = await import('./proxySupport');
    expect(mod.outboundProxyStatus()).toBe('not_configured');
    expect(getGlobalDispatcher()).toBe(before);
  });

  it('installs EnvHttpProxyAgent as the global dispatcher when HTTPS_PROXY is set', async () => {
    process.env.HTTPS_PROXY = 'http://proxy.example.org:3128';
    const mod = await import('./proxySupport');
    expect(mod.outboundProxyStatus()).toBe('configured');
    // constructor.name (not instanceof): vi.resetModules gives the module
    // under test its own undici class identity.
    expect(getGlobalDispatcher().constructor.name).toBe('EnvHttpProxyAgent');
  });

  it('lowercase http_proxy also activates the dispatcher', async () => {
    process.env.http_proxy = 'http://proxy.example.org:8080';
    const mod = await import('./proxySupport');
    expect(mod.outboundProxyStatus()).toBe('configured');
    expect(getGlobalDispatcher().constructor.name).toBe('EnvHttpProxyAgent');
  });

  it('NO_PROXY alone does not activate a proxy', async () => {
    process.env.NO_PROXY = 'sql.internal,localhost';
    const before = getGlobalDispatcher();
    const mod = await import('./proxySupport');
    expect(mod.outboundProxyStatus()).toBe('not_configured');
    expect(getGlobalDispatcher()).toBe(before);
  });

  it('applyOutboundProxyFromEnv is idempotent', async () => {
    process.env.HTTPS_PROXY = 'http://proxy.example.org:3128';
    const mod = await import('./proxySupport');
    expect(mod.applyOutboundProxyFromEnv()).toBe(true);
    expect(mod.applyOutboundProxyFromEnv()).toBe(true);
    expect(getGlobalDispatcher().constructor.name).toBe('EnvHttpProxyAgent');
  });
});
