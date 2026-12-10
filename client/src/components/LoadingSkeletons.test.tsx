import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DashboardSkeleton, TableSkeleton, CardGridSkeleton, DetailPageSkeleton } from './LoadingSkeletons';

vi.mock('@/components/ui/skeleton', () => ({
  Skeleton: (props: any) => <div data-testid="skeleton" {...props} />,
}));

vi.mock('@/components/ui/card', () => ({
  Card: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardHeader: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));

describe('DashboardSkeleton', () => {
  it('renders loading dashboard', () => {
    render(<DashboardSkeleton />);
    expect(screen.getByTestId('loading-dashboard')).toBeInTheDocument();
  });
});

describe('TableSkeleton', () => {
  it('renders loading table', () => {
    render(<TableSkeleton />);
    expect(screen.getByTestId('loading-table')).toBeInTheDocument();
  });

  it('renders with custom rows', () => {
    render(<TableSkeleton rows={3} />);
    expect(screen.getByTestId('loading-table')).toBeInTheDocument();
  });
});

describe('CardGridSkeleton', () => {
  it('renders loading card grid', () => {
    render(<CardGridSkeleton />);
    expect(screen.getByTestId('loading-card-grid')).toBeInTheDocument();
  });

  it('renders with custom count', () => {
    render(<CardGridSkeleton count={4} />);
    expect(screen.getByTestId('loading-card-grid')).toBeInTheDocument();
  });
});

describe('DetailPageSkeleton', () => {
  it('renders loading detail', () => {
    render(<DetailPageSkeleton />);
    expect(screen.getByTestId('loading-detail')).toBeInTheDocument();
  });
});
