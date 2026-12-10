import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConversionReportDialog } from './ConversionReport';

// ConversionReportDialog itself uses TanStack Query (e.g. useQuery for
// /api/auth/me and post-process status), so it must be rendered inside a
// QueryClientProvider. retry:false keeps the (failing-in-jsdom) fetches quiet.
const renderWithClient = (
  ui: any,
  user?: { role: 'viewer' | 'analyst' | 'admin' } | null,
) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (user !== undefined) {
    client.setQueryData(['/api/auth/me'], user);
  }
  return {
    client,
    ...render(
    <QueryClientProvider
      client={client}
    >
      {ui}
    </QueryClientProvider>
    ),
  };
};

vi.mock('./SidecarStatusBanner', () => ({
  SidecarStatusBanner: () => null,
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

vi.mock('@/components/ui/tabs', () => ({
  Tabs: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  TabsContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  TabsList: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  TabsTrigger: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/table', () => ({
  Table: ({ children, ...props }: any) => <table {...props}>{children}</table>,
  TableBody: ({ children, ...props }: any) => <tbody {...props}>{children}</tbody>,
  TableCell: ({ children, ...props }: any) => <td {...props}>{children}</td>,
  TableHead: ({ children, ...props }: any) => <th {...props}>{children}</th>,
  TableHeader: ({ children, ...props }: any) => <thead {...props}>{children}</thead>,
  TableRow: ({ children, ...props }: any) => <tr {...props}>{children}</tr>,
}));

vi.mock('@/components/ui/scroll-area', () => ({
  ScrollArea: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  DialogContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  DialogHeader: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  DialogTitle: ({ children, ...props }: any) => <h2 {...props}>{children}</h2>,
}));

vi.mock('@/components/ui/progress', () => ({
  Progress: (props: any) => <div data-testid="progress" {...props} />,
}));

vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}));

