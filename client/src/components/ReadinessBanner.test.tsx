import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ReadinessBanner } from './ReadinessBanner';

let queryData: Record<string, unknown>;

vi.mock('@tanstack/react-query', () => ({
  useQuery: (opts: any) => {
    if (opts.enabled === false) return { data: undefined };
    const key = Array.isArray(opts.queryKey) ? opts.queryKey[0] : opts.queryKey;
    const raw = queryData[key];
    if (raw === undefined) return { data: undefined };
    return { data: opts.select ? opts.select(raw) : raw };
  },
}));

vi.mock('@/lib/queryClient', () => ({
  pollingInterval: () => false,
}));

vi.mock('wouter', () => ({
  useLocation: () => ['/command-center', vi.fn()],
  Link: ({ children, href, ...props }: any) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('lucide-react', () => ({
  ShieldAlert: (props: any) => <span {...props} />,
  X: (props: any) => <span {...props} />,
}));

const DAY_MS = 24 * 60 * 60 * 1000;
const NEW_KEY = 'vizshift.readinessBanner.dismissedAt';
const LEGACY_KEY = 'qlikshift.readinessBanner.dismissedAt';

describe('ReadinessBanner', () => {
  beforeEach(() => {
    localStorage.clear();
    queryData = {
      '/api/auth/me': { id: 'u1', username: 'ana', role: 'admin' },
      '/api/admin/readiness': {
        total: 10,
        ready: 5,
        blocking: 2,
        acknowledged: 1,
        environment: 'development',
      },
    };
  });

  it('warns an admin about blocking items in development on the Command Center', () => {
    render(<ReadinessBanner />);
    expect(screen.getByTestId('banner-readiness')).toBeInTheDocument();
  });

  it('renders nothing for non-admins', () => {
    queryData['/api/auth/me'] = { id: 'u2', username: 'bo', role: 'analyst' };
    render(<ReadinessBanner />);
    expect(screen.queryByTestId('banner-readiness')).toBeNull();
  });

  describe('pre-rename (QlikShift) carry-over', () => {
    it('honors a fresh legacy dismissal and retires the old key', () => {
      const ts = String(Date.now() - 60_000);
      localStorage.setItem(LEGACY_KEY, ts);
      render(<ReadinessBanner />);
      expect(screen.queryByTestId('banner-readiness')).toBeNull();
      expect(localStorage.getItem(NEW_KEY)).toBe(ts);
      expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    });

    it('imports an EXPIRED legacy dismissal but still shows the banner', () => {
      const staleTs = String(Date.now() - DAY_MS - 60_000);
      localStorage.setItem(LEGACY_KEY, staleTs);
      render(<ReadinessBanner />);
      expect(screen.getByTestId('banner-readiness')).toBeInTheDocument();
      expect(localStorage.getItem(NEW_KEY)).toBe(staleTs);
      expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    });

    it('never lets legacy state overwrite an existing VizShift dismissal', () => {
      const staleNew = String(Date.now() - DAY_MS - 60_000); // expired → banner shows
      const freshLegacy = String(Date.now() - 60_000); // would hide it if adopted
      localStorage.setItem(NEW_KEY, staleNew);
      localStorage.setItem(LEGACY_KEY, freshLegacy);
      render(<ReadinessBanner />);
      expect(screen.getByTestId('banner-readiness')).toBeInTheDocument();
      expect(localStorage.getItem(NEW_KEY)).toBe(staleNew);
      expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    });

    it('discards a non-numeric legacy value', () => {
      localStorage.setItem(LEGACY_KEY, 'yesterday');
      render(<ReadinessBanner />);
      expect(screen.getByTestId('banner-readiness')).toBeInTheDocument();
      expect(localStorage.getItem(NEW_KEY)).toBeNull();
      expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    });
  });
});
