import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueueFiltersPanel } from './QueueFilters';

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

vi.mock('@/components/ui/input', () => ({
  Input: (props: any) => <input {...props} />,
}));

vi.mock('@/components/ui/label', () => ({
  Label: ({ children, ...props }: any) => <label {...props}>{children}</label>,
}));

vi.mock('@/components/ui/slider', () => ({
  Slider: (props: any) => <div data-testid="slider" {...props} />,
}));

vi.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: any) => <div>{children}</div>,
  PopoverContent: ({ children }: any) => <div>{children}</div>,
  PopoverTrigger: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('@/components/ui/select', () => ({
  Select: ({ children }: any) => <div>{children}</div>,
  SelectContent: ({ children }: any) => <div>{children}</div>,
  SelectItem: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  SelectTrigger: ({ children }: any) => <div>{children}</div>,
  SelectValue: () => <span />,
}));

vi.mock('@/components/ui/calendar', () => ({
  Calendar: (props: any) => <div data-testid="calendar" {...props} />,
}));

vi.mock('@/components/ui/checkbox', () => ({
  Checkbox: (props: any) => <input type="checkbox" {...props} />,
}));

vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}));

vi.mock('date-fns', () => ({
  format: () => '2025-01-01',
}));

const mockFilters = {
  status: [],
  priority: [],
  department: '',
  dateFrom: undefined,
  dateTo: undefined,
  fileSizeMin: 0,
  fileSizeMax: 100,
  tags: [],
  category: '',
};

describe('QueueFiltersPanel', () => {
  it('renders without crashing', () => {
    render(
      <QueueFiltersPanel
        filters={mockFilters}
        onFiltersChange={vi.fn()}
        availableTags={['tag1', 'tag2']}
        availableDepartments={['Clinical', 'Finance']}
        availableCategories={['Category A']}
      />
    );
    expect(screen.getByTestId('button-queue-filters')).toBeInTheDocument();
  });

  it('shows filter button with text', () => {
    render(
      <QueueFiltersPanel
        filters={mockFilters}
        onFiltersChange={vi.fn()}
        availableTags={[]}
        availableDepartments={[]}
        availableCategories={[]}
      />
    );
    expect(screen.getByText('Filters')).toBeInTheDocument();
  });
});
