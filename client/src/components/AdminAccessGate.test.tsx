import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AdminAccessGate, AdminRouteGuard } from './AdminAccessGate';

// Task #517 — the guard decides on the REAL session admin state (mocked
// here so each test controls the verdict / pending flag directly).
const sessionState = vi.hoisted(() => ({ isAdmin: false, isPending: false }));
vi.mock('@/hooks/use-is-admin', () => ({
  useSessionAdminState: () => ({ ...sessionState }),
}));

vi.mock('wouter', () => ({
  Link: ({ children, href, ...props }: any) => (
    <a href={href} {...props}>{children}</a>
  ),
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, asChild, ...props }: any) =>
    asChild ? children : <button {...props}>{children}</button>,
}));

describe('AdminRouteGuard (Task #517)', () => {
  beforeEach(() => {
    sessionState.isAdmin = false;
    sessionState.isPending = false;
  });

  it('renders children untouched when the location is not admin-only', () => {
    render(
      <AdminRouteGuard active={false}>
        <div data-testid="page-content">page</div>
      </AdminRouteGuard>,
    );
    expect(screen.getByTestId('page-content')).toBeInTheDocument();
    expect(screen.queryByTestId('admin-access-gate')).toBeNull();
  });

  it('renders children untouched for an admin session on an admin path', () => {
    sessionState.isAdmin = true;
    render(
      <AdminRouteGuard active={true}>
        <div data-testid="page-content">page</div>
      </AdminRouteGuard>,
    );
    expect(screen.getByTestId('page-content')).toBeInTheDocument();
    expect(screen.queryByTestId('admin-access-gate')).toBeNull();
  });

  it('shows a neutral spinner (never the wall) while the session check is in flight', () => {
    sessionState.isPending = true;
    render(
      <AdminRouteGuard active={true}>
        <div data-testid="page-content">page</div>
      </AdminRouteGuard>,
    );
    expect(screen.getByTestId('admin-gate-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('admin-access-gate')).toBeNull();
    expect(screen.queryByTestId('page-content')).toBeNull();
  });

  it('shows the honest access wall for a resolved non-admin session', () => {
    render(
      <AdminRouteGuard active={true}>
        <div data-testid="page-content">page</div>
      </AdminRouteGuard>,
    );
    expect(screen.getByTestId('admin-access-gate')).toBeInTheDocument();
    expect(screen.getByTestId('text-admin-gate-title')).toHaveTextContent(
      'Admin access required',
    );
    expect(screen.queryByTestId('page-content')).toBeNull();
    expect(screen.queryByTestId('admin-gate-loading')).toBeNull();
  });
});

describe('AdminAccessGate', () => {
  it('offers a way back to the Command Center', () => {
    render(<AdminAccessGate />);
    expect(
      screen.getByTestId('link-admin-gate-command-center').getAttribute('href'),
    ).toBe('/command-center');
  });
});
