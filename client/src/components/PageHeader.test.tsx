import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PageHeader } from './PageHeader';

vi.mock('lucide-react', () => ({
  HelpCircle: (props: any) => <div data-testid="help-icon" {...props} />,
}));

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: any) => <div>{children}</div>,
  TooltipContent: ({ children }: any) => <div>{children}</div>,
  TooltipTrigger: ({ children }: any) => <div>{children}</div>,
}));

describe('PageHeader', () => {
  it('renders title', () => {
    render(<PageHeader title="Test Page" />);
    expect(screen.getByTestId('text-page-title')).toHaveTextContent('Test Page');
  });

  it('renders description when provided', () => {
    render(<PageHeader title="Test" description="A test description" />);
    expect(screen.getByTestId('text-page-description')).toHaveTextContent('A test description');
  });

  it('renders without description', () => {
    render(<PageHeader title="Test" />);
    expect(screen.queryByTestId('text-page-description')).not.toBeInTheDocument();
  });

  it('renders icon when provided', () => {
    const MockIcon = (props: any) => <div data-testid="mock-icon" {...props} />;
    render(<PageHeader title="Test" icon={MockIcon as any} />);
    expect(screen.getByTestId('mock-icon')).toBeInTheDocument();
  });

  it('renders actions when provided', () => {
    render(<PageHeader title="Test" actions={<button data-testid="action-btn">Action</button>} />);
    expect(screen.getByTestId('action-btn')).toBeInTheDocument();
    expect(screen.getByTestId('page-header-actions')).toBeInTheDocument();
  });

  it('renders help button when helpText provided', () => {
    render(<PageHeader title="Test" helpText="Some help" />);
    expect(screen.getByTestId('button-page-help')).toBeInTheDocument();
  });
});
