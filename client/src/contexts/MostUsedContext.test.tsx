import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { MostUsedProvider, useMostUsed } from './MostUsedContext';

describe('MostUsedContext', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <MostUsedProvider>{children}</MostUsedProvider>
  );

  it('initializes with default pages when no localStorage data', () => {
    const { result } = renderHook(() => useMostUsed(), { wrapper });
    expect(result.current.mostUsedPages.length).toBeGreaterThan(0);
    expect(result.current.mostUsedPages[0].url).toBe('/command-center');
  });

  it('loads pages from localStorage and merges defaults when version matches', () => {
    const stored = [
      { url: '/test', title: 'Test', count: 50, lastVisited: new Date().toISOString() },
      { url: '/a', title: 'A', count: 40, lastVisited: new Date().toISOString() },
      { url: '/b', title: 'B', count: 30, lastVisited: new Date().toISOString() },
      { url: '/c', title: 'C', count: 20, lastVisited: new Date().toISOString() },
      { url: '/d', title: 'D', count: 10, lastVisited: new Date().toISOString() },
    ];
    localStorage.setItem('vizshift-most-used-pages', JSON.stringify(stored));
    localStorage.setItem('vizshift-most-used-version', '2');

    const { result } = renderHook(() => useMostUsed(), { wrapper });
    expect(result.current.mostUsedPages[0].url).toBe('/test');
  });

  it('falls back to defaults when localStorage has empty array', () => {
    localStorage.setItem('vizshift-most-used-pages', JSON.stringify([]));

    const { result } = renderHook(() => useMostUsed(), { wrapper });
    expect(result.current.mostUsedPages.length).toBeGreaterThan(0);
  });

  it('falls back to defaults when localStorage has invalid JSON', () => {
    localStorage.setItem('vizshift-most-used-pages', 'not-json');

    const { result } = renderHook(() => useMostUsed(), { wrapper });
    expect(result.current.mostUsedPages.length).toBeGreaterThan(0);
  });

  it('tracks a new page visit', () => {
    const { result } = renderHook(() => useMostUsed(), { wrapper });

    act(() => {
      result.current.trackPageVisit('/new-page', 'New Page');
    });

    const found = result.current.mostUsedPages.find((p) => p.url === '/new-page');
    expect(found).toBeTruthy();
    expect(found?.count).toBe(1);
  });

  it('increments count for existing page', () => {
    const stored = [
      { url: '/test', title: 'Test', count: 3, lastVisited: new Date().toISOString() },
      { url: '/a', title: 'A', count: 10, lastVisited: new Date().toISOString() },
      { url: '/b', title: 'B', count: 8, lastVisited: new Date().toISOString() },
      { url: '/c', title: 'C', count: 6, lastVisited: new Date().toISOString() },
      { url: '/d', title: 'D', count: 4, lastVisited: new Date().toISOString() },
    ];
    localStorage.setItem('vizshift-most-used-pages', JSON.stringify(stored));
    localStorage.setItem('vizshift-most-used-version', '2');

    const { result } = renderHook(() => useMostUsed(), { wrapper });

    act(() => {
      result.current.trackPageVisit('/test', 'Test');
    });

    const found = result.current.mostUsedPages.find((p) => p.url === '/test');
    expect(found?.count).toBe(4);
  });

  it('does not track root path', () => {
    const { result } = renderHook(() => useMostUsed(), { wrapper });
    const initialLength = result.current.mostUsedPages.length;

    act(() => {
      result.current.trackPageVisit('/', 'Home');
    });

    expect(result.current.mostUsedPages.find((p) => p.url === '/')).toBeUndefined();
  });

  it('does not track landing path', () => {
    const { result } = renderHook(() => useMostUsed(), { wrapper });

    act(() => {
      result.current.trackPageVisit('/landing', 'Landing');
    });

    expect(result.current.mostUsedPages.find((p) => p.url === '/landing')).toBeUndefined();
  });

  it('sorts pages by count descending', () => {
    const stored = [
      { url: '/low', title: 'Low', count: 1, lastVisited: new Date().toISOString() },
      { url: '/high', title: 'High', count: 99, lastVisited: new Date().toISOString() },
      { url: '/a', title: 'A', count: 50, lastVisited: new Date().toISOString() },
      { url: '/b', title: 'B', count: 40, lastVisited: new Date().toISOString() },
      { url: '/c', title: 'C', count: 30, lastVisited: new Date().toISOString() },
    ];
    localStorage.setItem('vizshift-most-used-pages', JSON.stringify(stored));
    localStorage.setItem('vizshift-most-used-version', '2');

    const { result } = renderHook(() => useMostUsed(), { wrapper });

    act(() => {
      result.current.trackPageVisit('/low', 'Low');
    });

    expect(result.current.mostUsedPages[0].url).toBe('/high');
  });

  it('getMostUsed returns limited results', () => {
    const { result } = renderHook(() => useMostUsed(), { wrapper });

    const top3 = result.current.getMostUsed(3);
    expect(top3.length).toBeLessThanOrEqual(3);
  });

  it('getMostUsed defaults to 5', () => {
    const { result } = renderHook(() => useMostUsed(), { wrapper });

    const top = result.current.getMostUsed();
    expect(top.length).toBe(5);
  });

  it('clamps count values between 1 and 100', () => {
    const stored = [
      { url: '/over', title: 'Over', count: 200, lastVisited: new Date().toISOString() },
      { url: '/under', title: 'Under', count: -5, lastVisited: new Date().toISOString() },
      { url: '/a', title: 'A', count: 10, lastVisited: new Date().toISOString() },
      { url: '/b', title: 'B', count: 8, lastVisited: new Date().toISOString() },
      { url: '/c', title: 'C', count: 5, lastVisited: new Date().toISOString() },
    ];
    localStorage.setItem('vizshift-most-used-pages', JSON.stringify(stored));
    localStorage.setItem('vizshift-most-used-version', '2');

    const { result } = renderHook(() => useMostUsed(), { wrapper });

    const overPage = result.current.mostUsedPages.find((p) => p.url === '/over');
    const underPage = result.current.mostUsedPages.find((p) => p.url === '/under');
    expect(overPage?.count).toBe(100);
    expect(underPage?.count).toBe(1);
  });

  it('persists changes to localStorage', () => {
    const { result } = renderHook(() => useMostUsed(), { wrapper });

    act(() => {
      result.current.trackPageVisit('/tracked', 'Tracked');
    });

    const stored = JSON.parse(localStorage.getItem('vizshift-most-used-pages') || '[]');
    expect(stored.find((p: any) => p.url === '/tracked')).toBeTruthy();
  });

  it('throws when used outside provider', () => {
    expect(() => {
      renderHook(() => useMostUsed());
    }).toThrow('useMostUsed must be used within MostUsedProvider');
  });
});
