import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DemoModeEmptyState } from './DemoModeEmptyState';

const mockToggleDemoMode = vi.fn();
let mockIsDemoMode = false;

vi.mock('@/contexts/DemoModeContext', () => ({
  useDemoMode: () => ({
    isDemoMode: mockIsDemoMode,
    toggleDemoMode: mockToggleDemoMode,
  }),
}));

vi.mock('lucide-react', () => ({
  Database: (props: any) => <div data-testid="db-icon" {...props} />,
  ToggleRight: (props: any) => <div data-testid="toggle-icon" {...props} />,
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/card', () => ({
  Card: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardDescription: ({ children, ...props }: any) => <p {...props}>{children}</p>,
  CardHeader: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardTitle: ({ children, ...props }: any) => <h3 {...props}>{children}</h3>,
}));

describe('DemoModeEmptyState', () => {
  it('renders when demo mode is off', () => {
    mockIsDemoMode = false;
    render(<DemoModeEmptyState />);
    expect(screen.getByTestId('demo-mode-empty-state')).toBeInTheDocument();
    expect(screen.getByText('No Data Available')).toBeInTheDocument();
  });

  it('does not render when demo mode is on', () => {
    mockIsDemoMode = true;
    const { container } = render(<DemoModeEmptyState />);
    expect(container.innerHTML).toBe('');
  });

  it('renders custom title', () => {
    mockIsDemoMode = false;
    render(<DemoModeEmptyState title="Custom Title" />);
    expect(screen.getByText('Custom Title')).toBeInTheDocument();
  });

  it('shows honest empty-state copy without an enable-demo-mode control', () => {
    mockIsDemoMode = false;
    render(<DemoModeEmptyState featureName="the SLA dashboard" />);
    expect(
      screen.getByText(/Connect your data source to populate the SLA dashboard/i)
    ).toBeInTheDocument();
    expect(screen.queryByTestId('button-enable-demo-mode')).not.toBeInTheDocument();
  });
});
