import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ExportButtons } from './ExportButtons';

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: any) => <div>{children}</div>,
  DropdownMenuContent: ({ children }: any) => <div>{children}</div>,
  DropdownMenuItem: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  DropdownMenuTrigger: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('@/lib/exportUtils', () => ({
  exportToPdf: vi.fn(),
  exportToExcel: vi.fn(),
  exportToPowerPoint: vi.fn(),
}));

vi.mock('@/lib/queryClient', () => ({
  apiRequest: vi.fn().mockResolvedValue({}),
}));

describe('ExportButtons', () => {
  const mockProps = {
    title: 'Test Report',
    headers: ['Name', 'Status'],
    rows: [['Item 1', 'Active'], ['Item 2', 'Inactive']],
  };

  it('renders export button', () => {
    render(<ExportButtons {...mockProps} />);
    expect(screen.getByTestId('button-export')).toBeInTheDocument();
    expect(screen.getByText('Export')).toBeInTheDocument();
  });

  it('renders export menu items', () => {
    render(<ExportButtons {...mockProps} />);
    expect(screen.getByTestId('menu-export-pdf')).toBeInTheDocument();
    expect(screen.getByTestId('menu-export-excel')).toBeInTheDocument();
    expect(screen.getByTestId('menu-export-pptx')).toBeInTheDocument();
  });
});
