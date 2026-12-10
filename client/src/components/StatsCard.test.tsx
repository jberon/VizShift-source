import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatsCard } from './StatsCard';

vi.mock('lucide-react', () => ({
  TrendingUp: (props: any) => <div data-testid="trending-icon" {...props} />,
}));

vi.mock('@/components/ui/card', () => ({
  Card: ({ children, ...props }: any) => <div data-testid="stats-card" {...props}>{children}</div>,
  CardContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));

vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}));

describe('StatsCard', () => {
  const MockIcon = (props: any) => <div data-testid="stat-icon" {...props} />;

  it('renders title and value', () => {
    render(<StatsCard title="Total Jobs" value={42} icon={MockIcon as any} />);
    expect(screen.getByText('Total Jobs')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
  });

  it('renders string value', () => {
    render(<StatsCard title="Status" value="Active" icon={MockIcon as any} />);
    expect(screen.getByText('Active')).toBeInTheDocument();
  });

  it('renders description when provided', () => {
    render(<StatsCard title="Jobs" value={10} icon={MockIcon as any} description="Last 24 hours" />);
    expect(screen.getByText('Last 24 hours')).toBeInTheDocument();
  });

  it('renders positive trend', () => {
    render(<StatsCard title="Jobs" value={10} icon={MockIcon as any} trend={{ value: 15, isPositive: true }} />);
    expect(screen.getByText('+15%')).toBeInTheDocument();
  });

  it('renders negative trend', () => {
    render(<StatsCard title="Jobs" value={10} icon={MockIcon as any} trend={{ value: 5, isPositive: false }} />);
    expect(screen.getByText('-5%')).toBeInTheDocument();
  });

  it('renders icon', () => {
    render(<StatsCard title="Jobs" value={10} icon={MockIcon as any} />);
    expect(screen.getByTestId('stat-icon')).toBeInTheDocument();
  });
});
