import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ConversionQueue } from './ConversionQueue';
import type { ConversionJob } from '@shared/schema';

// The virtualizer is mocked to yield two rows so the job-card path renders
// deterministically without a real scroll container / layout in jsdom.
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: () => ({
    getVirtualItems: () => [
      { index: 0, start: 0, key: 'v0', size: 100 },
      { index: 1, start: 100, key: 'v1', size: 100 },
    ],
    getTotalSize: () => 200,
    measureElement: vi.fn(),
  }),
}));

// The component reads worker thresholds from /api/config via useQuery; return
// undefined so it falls back to its built-in defaults.
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined }),
}));

vi.mock('@/components/ui/card', () => ({
  Card: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardHeader: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardTitle: ({ children, ...props }: any) => <h3 {...props}>{children}</h3>,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/progress', () => ({
  Progress: (props: any) => <div data-testid="progress" {...props} />,
}));

vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: any) => <div>{children}</div>,
  DropdownMenuContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  DropdownMenuItem: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  DropdownMenuTrigger: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}));

vi.mock('date-fns', () => ({
  formatDistanceToNow: () => '2 hours ago',
}));

vi.mock('./FavoriteButton', () => ({
  FavoriteButton: ({ id }: any) => <button data-testid={`favorite-${id}`}>Fav</button>,
}));

function makeJob(overrides: Partial<ConversionJob> = {}): ConversionJob {
  return {
    id: 'job-1',
    name: 'Sales Dashboard',
    status: 'completed',
    priority: 'normal',
    progress: 100,
    sourceFileName: 'sales.qvf',
    sourceFileSize: 1024,
    sourceFileType: 'qvf',
    sourceFilePath: '/tmp/sales.qvf',
    outputFileName: 'sales.pbix',
    outputFilePath: '/tmp/sales.pbix',
    recordCount: 100,
    fieldCount: 10,
    errorMessage: null,
    conversionReport: null,
    department: null,
    submittedBy: null,
    tags: null,
    category: null,
    workerId: null,
    claimedAt: null,
    attemptCount: 0,
    availableAt: null,
    terminalReason: null,
    createdAt: new Date('2026-07-01T00:00:00Z'),
    updatedAt: new Date('2026-07-01T00:00:00Z'),
    completedAt: null,
    ...overrides,
  } as unknown as ConversionJob;
}

const mockProps = {
  jobs: [] as ConversionJob[],
  isLoading: false,
  onViewDetails: vi.fn(),
  onDownload: vi.fn(),
  onDelete: vi.fn(),
  onRetry: vi.fn(),
};

describe('ConversionQueue', () => {
  it('shows the loading skeleton while jobs are being fetched', () => {
    render(<ConversionQueue {...mockProps} isLoading={true} />);
    expect(screen.getByTestId('queue-loading')).toBeInTheDocument();
    expect(screen.getByTestId('job-card-skeleton-0')).toBeInTheDocument();
  });

  it('shows the empty state with an upload call-to-action when there are no jobs', () => {
    render(<ConversionQueue {...mockProps} canEdit />);
    expect(screen.getByTestId('queue-empty')).toBeInTheDocument();
    expect(screen.getByText('No conversions yet')).toBeInTheDocument();
    expect(screen.getByTestId('button-empty-upload')).toBeInTheDocument();
  });

  it('hides the empty-state upload action when edit capability is omitted', () => {
    render(<ConversionQueue {...mockProps} />);
    expect(screen.getByTestId('queue-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('button-empty-upload')).not.toBeInTheDocument();
  });

  it('renders a card per job with the queue header and count when jobs exist', () => {
    const jobs = [
      makeJob({ id: 'job-1', name: 'Sales Dashboard' }),
      makeJob({ id: 'job-2', name: 'Finance Overview' }),
    ];
    render(<ConversionQueue {...mockProps} jobs={jobs} />);
    expect(screen.getByText('Conversion Queue')).toBeInTheDocument();
    expect(screen.getByText('2 dashboards')).toBeInTheDocument();
    expect(screen.getByTestId('job-card-job-1')).toBeInTheDocument();
    expect(screen.getByTestId('job-card-job-2')).toBeInTheDocument();
    expect(screen.getByText('Sales Dashboard')).toBeInTheDocument();
    expect(screen.getByText('Finance Overview')).toBeInTheDocument();
  });
});
