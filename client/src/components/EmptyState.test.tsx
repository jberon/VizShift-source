import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { EmptyState, NoDataEmptyState, NoJobsEmptyState, NoReportsEmptyState, NoSearchResultsEmptyState } from './EmptyState';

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

describe('EmptyState', () => {
  it('renders title and description', () => {
    render(<EmptyState title="No items" description="There are no items to display" />);
    expect(screen.getByTestId('text-empty-title')).toHaveTextContent('No items');
    expect(screen.getByTestId('text-empty-description')).toHaveTextContent('There are no items to display');
  });

  it('renders action button with href', () => {
    render(<EmptyState title="Empty" description="desc" actionLabel="Add Item" actionHref="/add" />);
    expect(screen.getByTestId('button-empty-action')).toHaveTextContent('Add Item');
  });

  it('renders action button with onClick', () => {
    const onClick = vi.fn();
    render(<EmptyState title="Empty" description="desc" actionLabel="Click" onAction={onClick} />);
    fireEvent.click(screen.getByTestId('button-empty-action'));
    expect(onClick).toHaveBeenCalled();
  });

  it('renders card variant', () => {
    render(<EmptyState title="Card" description="desc" variant="card" />);
    expect(screen.getByTestId('text-empty-title')).toBeInTheDocument();
  });

  it('renders inline variant', () => {
    render(<EmptyState title="Inline" description="desc" variant="inline" />);
    expect(screen.getByTestId('empty-state-inline')).toBeInTheDocument();
  });
});

describe('NoDataEmptyState', () => {
  it('renders', () => {
    render(<NoDataEmptyState />);
    expect(screen.getByText('No Data Available')).toBeInTheDocument();
  });
});

describe('NoJobsEmptyState', () => {
  it('renders', () => {
    render(<NoJobsEmptyState />);
    expect(screen.getByText('No Conversions Yet')).toBeInTheDocument();
  });
});

describe('NoReportsEmptyState', () => {
  it('renders', () => {
    render(<NoReportsEmptyState />);
    expect(screen.getByText('No Reports Available')).toBeInTheDocument();
  });
});

describe('NoSearchResultsEmptyState', () => {
  it('renders with search term', () => {
    render(<NoSearchResultsEmptyState searchTerm="test" />);
    expect(screen.getByText('No Results Found')).toBeInTheDocument();
  });
});
