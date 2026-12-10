import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { DemoModeProvider, useDemoMode } from './DemoModeContext';

describe('DemoModeContext', () => {
  beforeEach(() => {
    // Default: portal-status probe fails (on-prem behaviour) -> demo stays off.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no network')));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <DemoModeProvider>{children}</DemoModeProvider>
  );

  it('defaults to demo mode OFF (safe on-prem default)', () => {
    const { result } = renderHook(() => useDemoMode(), { wrapper });
    expect(result.current.isDemoMode).toBe(false);
    expect(result.current.isLocked).toBe(false);
  });

  it('toggleDemoMode is a no-op (kept for back-compat)', () => {
    const { result } = renderHook(() => useDemoMode(), { wrapper });
    act(() => {
      result.current.toggleDemoMode();
    });
    expect(result.current.isDemoMode).toBe(false);
  });

  it('enables LOCKED demo mode when portal-status reports portalOnly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ portalOnly: true }),
      }),
    );
    const { result } = renderHook(() => useDemoMode(), { wrapper });
    await waitFor(() => expect(result.current.isDemoMode).toBe(true));
    expect(result.current.isLocked).toBe(true);
  });

  it('enables UNLOCKED demo mode when sample data is loaded on a normal install', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ portalOnly: false, demoData: true }),
      }),
    );
    const { result } = renderHook(() => useDemoMode(), { wrapper });
    await waitFor(() => expect(result.current.isDemoMode).toBe(true));
    // Sample-data demo mode is dismissible/removable — never locked.
    expect(result.current.isLocked).toBe(false);
  });

  it('stays off when portal-status reports neither source', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ portalOnly: false, demoData: false }),
      }),
    );
    const { result } = renderHook(() => useDemoMode(), { wrapper });
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.isDemoMode).toBe(false);
  });

  it('refresh() re-probes portal-status (used after load/remove in Settings)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ portalOnly: false, demoData: false }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ portalOnly: false, demoData: true }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useDemoMode(), { wrapper });
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.isDemoMode).toBe(false);

    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.isDemoMode).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('throws when used outside provider', () => {
    expect(() => {
      renderHook(() => useDemoMode());
    }).toThrow('useDemoMode must be used within a DemoModeProvider');
  });
});
