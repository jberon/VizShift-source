import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SampleDataBadge } from './SampleDataBadge';

let mockIsDemoMode = true;

vi.mock('@/contexts/DemoModeContext', () => ({
  useDemoMode: () => ({
    isDemoMode: mockIsDemoMode,
    toggleDemoMode: vi.fn(),
    isLocked: mockIsDemoMode,
  }),
}));

vi.mock('lucide-react', () => ({
  FlaskConical: (props: any) => <div data-testid="flask-icon" {...props} />,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

describe('SampleDataBadge', () => {
  it('renders the "Sample data" label when demo mode is active', () => {
    mockIsDemoMode = true;
    render(<SampleDataBadge />);
    expect(screen.getByTestId('badge-sample-data')).toBeInTheDocument();
    expect(screen.getByText('Sample data')).toBeInTheDocument();
  });

  it('renders nothing when demo mode is inactive', () => {
    mockIsDemoMode = false;
    const { container } = render(<SampleDataBadge />);
    expect(container.innerHTML).toBe('');
  });

  it('honors a custom testId for per-row uniqueness', () => {
    mockIsDemoMode = true;
    render(<SampleDataBadge testId="badge-sample-data-42" />);
    expect(screen.getByTestId('badge-sample-data-42')).toBeInTheDocument();
  });
});
