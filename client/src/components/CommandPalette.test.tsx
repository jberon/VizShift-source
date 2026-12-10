import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CommandPalette, CommandPaletteTrigger } from './CommandPalette';

vi.mock('wouter', () => ({
  useLocation: () => ['/dashboard', vi.fn()],
}));

// Task #517 — the palette gates admin-only commands on the REAL session
// admin check; the hook is mocked so each test controls the verdict.
const adminState = vi.hoisted(() => ({ isAdmin: false }));
vi.mock('@/hooks/use-is-admin', () => ({
  useIsAdmin: () => adminState.isAdmin,
}));

vi.mock('@/components/ui/command', () => ({
  CommandDialog: ({ children, ...props }: any) => props.open ? <div data-testid="command-dialog" {...props}>{children}</div> : null,
  CommandEmpty: ({ children }: any) => <div>{children}</div>,
  CommandGroup: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CommandInput: (props: any) => <input {...props} />,
  CommandItem: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CommandList: ({ children }: any) => <div>{children}</div>,
  CommandSeparator: () => <hr />,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

describe('CommandPaletteTrigger', () => {
  it('renders without crashing', () => {
    render(<CommandPaletteTrigger />);
    expect(screen.getByTestId('button-command-palette')).toBeInTheDocument();
  });

  it('shows keyboard shortcut hint', () => {
    render(<CommandPaletteTrigger />);
    expect(screen.getByTestId('button-command-palette')).toHaveTextContent('⌘K');
  });
});

describe('CommandPalette admin gating (Task #517)', () => {
  beforeEach(() => {
    adminState.isAdmin = false;
  });

  function openPalette() {
    fireEvent.keyDown(document, { key: 'k', metaKey: true });
  }

  it('omits admin-only commands for a non-admin session', () => {
    render(<CommandPalette />);
    openPalette();
    expect(screen.getByTestId('command-dialog')).toBeInTheDocument();
    expect(screen.queryByTestId('command-item-users-&-invitations')).toBeNull();
    expect(screen.queryByTestId('command-item-data-connections')).toBeNull();
    expect(screen.queryByTestId('command-item-data-movement')).toBeNull();
    expect(screen.queryByTestId('command-item-phi-policy')).toBeNull();
    // Non-admin-only entries (including the Admin group's Go-Live Cockpit)
    // and reference guides stay available.
    expect(screen.getByTestId('command-item-go-live-cockpit')).toBeInTheDocument();
    expect(screen.getByTestId('command-item-command-center')).toBeInTheDocument();
    expect(screen.getByTestId('command-item-data-movement-guide')).toBeInTheDocument();
  });

  it('keeps admin-only commands for an admin session', () => {
    adminState.isAdmin = true;
    render(<CommandPalette />);
    openPalette();
    expect(screen.getByTestId('command-item-users-&-invitations')).toBeInTheDocument();
    expect(screen.getByTestId('command-item-data-connections')).toBeInTheDocument();
    expect(screen.getByTestId('command-item-data-movement')).toBeInTheDocument();
    expect(screen.getByTestId('command-item-phi-policy')).toBeInTheDocument();
    expect(screen.getByTestId('command-item-go-live-cockpit')).toBeInTheDocument();
  });
});