describe('ConversionReportDialog', () => {
  it('returns null when job is null', () => {
    const { container } = renderWithClient(
      <ConversionReportDialog job={null} open={true} onClose={vi.fn()} onDownload={vi.fn()} />
    );
    expect(container.innerHTML).toBe('');
  });

  it('renders with job data', () => {
    const mockJob = {
      id: '1',
      name: 'Test Dashboard',
      status: 'completed',
      fileSize: 1024,
      createdAt: new Date('2025-01-01'),
      updatedAt: new Date('2025-01-01'),
      originalFileName: 'test.qvd',
      sourceFileType: 'qvd',
      conversionReport: null,
    };
    renderWithClient(
      <ConversionReportDialog job={mockJob as any} open={true} onClose={vi.fn()} onDownload={vi.fn()} />
    );
    expect(screen.getByText('Test Dashboard')).toBeInTheDocument();
  });

  // Task #245 — the Date-table refresh-fallback advisory MUST be operator-visible
  // (honesty policy: a fixed-window Date table that can silently drop out-of-range
  // fact rows after refresh is only acceptable if the risk is surfaced, not just
  // persisted in the report JSON / server log).
  it('surfaces the time-intelligence refresh-fallback advisory when present', () => {
    const mockJob = {
      id: '2',
      name: 'Time Intel Dashboard',
      status: 'completed',
      fileSize: 2048,
      recordCount: 1000,
      createdAt: new Date('2025-01-01'),
      updatedAt: new Date('2025-01-01'),
      originalFileName: 'sales.qvd',
      sourceFileType: 'qvd',
      conversionReport: {
        summary: {
          totalFields: 4,
          convertedFields: 4,
          warningsCount: 0,
          errorsCount: 0,
        },
        timeIntelligence: {
          dateTable: {
            name: 'DateTable',
            factTable: 'Sales',
            dateColumn: 'OrderDate',
            fixedWindow: { startYear: 2010, endYear: 2035 },
          },
          rangeDerivation: 'fact_min_max_with_fixed_fallback',
          warnings: ['Verify the calendar range after refresh.'],
          needsReview: true,
        },
      },
    };
    renderWithClient(
      <ConversionReportDialog job={mockJob as any} open={true} onClose={vi.fn()} onDownload={vi.fn()} />
    );
    expect(screen.getByTestId('card-time-intelligence')).toBeInTheDocument();
    expect(screen.getByTestId('badge-time-intel-review')).toBeInTheDocument();
    expect(screen.getByTestId('text-time-intel-range-source')).toHaveTextContent('Sales[OrderDate]');
    expect(screen.getByTestId('text-time-intel-window')).toHaveTextContent('2010');
    expect(screen.getByTestId('text-time-intel-window')).toHaveTextContent('2035');
    expect(screen.getByTestId('text-time-intel-warning-0')).toHaveTextContent(/verify/i);
  });

  // Pure-QVD honesty (#311/#312) — a completed job whose report carries
  // mFidelity placeholder tables ships structure WITHOUT data rows; the
  // verdict must demote from "Ready to use" and say why (architect review
  // asked for this pin).
  const verdictJob = (mFidelity: unknown) => ({
    id: '3',
    name: 'Pure QVD Upload',
    status: 'completed',
    fileSize: 4096,
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
    originalFileName: 'encounter_facts.qvd',
    sourceFileType: 'qvd',
    conversionReport: {
      summary: { totalFields: 2, convertedFields: 2, warningsCount: 0, errorsCount: 0 },
      ...(mFidelity ? { mFidelity } : {}),
    },
  });

  it('demotes the verdict when mFidelity reports placeholder tables', () => {
    renderWithClient(
      <ConversionReportDialog
        job={verdictJob({ counts: { real: 0, placeholder: 1 }, tables: [], dataSources: [] }) as any}
        open={true}
        onClose={vi.fn()}
        onDownload={vi.fn()}
      />
    );
    expect(screen.getAllByText(/Needs your review/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Ready to use/i)).not.toBeInTheDocument();
    expect(
      screen.getAllByText(/carry structure but no data rows until re-pointed at the source/i).length
    ).toBeGreaterThan(0);
  });

  it('keeps "Ready to use" for the same clean job without placeholders (baseline)', () => {
    renderWithClient(
      <ConversionReportDialog
        job={verdictJob(null) as any}
        open={true}
        onClose={vi.fn()}
        onDownload={vi.fn()}
      />
    );
    expect(screen.getAllByText(/Ready to use/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Needs your review/i)).not.toBeInTheDocument();
  });

  it('distrusts a stale clean summary when mFidelity carries parser review evidence', () => {
    renderWithClient(
      <ConversionReportDialog
        job={verdictJob({
          counts: { real: 1, placeholder: 0, manualReview: 0 },
          tables: [],
          dataSources: [],
          parserDiagnostics: [
            { code: 'expression_without_alias', message: 'Computed expression requires AS alias', tableName: 'Sales' },
          ],
          requiresManualReview: true,
        }) as any}
        open={true}
        onClose={vi.fn()}
        onDownload={vi.fn()}
      />
    );
    expect(screen.getAllByText(/Needs your review/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Ready to use/i)).not.toBeInTheDocument();
    expect(screen.getAllByText(/load-script parser finding/i).length).toBeGreaterThan(0);
  });

  it('distrusts a stale clean summary when relationship inference has review evidence', () => {
    const job = verdictJob(null) as any;
    job.conversionReport.relationships = {
      detected: [],
      flagged: [],
      counts: { detected: 0, flagged: 0, requiresManualReview: 1 },
      diagnostics: [{
        code: 'semantic_load_unsupported',
        message: 'MAPPING LOAD was omitted from relationship inference',
        table: 'MapA',
        requiresManualReview: true,
      }],
    };
    renderWithClient(
      <ConversionReportDialog
        job={job}
        open={true}
        onClose={vi.fn()}
        onDownload={vi.fn()}
      />
    );
    expect(screen.getAllByText(/Needs your review/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Ready to use/i)).not.toBeInTheDocument();
    expect(screen.getAllByText(/relationship inference requires manual review/i).length).toBeGreaterThan(0);
  });

  it('shows unknown source types as amber review fallbacks and distrusts a stale zero warning tally', () => {
    const sourceTypeJob = {
      ...verdictJob(null),
      id: 'source-types',
      conversionReport: {
        summary: { totalFields: 2, convertedFields: 2, warningsCount: 0, errorsCount: 0 },
        dataTypeMapping: [
          {
            sourceField: 'Opaque',
            sourceType: 'TEXT',
            targetField: 'Opaque',
            targetType: 'Text',
            sourceTypeMapping: {
              rawSourceType: 'VENDOR_BINARY',
              canonicalType: 'TEXT',
              physicalPowerBIType: 'Text',
              status: 'unknown',
              reason: 'unrecognized_source_type',
            },
          },
          {
            sourceField: 'Name',
            sourceType: 'TEXT',
            targetField: 'Name',
            targetType: 'Text',
            sourceTypeMapping: {
              rawSourceType: 'TEXT',
              canonicalType: 'TEXT',
              physicalPowerBIType: 'Text',
              status: 'known',
              reason: 'explicit_text_display_type',
            },
          },
        ],
        sourceTypeDiagnostics: {
          unknownCount: 1,
          entries: [{
            field: 'Opaque',
            rawSourceType: 'VENDOR_BINARY',
            reason: 'unrecognized_source_type',
            physicalFallback: 'Text',
            requiresManualReview: true,
          }],
          truncated: false,
        },
      },
    };
    const { container } = renderWithClient(
      <ConversionReportDialog
        job={sourceTypeJob as any}
        open={true}
        onClose={vi.fn()}
        onDownload={vi.fn()}
      />,
    );
    expect(screen.getAllByText(/Needs your review/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Ready to use/i)).not.toBeInTheDocument();
    expect(screen.getByText('VENDOR_BINARY')).toBeInTheDocument();
    expect(screen.getByText(/Unknown source type; emitted as Text fallback/i)).toBeInTheDocument();
    expect(screen.getByTestId('mapping-row-0')).toHaveTextContent('Review');
    expect(screen.getByTestId('mapping-row-1')).toHaveTextContent('Ready');
    const button = screen.getByTestId('button-verdict-review');
    expect(button).toHaveTextContent(/Review source types/i);
    fireEvent.click(button);
    expect(container.querySelector('div[value="mappings"]')).toBeTruthy();
  });

  it.each(['admin', 'analyst'] as const)(
    'shows completed-output exports for a signed-in %s',
    async (role) => {
      const { client } = renderWithClient(
        <ConversionReportDialog
          job={verdictJob(null) as any}
          open={true}
          onClose={vi.fn()}
          onDownload={vi.fn()}
        />,
        { role },
      );

      act(() => {
        client.setQueryData(['/api/jobs', '3', 'punch-list'], {
          jobId: '3',
          jobName: 'Pure QVD Upload',
          totalItems: 1,
          countsByCategory: { expression_rewrite: 1 },
          items: [{
            order: 1,
            category: 'expression_rewrite',
            categoryLabel: 'Expressions',
            object: 'Measure',
            why: 'Manual rewrite required',
            action: 'Rewrite the expression',
            tool: 'Power BI Desktop',
            reasons: ['unsupported'],
          }],
          note: 'Review before publishing.',
        });
      });

      expect(screen.getByTestId('button-verdict-download')).toBeInTheDocument();
      expect(screen.getByTestId('button-download-pbix')).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.getByTestId('link-punchlist-md')).toBeInTheDocument();
        expect(screen.getByTestId('link-punchlist-csv')).toBeInTheDocument();
      });
    },
  );

  it('hides every completed-output export for a viewer', async () => {
    const { client } = renderWithClient(
      <ConversionReportDialog
        job={verdictJob(null) as any}
        open={true}
        onClose={vi.fn()}
        onDownload={vi.fn()}
      />,
      { role: 'viewer' },
    );

    act(() => {
      client.setQueryData(['/api/jobs', '3', 'punch-list'], {
        jobId: '3',
        jobName: 'Pure QVD Upload',
        totalItems: 1,
        countsByCategory: {},
        items: [],
        note: 'Review before publishing.',
      });
    });

    expect(screen.queryByTestId('button-verdict-download')).not.toBeInTheDocument();
    expect(screen.queryByTestId('button-download-pbix')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByTestId('link-punchlist-md')).not.toBeInTheDocument();
      expect(screen.queryByTestId('link-punchlist-csv')).not.toBeInTheDocument();
    });
  });

  it('removes export controls immediately when the signed-in account is downgraded', async () => {
    const { client } = renderWithClient(
      <ConversionReportDialog
        job={verdictJob(null) as any}
        open={true}
        onClose={vi.fn()}
        onDownload={vi.fn()}
      />,
      { role: 'admin' },
    );
    act(() => {
      client.setQueryData(['/api/jobs', '3', 'punch-list'], {
        jobId: '3',
        jobName: 'Pure QVD Upload',
        totalItems: 1,
        countsByCategory: { expression_rewrite: 1 },
        items: [{
          order: 1,
          category: 'expression_rewrite',
          categoryLabel: 'Expressions',
          object: 'Measure',
          why: 'Manual rewrite required',
          action: 'Rewrite the expression',
          tool: 'Power BI Desktop',
          reasons: ['unsupported'],
        }],
        note: 'Review before publishing.',
      });
    });
    expect(screen.getByTestId('button-download-pbix')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('link-punchlist-md')).toBeInTheDocument();
      expect(screen.getByTestId('link-punchlist-csv')).toBeInTheDocument();
    });

    act(() => {
      client.setQueryData(['/api/auth/me'], { role: 'viewer' });
    });

    await waitFor(() => {
      expect(screen.queryByTestId('button-verdict-download')).not.toBeInTheDocument();
      expect(screen.queryByTestId('button-download-pbix')).not.toBeInTheDocument();
      expect(screen.queryByTestId('link-punchlist-md')).not.toBeInTheDocument();
      expect(screen.queryByTestId('link-punchlist-csv')).not.toBeInTheDocument();
    });
  });

  // "Review flagged items" used to hardcode the Expressions tab. For a
  // placeholder-table verdict (zero flagged expressions) that landed on an
  // empty flag list — the button looked dead. The target tab must follow the
  // reason for the verdict. (The Tabs mock renders `value` as a DOM attribute,
  // which is how we observe the active tab here.)
  it('routes a placeholder-only verdict to the Data Sources tab', () => {
    const { container } = renderWithClient(
      <ConversionReportDialog
        job={verdictJob({ counts: { real: 0, placeholder: 1 }, tables: [], dataSources: [] }) as any}
        open={true}
        onClose={vi.fn()}
        onDownload={vi.fn()}
      />
    );
    const button = screen.getByTestId('button-verdict-review');
    expect(button).toHaveTextContent(/Review affected tables/i);
    fireEvent.click(button);
    expect(container.querySelector('div[value="datasources"]')).toBeTruthy();
  });

  it('routes a flagged-expressions verdict to the Expressions tab', () => {
    const flaggedJob = {
      ...verdictJob(null),
      id: '4',
      conversionReport: {
        summary: { totalFields: 2, convertedFields: 2, warningsCount: 0, errorsCount: 0 },
        expressionFidelity: {
          total: 3,
          autoTranslated: 2,
          flagged: 1,
          flaggedReasons: { set_analysis: 1 },
        },
      },
    };
    const { container } = renderWithClient(
      <ConversionReportDialog job={flaggedJob as any} open={true} onClose={vi.fn()} onDownload={vi.fn()} />
    );
    const button = screen.getByTestId('button-verdict-review');
    expect(button).toHaveTextContent(/Review flagged items/i);
    fireEvent.click(button);
    expect(container.querySelector('div[value="expressions"]')).toBeTruthy();
  });

  it('routes an unverified-only verdict to the Finish in Power BI checklist', () => {
    const unverifiedJob = {
      ...verdictJob(null),
      id: '7',
      status: 'completed_unverified',
    };
    const { container } = renderWithClient(
      <ConversionReportDialog job={unverifiedJob as any} open={true} onClose={vi.fn()} onDownload={vi.fn()} />
    );
    const button = screen.getByTestId('button-verdict-review');
    expect(button).toHaveTextContent(/See finish checklist/i);
    fireEvent.click(button);
    expect(container.querySelector('div[value="finish-powerbi"]')).toBeTruthy();
  });

  // A failed job's banner used to promise "open the details below" while the
  // Summary tab never showed the persisted error — the verdict must surface
  // the REAL failure reason (e.g. the binary-QVF guidance) right in the banner.
  it('shows the persisted errorMessage in the failed verdict banner', () => {
    const failedJob = {
      ...verdictJob(null),
      id: '5',
      status: 'failed',
      conversionReport: null,
      errorMessage:
        'This looks like a genuine Qlik Sense app export (.qvf), saved in Qlik\'s proprietary binary app format.',
    };
    renderWithClient(
      <ConversionReportDialog job={failedJob as any} open={true} onClose={vi.fn()} onDownload={vi.fn()} />
    );
    expect(screen.getByTestId('text-verdict-detail')).toHaveTextContent(/proprietary binary app format/i);
    expect(screen.queryByText(/Open the details below/i)).not.toBeInTheDocument();
  });

  it('falls back to generic failed copy when no errorMessage was recorded', () => {
    const failedJob = {
      ...verdictJob(null),
      id: '6',
      status: 'failed',
      conversionReport: null,
      errorMessage: null,
    };
    renderWithClient(
      <ConversionReportDialog job={failedJob as any} open={true} onClose={vi.fn()} onDownload={vi.fn()} />
    );
    expect(screen.getByTestId('text-verdict-detail')).toHaveTextContent(
      /failed before a reason could be recorded/i
    );
  });
});
