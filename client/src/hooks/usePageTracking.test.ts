import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const mockTrackPageVisit = vi.fn();

vi.mock('wouter', () => ({
  useLocation: vi.fn(() => ['/dashboard']),
}));

vi.mock('@/contexts/MostUsedContext', () => ({
  useMostUsed: vi.fn(() => ({
    trackPageVisit: mockTrackPageVisit,
    mostUsedPages: [],
    getMostUsed: vi.fn(),
  })),
}));

import { usePageTracking } from './usePageTracking';
import { useLocation } from 'wouter';

describe('usePageTracking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('tracks page visit for known routes', () => {
    renderHook(() => usePageTracking());
    expect(mockTrackPageVisit).toHaveBeenCalledWith('/dashboard', 'Migration Overview');
  });

  it('does not track unknown routes', () => {
    vi.mocked(useLocation).mockReturnValue(['/unknown-page'] as any);

    renderHook(() => usePageTracking());
    expect(mockTrackPageVisit).not.toHaveBeenCalled();
  });

  it('tracks upload page', () => {
    vi.mocked(useLocation).mockReturnValue(['/upload'] as any);

    renderHook(() => usePageTracking());
    expect(mockTrackPageVisit).toHaveBeenCalledWith('/upload', 'Upload Files');
  });

  it('tracks settings page', () => {
    vi.mocked(useLocation).mockReturnValue(['/settings'] as any);

    renderHook(() => usePageTracking());
    expect(mockTrackPageVisit).toHaveBeenCalledWith('/settings', 'Settings');
  });
});
