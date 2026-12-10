import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { BulkActionsBar } from './BulkActions';

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

vi.mock('@/components/ui/checkbox', () => ({
  Checkbox: (props: any) => <input type="checkbox" {...props} />,
}));

vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: any) => <div>{children}</div>,
  DropdownMenuContent: ({ children }: any) => <div>{children}</div>,
  DropdownMenuItem: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuTrigger: ({ children }: any) => <div>{children}</div>,
  DropdownMenuSub: ({ children }: any) => <div>{children}</div>,
  DropdownMenuSubContent: ({ children }: any) => <div>{children}</div>,
  DropdownMenuSubTrigger: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('@/components/ui/alert-dialog', () => ({
  AlertDialog: ({ children }: any) => <div>{children}</div>,
  AlertDialogAction: ({ children, ...props }: any) => <button {...props}>{children}</button>,
  AlertDialogCancel: ({ children, ...props }: any) => <button {...props}>{children}</button>,
  AlertDialogContent: ({ children }: any) => <div>{children}</div>,
  AlertDialogDescription: ({ children }: any) => <p>{children}</p>,
  AlertDialogFooter: ({ children }: any) => <div>{children}</div>,
  AlertDialogHeader: ({ children }: any) => <div>{children}</div>,
  AlertDialogTitle: ({ children }: any) => <h2>{children}</h2>,
}));

vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}));

const mockProps = {
  totalItems: 10,
  selectedIds: new Set<string>(),
  onSelectAll: vi.fn(),
  onDeselectAll: vi.fn(),
  onDeleteSelected: vi.fn(),
  onChangePriority: vi.fn(),
  onChangeCategory: vi.fn(),
  onDownloadSelected: vi.fn(),
  availableCategories: ['Clinical', 'Finance'],
  hasCompletedSelected: false,
};

describe('BulkActionsBar', () => {
  it('renders the bar when items are selected', () => {
    render(<BulkActionsBar {...mockProps} selectedIds={new Set(['1'])} />);
    expect(screen.getByTestId('bulk-actions-bar')).toBeInTheDocument();
  });

  it('renders nothing when no items are selected', () => {
    // The bar is intentionally hidden (returns null) with an empty selection.
    const { container } = render(<BulkActionsBar {...mockProps} />);
    expect(container.innerHTML).toBe('');
  });

  it('shows the selected count', () => {
    render(<BulkActionsBar {...mockProps} selectedIds={new Set(['1', '2'])} />);
    expect(screen.getByText('2 of 10 selected')).toBeInTheDocument();
  });

  it('shows the select-all checkbox', () => {
    render(<BulkActionsBar {...mockProps} selectedIds={new Set(['1'])} />);
    expect(screen.getByTestId('checkbox-select-all')).toBeInTheDocument();
  });

  it('calls onDeselectAll when the clear button is clicked', () => {
    render(<BulkActionsBar {...mockProps} selectedIds={new Set(['1'])} />);
    const clearBtn = screen.getByTestId('button-deselect-all');
    fireEvent.click(clearBtn);
    expect(mockProps.onDeselectAll).toHaveBeenCalled();
  });
});
