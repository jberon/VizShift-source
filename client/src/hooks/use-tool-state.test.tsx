/**
 * Task #286 — client round-trip test for useToolStateAutosave.
 *
 * Proves the hook contract the tool pages rely on:
 *   • saved state loads on mount and is handed to restore() exactly once;
 *   • a null server state means no restore and status "idle";
 *   • edits after hydration debounce into a PUT of the sanitized state;
 *   • sanitize strips rows before change-detection AND before save, so a
 *     demo-only "change" never writes;
 *   • a failed load leaves the tool usable (status "idle", saves allowed).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { useToolStateAutosave } from './use-tool-state';
import { toolStateRecoveryKey } from '@/lib/toolStateRecovery';

const apiRequestMock = vi.fn();
vi.mock('@/lib/queryClient', () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

let queryFnMock: ReturnType<typeof vi.fn>;
let currentOwnerId: string;

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, queryFn: queryFnMock as any },
    },
  });
  client.setQueryData(['/api/auth/me'], { id: currentOwnerId });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

interface DemoState {
  rows: Array<{ id: string; demo?: boolean }>;
  step: number;
}

const stripDemo = (s: DemoState): DemoState => ({
  ...s,
  rows: s.rows.filter((r) => !r.demo),
});

beforeEach(() => {
  currentOwnerId = 'user-a';
  localStorage.clear();
  apiRequestMock.mockReset();
  apiRequestMock.mockResolvedValue({
    ok: true,
    json: async () => ({ toolKey: 'k', state: {}, revision: 1, updatedAt: 'x' }),
  });
  queryFnMock = vi.fn();
});

describe('useToolStateAutosave', () => {
  it('restores saved state on mount and reports "restored"', async () => {
    const saved: DemoState = { rows: [{ id: 'u1' }], step: 3 };
    queryFnMock.mockResolvedValue({ toolKey: 'tco-calculator', state: saved, updatedAt: 'x' });

    const restore = vi.fn();
    const { result } = renderHook(
      () =>
        useToolStateAutosave<DemoState>({
          toolKey: 'tco-calculator',
          state: { rows: [], step: 0 },
          restore,
          debounceMs: 5,
        }),
      { wrapper },
    );

    await waitFor(() => expect(result.current.status).toBe('restored'));
    expect(restore).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenCalledWith(saved);
  });

  it('reports "idle" and never calls restore when nothing is saved', async () => {
    queryFnMock.mockResolvedValue({ toolKey: 'k', state: null, updatedAt: null });
    const restore = vi.fn();
    const { result } = renderHook(
      () =>
        useToolStateAutosave<DemoState>({
          toolKey: 'k',
          state: { rows: [], step: 0 },
          restore,
          debounceMs: 5,
        }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.status).toBe('idle'));
    expect(restore).not.toHaveBeenCalled();
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it('debounces edits after hydration into a PUT of the sanitized state', async () => {
    queryFnMock.mockResolvedValue({ toolKey: 'k', state: null, updatedAt: null });
    const restore = vi.fn();
    const { result, rerender } = renderHook(
      (props: { state: DemoState }) =>
        useToolStateAutosave<DemoState>({
          toolKey: 'k',
          state: props.state,
          restore,
          sanitize: stripDemo,
          debounceMs: 5,
        }),
      { wrapper, initialProps: { state: { rows: [], step: 0 } as DemoState } },
    );
    await waitFor(() => expect(result.current.status).toBe('idle'));

    rerender({ state: { rows: [{ id: 'u1' }, { id: 'd1', demo: true }], step: 2 } });

    await waitFor(() => expect(result.current.status).toBe('saved'));
    expect(apiRequestMock).toHaveBeenCalledTimes(1);
    const [method, url, body] = apiRequestMock.mock.calls[0];
    expect(method).toBe('PUT');
    expect(url).toBe('/api/tool-state/k');
    // Demo row stripped; user row + scalar kept.
    expect(body).toEqual({
      state: { rows: [{ id: 'u1' }], step: 2 },
      expectedRevision: 0,
    });
  });

  it('never phantom-saves an untouched page (no PUT, no fake "restored" next visit)', async () => {
    queryFnMock.mockResolvedValue({ toolKey: 'k', state: null, updatedAt: null });
    const { result, unmount } = renderHook(
      () =>
        useToolStateAutosave<DemoState>({
          toolKey: 'k',
          state: { rows: [], step: 0 },
          restore: vi.fn(),
          debounceMs: 5,
        }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.status).toBe('idle'));
    // Visit, do nothing, leave: neither the debounce nor the unmount flush
    // may persist the default state.
    await new Promise((r) => setTimeout(r, 40));
    unmount();
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it('preserves a real unsaved edit for recovery on unmount', async () => {
    queryFnMock.mockResolvedValue({ toolKey: 'k', state: null, updatedAt: null });
    const { result, rerender, unmount } = renderHook(
      (props: { state: DemoState }) =>
        useToolStateAutosave<DemoState>({
          toolKey: 'k',
          state: props.state,
          restore: vi.fn(),
          debounceMs: 60_000, // debounce never fires — only the flush can save
        }),
      { wrapper, initialProps: { state: { rows: [], step: 0 } as DemoState } },
    );
    await waitFor(() => expect(result.current.status).toBe('idle'));
    rerender({ state: { rows: [{ id: 'u1' }], step: 1 } });
    unmount();
    expect(apiRequestMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(toolStateRecoveryKey(currentOwnerId, 'k'))).toContain('"step":1');
  });

  it('never saves when the only "change" is demo-seeded rows', async () => {
    queryFnMock.mockResolvedValue({ toolKey: 'k', state: null, updatedAt: null });
    const base: DemoState = { rows: [], step: 0 };
    const { result, rerender } = renderHook(
      (props: { state: DemoState }) =>
        useToolStateAutosave<DemoState>({
          toolKey: 'k',
          state: props.state,
          restore: vi.fn(),
          sanitize: stripDemo,
          debounceMs: 5,
        }),
      { wrapper, initialProps: { state: base } },
    );
    await waitFor(() => expect(result.current.status).toBe('idle'));

    // First edit establishes a saved baseline.
    rerender({ state: { rows: [{ id: 'u1' }], step: 0 } });
    await waitFor(() => expect(result.current.status).toBe('saved'));
    apiRequestMock.mockClear();

    // Demo seeding on top of the same user rows sanitizes to the identical
    // snapshot — must NOT trigger another PUT.
    rerender({ state: { rows: [{ id: 'u1' }, { id: 'd1', demo: true }], step: 0 } });
    await new Promise((r) => setTimeout(r, 40));
    expect(apiRequestMock).not.toHaveBeenCalled();
    expect(result.current.status).toBe('saved');
  });

  it('stays usable when the load fails: status "idle", later edits still save', async () => {
    queryFnMock.mockRejectedValue(new Error('DB_UNAVAILABLE'));
    const restore = vi.fn();
    const { result, rerender } = renderHook(
      (props: { state: DemoState }) =>
        useToolStateAutosave<DemoState>({
          toolKey: 'k',
          state: props.state,
          restore,
          debounceMs: 5,
        }),
      { wrapper, initialProps: { state: { rows: [], step: 0 } as DemoState } },
    );
    await waitFor(() => expect(result.current.status).toBe('idle'));
    expect(restore).not.toHaveBeenCalled();

    rerender({ state: { rows: [{ id: 'u1' }], step: 1 } });
    await waitFor(() => expect(result.current.status).toBe('saved'));
    expect(apiRequestMock).toHaveBeenCalledTimes(1);
  });

  it('reports "error" when the save itself fails', async () => {
    queryFnMock.mockResolvedValue({ toolKey: 'k', state: null, updatedAt: null });
    apiRequestMock.mockRejectedValue(new Error('413'));
    const { result, rerender } = renderHook(
      (props: { state: DemoState }) =>
        useToolStateAutosave<DemoState>({
          toolKey: 'k',
          state: props.state,
          restore: vi.fn(),
          debounceMs: 5,
        }),
      { wrapper, initialProps: { state: { rows: [], step: 0 } as DemoState } },
    );
    await waitFor(() => expect(result.current.status).toBe('idle'));
    rerender({ state: { rows: [{ id: 'u1' }], step: 1 } });
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(localStorage.getItem(toolStateRecoveryKey(currentOwnerId, 'k'))).toContain('"step":1');
  });

  it('serializes writes and sends only the latest queued snapshot', async () => {
    queryFnMock.mockResolvedValue({ toolKey: 'k', state: null, revision: 0, updatedAt: null });
    let resolveFirst!: (value: unknown) => void;
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    apiRequestMock
      .mockImplementationOnce(() => first)
      .mockResolvedValueOnce({
        json: async () => ({ toolKey: 'k', state: {}, revision: 2, updatedAt: 'x' }),
      });
    const { result, rerender } = renderHook(
      (props: { state: DemoState }) =>
        useToolStateAutosave({
          toolKey: 'k',
          state: props.state,
          restore: vi.fn(),
          debounceMs: 5,
        }),
      { wrapper, initialProps: { state: { rows: [], step: 0 } as DemoState } },
    );
    await waitFor(() => expect(result.current.status).toBe('idle'));
    rerender({ state: { rows: [], step: 1 } });
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledTimes(1));
    rerender({ state: { rows: [], step: 2 } });
    await new Promise((r) => setTimeout(r, 20));
    expect(apiRequestMock).toHaveBeenCalledTimes(1);

    resolveFirst({
      json: async () => ({ toolKey: 'k', state: {}, revision: 1, updatedAt: 'x' }),
    });
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledTimes(2));
    expect(apiRequestMock.mock.calls[1][2]).toEqual({
      state: { rows: [], step: 2 },
      expectedRevision: 1,
    });
    await waitFor(() => expect(result.current.status).toBe('saved'));
  });

  it('restores and retries a durable snapshot after unmount/remount', async () => {
    queryFnMock.mockResolvedValue({ toolKey: 'k', state: null, revision: 0, updatedAt: null });
    localStorage.setItem(
      toolStateRecoveryKey(currentOwnerId, 'k'),
      JSON.stringify({
        version: 2,
        ownerId: currentOwnerId,
        toolKey: 'k',
        expectedRevision: 0,
        state: { rows: [{ id: 'recovered' }], step: 3 },
        savedAt: new Date().toISOString(),
      }),
    );
    const restored: DemoState[] = [];
    const { result } = renderHook(() => {
      const [current, setCurrent] = useState<DemoState>({ rows: [], step: 0 });
      const autosave = useToolStateAutosave({
        toolKey: 'k',
        state: current,
        restore: (saved) => {
          restored.push(saved);
          setCurrent(saved);
        },
        debounceMs: 5,
      });
      return autosave;
    }, { wrapper });

    await waitFor(() => expect(restored).toHaveLength(1));
    expect(restored[0].step).toBe(3);
    await waitFor(() => expect(result.current.status).toBe('saved'));
    expect(apiRequestMock.mock.calls[0][2]).toEqual({
      state: { rows: [{ id: 'recovered' }], step: 3 },
      expectedRevision: 0,
    });
    expect(localStorage.getItem(toolStateRecoveryKey(currentOwnerId, 'k'))).toBeNull();
  });

  it('surfaces a divergent 409 and requires an explicit keep/use-server resolution', async () => {
    queryFnMock.mockResolvedValue({ toolKey: 'k', state: null, revision: 0, updatedAt: null });
    apiRequestMock.mockRejectedValueOnce(Object.assign(new Error('409'), {
      status: 409,
      body: { toolKey: 'k', state: { rows: [], step: 9 }, revision: 4, updatedAt: 'x' },
    }));
    const restore = vi.fn();
    const { result, rerender } = renderHook(
      (props: { state: DemoState }) => useToolStateAutosave({
        toolKey: 'k', state: props.state, restore, debounceMs: 5,
      }),
      { wrapper, initialProps: { state: { rows: [], step: 0 } as DemoState } },
    );
    await waitFor(() => expect(result.current.status).toBe('idle'));
    rerender({ state: { rows: [], step: 1 } });
    await waitFor(() => expect(result.current.status).toBe('conflict'));
    expect(localStorage.getItem(toolStateRecoveryKey(currentOwnerId, 'k'))).toContain('"step":1');

    act(() => result.current.useServerVersion());
    expect(restore).toHaveBeenLastCalledWith({ rows: [], step: 9 });
    expect(localStorage.getItem(toolStateRecoveryKey(currentOwnerId, 'k'))).toBeNull();
    rerender({ state: { rows: [], step: 9 } });

    // A fresh conflict may instead be explicitly kept, using its authoritative
    // revision as the intentional CAS precondition.
    rerender({ state: { rows: [], step: 2 } });
    apiRequestMock.mockRejectedValueOnce(Object.assign(new Error('409'), {
      status: 409,
      body: { toolKey: 'k', state: { rows: [], step: 10 }, revision: 5, updatedAt: 'x' },
    }));
    await waitFor(() => expect(result.current.status).toBe('conflict'));
    apiRequestMock.mockResolvedValueOnce({
      json: async () => ({ toolKey: 'k', state: {}, revision: 6, updatedAt: 'x' }),
    });
    act(() => result.current.keepMine());
    await waitFor(() => expect(result.current.status).toBe('saved'));
    expect(apiRequestMock.mock.calls.at(-1)?.[2]).toEqual({
      state: { rows: [], step: 2 },
      expectedRevision: 5,
    });
  });

  it('treats a 409 with the same recovered snapshot as an acknowledgement', async () => {
    queryFnMock.mockResolvedValue({ toolKey: 'k', state: null, revision: 0, updatedAt: null });
    localStorage.setItem(
      toolStateRecoveryKey(currentOwnerId, 'k'),
      JSON.stringify({
        version: 2,
        ownerId: currentOwnerId,
        toolKey: 'k',
        expectedRevision: 0,
        state: { rows: [], step: 4 },
        savedAt: new Date().toISOString(),
      }),
    );
    apiRequestMock.mockRejectedValueOnce(Object.assign(new Error('409'), {
      status: 409,
      body: {
        toolKey: 'k',
        state: { rows: [], step: 4 },
        revision: 1,
        updatedAt: 'x',
      },
    }));

    const { result } = renderHook(() => {
      const [current, setCurrent] = useState<DemoState>({ rows: [], step: 0 });
      return useToolStateAutosave({
        toolKey: 'k',
        state: current,
        restore: setCurrent,
        debounceMs: 5,
      });
    }, { wrapper });

    await waitFor(() => expect(result.current.status).toBe('saved'));
    expect(localStorage.getItem(toolStateRecoveryKey(currentOwnerId, 'k'))).toBeNull();
    expect(result.current.status).not.toBe('conflict');
  });

  it('never restores or writes another account recovery snapshot', async () => {
    queryFnMock.mockResolvedValue({ toolKey: 'k', state: null, revision: 0, updatedAt: null });
    apiRequestMock.mockRejectedValueOnce(new Error('offline'));

    const first = renderHook(
      (props: { state: DemoState }) =>
        useToolStateAutosave({
          toolKey: 'k',
          state: props.state,
          restore: vi.fn(),
          debounceMs: 5,
        }),
      { wrapper, initialProps: { state: { rows: [], step: 0 } as DemoState } },
    );
    await waitFor(() => expect(first.result.current.status).toBe('idle'));
    first.rerender({ state: { rows: [{ id: 'private-a' }], step: 7 } });
    await waitFor(() => expect(first.result.current.status).toBe('error'));
    first.unmount();

    const ownerAKey = toolStateRecoveryKey('user-a', 'k');
    expect(localStorage.getItem(ownerAKey)).toContain('private-a');

    currentOwnerId = 'user-b';
    apiRequestMock.mockClear();
    const restoreB = vi.fn();
    const second = renderHook(
      () =>
        useToolStateAutosave({
          toolKey: 'k',
          state: { rows: [], step: 0 } as DemoState,
          restore: restoreB,
          debounceMs: 5,
        }),
      { wrapper },
    );

    await waitFor(() => expect(second.result.current.status).toBe('idle'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(restoreB).not.toHaveBeenCalled();
    expect(apiRequestMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(toolStateRecoveryKey('user-b', 'k'))).toBeNull();
    expect(localStorage.getItem(ownerAKey)).toContain('private-a');
  });
});
