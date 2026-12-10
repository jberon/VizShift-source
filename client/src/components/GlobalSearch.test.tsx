import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { GlobalSearch } from './GlobalSearch';

vi.mock('wouter', () => ({
  useLocation: () => ['/dashboard', vi.fn()],
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: [], isLoading: false, error: null }),
}));

vi.mock('@/components/ui/input', () => ({
  Input: (props: any) => <input {...props} />,
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/command', () => ({
  Command: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CommandEmpty: ({ children }: any) => <div>{children}</div>,
  CommandGroup: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CommandInput: (props: any) => <input data-testid="input-global-search" {...props} />,
  CommandItem: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CommandList: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: any) => <div>{children}</div>,
  PopoverContent: ({ children }: any) => <div>{children}</div>,
  PopoverTrigger: ({ children }: any) => <div>{children}</div>,
}));

describe('GlobalSearch', () => {
  it('renders without crashing', () => {
    render(<GlobalSearch />);
    expect(screen.getByTestId('button-global-search')).toBeInTheDocument();
  });

  it('shows search placeholder', () => {
    render(<GlobalSearch />);
    expect(screen.getByText('Search...')).toBeInTheDocument();
  });

  it('shows keyboard shortcut', () => {
    render(<GlobalSearch />);
    expect(screen.getByText('⌘K')).toBeInTheDocument();
  });
});
