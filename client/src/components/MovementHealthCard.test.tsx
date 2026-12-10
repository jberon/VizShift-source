/**
 * Task #508 — MovementHealthCard renders the server summary VERBATIM.
 * Honesty edges pinned here:
 *  - no data / error / array-shaped mock → renders nothing (no fake 0s)
 *  - empty estate → the explicit untracked sentence
 *  - landing-facts failure → the caveat sentence, verbatim
 * Task #516 — the summary query is `enabled` only when the REAL session
 * (/api/auth/me) says admin, so non-admin browsers fire zero requests.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MovementHealthCard } from './MovementHealthCard';
import {
  MOVEMENT_UNTRACKED_SENTENCE,
  MOVEMENT_SUMMARY_NOT_ASSESSED_CAVEAT,
  MOVEMENT_SUMMARY_API_PATH,
} from '@shared/movementSummary';

const q = vi.hoisted(() => ({
  state: { data: undefined as unknown, isLoading: false, isError: false },
  // Real-session user seen by the useIsAdmin gate; defaults to admin so the
  // Task #508 rendering tests exercise the enabled path.
  me: { role: 'admin' } as unknown,
  calls: [] as Array<Record<string, unknown>>,
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: (opts: any) => {
    q.calls.push(opts);
    if (String(opts?.queryKey?.[0] ?? '') === '/api/auth/me') {
      return { data: q.me, isLoading: false, isError: false, error: null };
    }
    return { ...q.state, error: null };
  },
}));

vi.mock('@/lib/queryClient', () => ({
  pollingInterval: () => false,
  queryClient: { invalidateQueries: vi.fn() },
}));

vi.mock('wouter', () => ({
  Link: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

function counts(over: Partial<Record<string, number>> = {}) {
  return {
    total: 0,
    verified: 0,
    stale: 0,
    landedUnverified: 0,
    notAssessed: 0,
    runFailed: 0,
    inFlight: 0,
    otherOutcome: 0,
    notMoved: 0,
    ...over,
  };
}

function summaryQueryCall(): { enabled?: boolean } | undefined {
  return q.calls.find(
    (c) => String((c as { queryKey?: unknown[] })?.queryKey?.[0]) === MOVEMENT_SUMMARY_API_PATH,
  );
}

describe('MovementHealthCard', () => {
  beforeEach(() => {
    q.state = { data: undefined, isLoading: false, isError: false };
    q.me = { role: 'admin' };
    q.calls = [];
  });

  it('renders server counts verbatim; stale deep-links to the filtered page', () => {
    q.state.data = {
      ok: true,
      summary: {
        counts: counts({
          total: 9,
          verified: 3,
          stale: 2,
          landedUnverified: 1,
          notAssessed: 1,
          runFailed: 1,
          inFlight: 1,
          notMoved: 0,
        }),
        filterCounts: { stale: 2, fresh: 0, unknown: 4, unassessed: 3 },
        landingFactsUnavailable: false,
        attention: { stale: [], runFailed: [] },
      },
    };
    render(<MovementHealthCard />);
    expect(screen.getByTestId('stat-movement-verified').textContent).toContain('3');
    expect(screen.getByTestId('stat-movement-stale').textContent).toContain('2');
    expect(screen.getByTestId('stat-movement-unverified').textContent).toContain('1');
    expect(screen.getByTestId('stat-movement-not-moved').textContent).toContain('0');
    expect(screen.getByTestId('stat-movement-failed').textContent).toContain('1');
    expect(screen.getByTestId('stat-movement-in-flight').textContent).toContain('1');
    expect(screen.getByTestId('stat-movement-not-assessed').textContent).toContain('1');
    // Zero-count conditional stats stay hidden.
    expect(screen.queryByTestId('stat-movement-other')).toBeNull();
    expect(screen.queryByTestId('text-movement-caveat')).toBeNull();
    expect(screen.getByTestId('link-movement-stale').getAttribute('href')).toBe(
      '/admin/data-movement?freshness=stale',
    );
    expect(screen.getByTestId('link-movement-page').getAttribute('href')).toBe(
      '/admin/data-movement',
    );
  });

  it('shows the explicit untracked sentence for an empty estate — never an empty chart', () => {
    q.state.data = {
      ok: true,
      summary: {
        counts: counts(),
        filterCounts: { stale: 0, fresh: 0, unknown: 0, unassessed: 0 },
        landingFactsUnavailable: false,
        attention: { stale: [], runFailed: [] },
      },
    };
    render(<MovementHealthCard />);
    expect(screen.getByTestId('movement-health-untracked').textContent).toContain(
      MOVEMENT_UNTRACKED_SENTENCE,
    );
  });

  it('renders the landing-facts caveat verbatim when the server flags it', () => {
    q.state.data = {
      ok: true,
      summary: {
        counts: counts({ total: 2, notAssessed: 1, notMoved: 1 }),
        filterCounts: { stale: 0, fresh: 0, unknown: 0, unassessed: 2 },
        landingFactsUnavailable: true,
        attention: { stale: [], runFailed: [] },
      },
    };
    render(<MovementHealthCard />);
    expect(screen.getByTestId('text-movement-caveat').textContent).toContain(
      MOVEMENT_SUMMARY_NOT_ASSESSED_CAVEAT,
    );
  });

  it('renders nothing on error — the card never fabricates', () => {
    q.state.isError = true;
    const { container } = render(<MovementHealthCard />);
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing for array-shaped smoke-mock data', () => {
    q.state.data = [];
    const { container } = render(<MovementHealthCard />);
    expect(container.firstChild).toBeNull();
  });

  // Task #516 — the gate itself: enabled must mirror the REAL session role,
  // so non-admin browsers never fire the admin-only summary request.
  it('enables the summary query for a real admin session', () => {
    render(<MovementHealthCard />);
    expect(summaryQueryCall()?.enabled).toBe(true);
  });

  it.each([
    ['viewer', { role: 'viewer' }],
    ['analyst', { role: 'analyst' }],
    ['signed out (null)', null],
    ['array-shaped smoke mock', []],
  ])('disables the summary query when the session is %s', (_label, me) => {
    q.me = me;
    const { container } = render(<MovementHealthCard />);
    expect(summaryQueryCall()?.enabled).toBe(false);
    // Disabled query → no data → the card renders nothing (never a fake 0).
    expect(container.firstChild).toBeNull();
  });
});
