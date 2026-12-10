import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { EmptyState, LoadingState, ErrorState, SuccessState, InProgressState } from './StandardizedStates';

vi.mock('wouter', () => ({
  Link: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/card', () => ({
  Card: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));

vi.mock('@/components/ui/skeleton', () => ({
  Skeleton: (props: any) => <div data-testid="skeleton" {...props} />,
}));

describe('EmptyState (Standardized)', () => {
  it('renders with title and description', () => {
    render(<EmptyState title="No data" description="Nothing here" />);
    expect(screen.getByTestId('empty-state')).toBeInTheDocument();
    expect(screen.getByText('No data')).toBeInTheDocument();
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
  });

  it('renders action button', () => {
    const onClick = vi.fn();
    render(<EmptyState title="Empty" description="desc" actionLabel="Add" onAction={onClick} />);
    fireEvent.click(screen.getByTestId('empty-state-action'));
    expect(onClick).toHaveBeenCalled();
  });

  it('renders secondary action', () => {
    const onClick = vi.fn();
    render(<EmptyState title="Empty" description="desc" secondaryActionLabel="Cancel" onSecondaryAction={onClick} />);
    fireEvent.click(screen.getByTestId('empty-state-secondary'));
    expect(onClick).toHaveBeenCalled();
  });

  it('renders with href action', () => {
    render(<EmptyState title="Empty" description="desc" actionLabel="Go" actionHref="/test" />);
    expect(screen.getByTestId('empty-state-action')).toBeInTheDocument();
  });
});

describe('LoadingState', () => {
  it('renders card variant by default', () => {
    render(<LoadingState />);
    expect(screen.getByTestId('loading-state-card')).toBeInTheDocument();
  });

  it('renders table variant', () => {
    render(<LoadingState variant="table" />);
    expect(screen.getByTestId('loading-state-table')).toBeInTheDocument();
  });

  it('renders list variant', () => {
    render(<LoadingState variant="list" />);
    expect(screen.getByTestId('loading-state-list')).toBeInTheDocument();
  });

  it('renders grid variant', () => {
    render(<LoadingState variant="grid" />);
    expect(screen.getByTestId('loading-state-grid')).toBeInTheDocument();
  });

  it('renders stats variant', () => {
    render(<LoadingState variant="stats" />);
    expect(screen.getByTestId('loading-state-stats')).toBeInTheDocument();
  });

  it('renders form variant', () => {
    render(<LoadingState variant="form" />);
    expect(screen.getByTestId('loading-state-form')).toBeInTheDocument();
  });
});

describe('ErrorState', () => {
  it('renders with message', () => {
    render(<ErrorState message="Something broke" />);
    expect(screen.getByTestId('error-state')).toBeInTheDocument();
    expect(screen.getByText('Something broke')).toBeInTheDocument();
  });

  it('renders retry button', () => {
    const onRetry = vi.fn();
    render(<ErrorState message="Error" onRetry={onRetry} />);
    fireEvent.click(screen.getByTestId('error-retry'));
    expect(onRetry).toHaveBeenCalled();
  });

  it('renders go home button', () => {
    const onGoHome = vi.fn();
    render(<ErrorState message="Error" onGoHome={onGoHome} />);
    fireEvent.click(screen.getByTestId('error-go-home'));
    expect(onGoHome).toHaveBeenCalled();
  });

  it('renders custom title', () => {
    render(<ErrorState title="Custom Error" message="Details" />);
    expect(screen.getByText('Custom Error')).toBeInTheDocument();
  });
});

describe('SuccessState', () => {
  it('renders with title and message', () => {
    render(<SuccessState title="Done!" message="Operation completed" />);
    expect(screen.getByTestId('success-state')).toBeInTheDocument();
    expect(screen.getByText('Done!')).toBeInTheDocument();
  });

  it('renders action button', () => {
    const onClick = vi.fn();
    render(<SuccessState title="Done" message="msg" actionLabel="Continue" onAction={onClick} />);
    fireEvent.click(screen.getByTestId('success-action'));
    expect(onClick).toHaveBeenCalled();
  });
});

describe('InProgressState', () => {
  it('renders with title and message', () => {
    render(<InProgressState title="Working..." message="Please wait" />);
    expect(screen.getByTestId('in-progress-state')).toBeInTheDocument();
    expect(screen.getByText('Working...')).toBeInTheDocument();
  });

  it('renders progress bar', () => {
    render(<InProgressState title="Working" message="msg" progress={50} />);
    expect(screen.getByText('50%')).toBeInTheDocument();
  });

  it('renders current step', () => {
    render(<InProgressState title="Working" message="msg" progress={25} currentStep="Step 2 of 4" />);
    expect(screen.getByText('Step 2 of 4')).toBeInTheDocument();
  });

  it('renders cancel button', () => {
    const onCancel = vi.fn();
    render(<InProgressState title="Working" message="msg" onCancel={onCancel} />);
    fireEvent.click(screen.getByTestId('cancel-action'));
    expect(onCancel).toHaveBeenCalled();
  });
});
