import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CardSkeleton, TableSkeleton, DashboardSkeleton, ChartSkeleton, ListSkeleton } from './LoadingSkeleton';

vi.mock('@/components/ui/skeleton', () => ({
  Skeleton: (props: any) => <div data-testid="skeleton" {...props} />,
}));

vi.mock('@/components/ui/card', () => ({
  Card: ({ children, ...props }: any) => <div data-testid="card" {...props}>{children}</div>,
  CardContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardHeader: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));

describe('CardSkeleton', () => {
  it('renders without crashing', () => {
    const { container } = render(<CardSkeleton />);
    expect(container.querySelector('[data-testid="card"]')).toBeInTheDocument();
  });
});

describe('TableSkeleton', () => {
  it('renders with default rows', () => {
    const { container } = render(<TableSkeleton />);
    expect(container).toBeTruthy();
  });

  it('renders with custom rows', () => {
    const { container } = render(<TableSkeleton rows={3} />);
    expect(container).toBeTruthy();
  });
});

describe('DashboardSkeleton', () => {
  it('renders loading skeleton', () => {
    render(<DashboardSkeleton />);
    expect(screen.getByTestId('loading-skeleton')).toBeInTheDocument();
  });
});

describe('ChartSkeleton', () => {
  it('renders without crashing', () => {
    const { container } = render(<ChartSkeleton />);
    expect(container).toBeTruthy();
  });
});

describe('ListSkeleton', () => {
  it('renders with default items', () => {
    const { container } = render(<ListSkeleton />);
    expect(container).toBeTruthy();
  });

  it('renders with custom items count', () => {
    const { container } = render(<ListSkeleton items={3} />);
    expect(container).toBeTruthy();
  });
});
