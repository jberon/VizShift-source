import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useIsMobile } from './use-mobile';

describe('useIsMobile', () => {
  let listeners: Array<() => void>;

  beforeEach(() => {
    listeners = [];
    vi.restoreAllMocks();
  });

  function mockMatchMedia(matches: boolean) {
    const mql = {
      matches,
      addEventListener: vi.fn((_event: string, handler: () => void) => {
        listeners.push(handler);
      }),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('matchMedia', vi.fn(() => mql));
    return mql;
  }

  it('returns false when window width is >= 768', () => {
    mockMatchMedia(false);
    Object.defineProperty(window, 'innerWidth', { value: 1024, writable: true });

    const { result } = renderHook(() => useIsMobile());
    expect(result.current).toBe(false);
  });

  it('returns true when window width is < 768', () => {
    mockMatchMedia(true);
    Object.defineProperty(window, 'innerWidth', { value: 500, writable: true });

    const { result } = renderHook(() => useIsMobile());
    expect(result.current).toBe(true);
  });

  it('updates when media query changes', () => {
    const mql = mockMatchMedia(false);
    Object.defineProperty(window, 'innerWidth', { value: 1024, writable: true });

    const { result } = renderHook(() => useIsMobile());
    expect(result.current).toBe(false);

    act(() => {
      Object.defineProperty(window, 'innerWidth', { value: 500, writable: true });
      listeners.forEach((fn) => fn());
    });

    expect(result.current).toBe(true);
  });

  it('cleans up event listener on unmount', () => {
    const mql = mockMatchMedia(false);
    Object.defineProperty(window, 'innerWidth', { value: 1024, writable: true });

    const { unmount } = renderHook(() => useIsMobile());
    unmount();

    expect(mql.removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
  });
});
