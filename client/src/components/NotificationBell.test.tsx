import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NotificationBell } from './NotificationBell';

// Keyed query results: defaults keep every query at `data: []` (legacy
// behavior); tests seed object-shaped payloads per queryKey. Calls are
// captured so gating tests can assert the `enabled` option per query.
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
  useMutation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  QueryClient: class { invalidateQueries() {} setDefaultOptions() {} },
  QueryClientProvider: ({ children }: any) => children,
}));

// NotificationBell imports `pollingInterval` from @/lib/queryClient. That module
// also instantiates a real QueryClient and calls getQueryCache().subscribe() at
// import time, which throws under the mocked react-query above. Mock it so only
// the piece the component actually uses is provided.
vi.mock('@/lib/queryClient', () => ({
  pollingInterval: () => false,
  queryClient: { invalidateQueries: vi.fn() },
}));

vi.mock('lucide-react', () => ({
  Bell: (props: any) => <div data-testid="icon-Bell" {...props} />,
  CheckCircle2: (props: any) => <div data-testid="icon-CheckCircle2" {...props} />,
  XCircle: (props: any) => <div data-testid="icon-XCircle" {...props} />,
  FileText: (props: any) => <div data-testid="icon-FileText" {...props} />,
  Clock: (props: any) => <div data-testid="icon-Clock" {...props} />,
  AlertTriangle: (props: any) => <div data-testid="icon-AlertTriangle" {...props} />,
}));

vi.mock('wouter', () => ({
  Link: ({ children, href, onClick, ...props }: any) => (
    <a href={href} onClick={onClick} {...props}>{children}</a>
  ),
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

vi.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: any) => <div>{children}</div>,
  PopoverContent: ({ children }: any) => <div>{children}</div>,
  PopoverTrigger: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('@/components/ui/scroll-area', () => ({
  ScrollArea: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));

vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}));

vi.mock('date-fns', () => ({
  formatDistanceToNow: () => '5 min ago',
}));

const SUMMARY_KEY = '/api/admin/fabric-movement/summary';

function summaryQueryCall(): { enabled?: boolean } | undefined {
  return queryState.calls.find(
    (c) => String((c as { queryKey?: unknown[] })?.queryKey?.[0]) === SUMMARY_KEY,
  );
}

describe('NotificationBell', () => {
  beforeEach(() => {
    queryState.byKey = {};
    queryState.calls = [];
  });

  it('renders without crashing', () => {
    render(<NotificationBell />);
    expect(screen.getByTestId('button-notifications')).toBeInTheDocument();
  });

  it('renders bell icon', () => {
    render(<NotificationBell />);
    // The Bell icon renders in the trigger button and again in the empty-state
    // placeholder (no notifications), so there is legitimately more than one.
    expect(screen.getAllByTestId('icon-Bell').length).toBeGreaterThan(0);
  });

  // Task #508 — movement attention items from the server summary,
  // sentences rendered verbatim, deep link to the pre-filtered page.
  it('renders movement attention items with the server sentence verbatim', () => {
    const STALE_NOTE =
      'Stale — a converted copy of the source carries timestamp 2026-08-21 06:00:00, later than the verified arrival at 2026-08-20T12:00:00.000Z. The landed data predates the source\'s latest recorded state; re-run the move.';
    const FAILED_NOTE =
      'The last move run failed — Microsoft reported the run did not complete. Open Data Movement for the run details.';
    queryState.byKey['/api/auth/me'] = { role: 'admin' };
    queryState.byKey[SUMMARY_KEY] = {
      ok: true,
      summary: {
        counts: {
          total: 2, verified: 0, stale: 1, landedUnverified: 0, notAssessed: 0,
          runFailed: 1, inFlight: 0, otherOutcome: 0, notMoved: 0,
        },
        attention: {
          stale: [{ id: 'm-1', filenamePattern: 'sales_*.qvd', note: STALE_NOTE }],
          runFailed: [{ id: 'm-2', filenamePattern: 'hr_*.qvd', note: FAILED_NOTE }],
        },
      },
    };
    render(<NotificationBell />);
    const stale = screen.getByTestId('notification-movement-m-1');
    expect(stale.textContent).toContain('sales_*.qvd');
    expect(stale.textContent).toContain(STALE_NOTE);
    expect(stale.closest('a')?.getAttribute('href')).toBe('/admin/data-movement?freshness=stale');
    const failed = screen.getByTestId('notification-movement-m-2');
    expect(failed.textContent).toContain(FAILED_NOTE);
    expect(failed.closest('a')?.getAttribute('href')).toBe('/admin/data-movement');
    // Task #516 — the query ran because the REAL session is admin.
    expect(summaryQueryCall()?.enabled).toBe(true);
  });

  it('shows no movement items when the summary is unavailable', () => {
    // Default mock: data [] — no items fabricated, empty state intact.
    render(<NotificationBell />);
    expect(screen.getByText('No notifications yet')).toBeInTheDocument();
  });

  // Task #516 — non-admin sessions must not poll the admin-only summary
  // endpoint at all: the query mounts disabled, so zero requests fire.
  it('disables the summary query for a non-admin session', () => {
    queryState.byKey['/api/auth/me'] = { role: 'analyst' };
    render(<NotificationBell />);
    expect(summaryQueryCall()?.enabled).toBe(false);
    expect(screen.getByText('No notifications yet')).toBeInTheDocument();
  });
});
