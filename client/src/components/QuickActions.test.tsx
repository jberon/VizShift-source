import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QuickActions } from './QuickActions';

vi.mock('wouter', () => ({
  Link: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: any) => <div>{children}</div>,
  PopoverContent: ({ children }: any) => <div>{children}</div>,
  PopoverTrigger: ({ children }: any) => <div>{children}</div>,
}));

describe('QuickActions', () => {
  it('renders without crashing', () => {
    render(<QuickActions />);
    expect(screen.getByTestId('button-quick-actions')).toBeInTheDocument();
  });

  it('renders action items', () => {
    render(<QuickActions />);
    expect(screen.getByText('Upload Files')).toBeInTheDocument();
    expect(screen.getByText('View Queue')).toBeInTheDocument();
    expect(screen.getByText('Generate Report')).toBeInTheDocument();
  });
});
