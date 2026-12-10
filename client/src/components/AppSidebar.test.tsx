import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AppSidebar } from './AppSidebar';

vi.mock('wouter', () => ({
  useLocation: () => ['/dashboard', vi.fn()],
  Link: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

// Keyed query results: defaults keep every query at `data: []` (the
// legacy behavior these smoke tests rely on); individual tests seed
// object-shaped payloads per queryKey. Calls are captured so gating
// tests can assert the `enabled` option a query was mounted with.
const queryState = vi.hoisted(() => ({
  byKey: {} as Record<string, unknown>,
  calls: [] as Array<Record<string, unknown>>,
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: (opts: any) => {
    queryState.calls.push(opts);
    return {
      data: queryState.byKey[String(opts?.queryKey?.[0] ?? '')] ?? [],
      isLoading: false,
      error: null,
    };
  },
}));

// AppSidebar imports `pollingInterval` from @/lib/queryClient, which
// instantiates a real QueryClient at import time — that throws under the
// mocked react-query above, so mock just the pieces used.
vi.mock('@/lib/queryClient', () => ({
  pollingInterval: () => false,
  queryClient: { invalidateQueries: vi.fn() },
}));

vi.mock('@/components/ui/sidebar', () => ({
  Sidebar: ({ children, ...props }: any) => <div data-testid="sidebar" {...props}>{children}</div>,
  SidebarContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  SidebarGroup: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  SidebarGroupContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  SidebarGroupLabel: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  SidebarMenu: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  SidebarMenuButton: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  SidebarMenuItem: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  SidebarHeader: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  SidebarFooter: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));

vi.mock('@/contexts/FavoritesContext', () => ({
  useFavorites: () => ({
    favorites: [],
    isFavorite: () => false,
    toggleFavorite: vi.fn(),
  }),
}));

vi.mock('@/contexts/MostUsedContext', () => ({
  useMostUsed: () => ({
    mostUsedPages: [],
    getMostUsed: vi.fn(() => []),
    trackPageVisit: vi.fn(),
  }),
}));

vi.mock('@/components/ui/collapsible', () => ({
  Collapsible: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CollapsibleContent: ({ children }: any) => <div>{children}</div>,
  CollapsibleTrigger: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

const SUMMARY_KEY = '/api/admin/fabric-movement/summary';

function summaryQueryCall(): { enabled?: boolean } | undefined {
  return queryState.calls.find(
    (c) => String((c as { queryKey?: unknown[] })?.queryKey?.[0]) === SUMMARY_KEY,
  );
}

describe('AppSidebar', () => {
  beforeEach(() => {
    queryState.byKey = {};
    queryState.calls = [];
  });

  it('renders without crashing', () => {
    render(<AppSidebar />);
    expect(screen.getByTestId('sidebar')).toBeInTheDocument();
  });

  it('renders VizShift branding', () => {
    render(<AppSidebar />);
    expect(screen.getByText('VizShift')).toBeInTheDocument();
  });

  it('renders navigation items', () => {
    render(<AppSidebar />);
    expect(screen.getAllByText('Command Center').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Upload Files').length).toBeGreaterThan(0);
  });

  // Task #508 — movement attention badges from SERVER summary counts.
  it('surfaces stale landings and failed moves from the movement summary', () => {
    queryState.byKey['/api/auth/me'] = { role: 'admin' };
    queryState.byKey[SUMMARY_KEY] = {
      ok: true,
      summary: {
        counts: {
          total: 5,
          verified: 1,
          stale: 2,
          landedUnverified: 0,
          notAssessed: 0,
          runFailed: 1,
          inFlight: 0,
          otherOutcome: 0,
          notMoved: 1,
        },
      },
    };
    render(<AppSidebar />);
    const stale = screen.getByTestId('nav-stale-landings');
    expect(stale.textContent).toContain('Stale Landings');
    expect(stale.textContent).toContain('2');
    expect(stale.getAttribute('href')).toBe('/admin/data-movement?freshness=stale');
    const failed = screen.getByTestId('nav-failed-moves');
    expect(failed.textContent).toContain('Failed Moves');
    expect(failed.textContent).toContain('1');
    // Task #516 — the query ran because the REAL session is admin.
    expect(summaryQueryCall()?.enabled).toBe(true);
  });

  it('renders no movement badges when the summary is unavailable', () => {
    // Default mock: data [] for every query — no counts, no badges,
    // never a fabricated zero.
    render(<AppSidebar />);
    expect(screen.queryByTestId('nav-stale-landings')).toBeNull();
    expect(screen.queryByTestId('nav-failed-moves')).toBeNull();
  });

  // Task #516 — non-admin sessions must not poll the admin-only summary
  // endpoint at all: the query mounts disabled, so zero requests fire.
  it('disables the summary query for a non-admin session (no badges, no request)', () => {
    queryState.byKey['/api/auth/me'] = { role: 'viewer' };
    render(<AppSidebar />);
    expect(summaryQueryCall()?.enabled).toBe(false);
    expect(screen.queryByTestId('nav-stale-landings')).toBeNull();
    expect(screen.queryByTestId('nav-failed-moves')).toBeNull();
  });

  // Task #517 — admin-only destinations are hidden from non-admin sessions
  // (real session role via /api/auth/me, never the cosmetic role switcher).
  it('hides admin-only nav entries and search results for a non-admin session', () => {
    queryState.byKey['/api/auth/me'] = { role: 'viewer' };
    render(<AppSidebar />);
    expect(screen.queryByTestId('nav-admin-users')).toBeNull();
    expect(screen.queryByTestId('nav-admin-data-connections')).toBeNull();
    expect(screen.queryByTestId('nav-admin-data-movement')).toBeNull();
    expect(screen.queryByTestId('nav-admin-phi-policy')).toBeNull();
    // The Admin group's non-admin-only entry survives the filter.
    expect(screen.getByTestId('nav-go-live')).toBeInTheDocument();
    // The search index is filtered too: a query matching only admin
    // destinations returns nothing instead of leaking a dead-end link.
    fireEvent.change(screen.getByTestId('input-sidebar-search'), {
      target: { value: 'invitations' },
    });
    expect(screen.queryByTestId('nav-search-admin-users')).toBeNull();
    expect(screen.getByTestId('text-no-results')).toBeInTheDocument();
  });

  it('shows admin-only nav entries (and search hits) for an admin session', () => {
    queryState.byKey['/api/auth/me'] = { role: 'admin' };
    render(<AppSidebar />);
    expect(screen.getByTestId('nav-admin-users')).toBeInTheDocument();
    expect(screen.getByTestId('nav-admin-data-connections')).toBeInTheDocument();
    expect(screen.getByTestId('nav-admin-data-movement')).toBeInTheDocument();
    expect(screen.getByTestId('nav-admin-phi-policy')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('input-sidebar-search'), {
      target: { value: 'invitations' },
    });
    expect(screen.getByTestId('nav-search-admin-users')).toBeInTheDocument();
  });

  it('treats an unresolved session as non-admin for nav visibility', () => {
    // Default mock: every query returns [] — the session is not resolved to
    // an admin, so admin-only entries must not render (fail toward hiding).
    render(<AppSidebar />);
    expect(screen.queryByTestId('nav-admin-users')).toBeNull();
    expect(screen.queryByTestId('nav-admin-data-connections')).toBeNull();
    expect(screen.queryByTestId('nav-admin-data-movement')).toBeNull();
    expect(screen.queryByTestId('nav-admin-phi-policy')).toBeNull();
    expect(screen.getByTestId('nav-go-live')).toBeInTheDocument();
  });
});
