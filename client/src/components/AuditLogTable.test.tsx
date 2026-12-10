import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AuditLogTable } from './AuditLogTable';

vi.mock('@/components/ui/card', () => ({
  Card: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardHeader: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardTitle: ({ children, ...props }: any) => <h3 {...props}>{children}</h3>,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

vi.mock('@/components/ui/scroll-area', () => ({
  ScrollArea: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));

vi.mock('@/components/ui/table', () => ({
  Table: ({ children, ...props }: any) => <table {...props}>{children}</table>,
  TableBody: ({ children, ...props }: any) => <tbody {...props}>{children}</tbody>,
  TableCell: ({ children, ...props }: any) => <td {...props}>{children}</td>,
  TableHead: ({ children, ...props }: any) => <th {...props}>{children}</th>,
  TableHeader: ({ children, ...props }: any) => <thead {...props}>{children}</thead>,
  TableRow: ({ children, ...props }: any) => <tr {...props}>{children}</tr>,
}));

vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}));

vi.mock('date-fns', () => ({
  format: (date: any, fmt: string) => '2025-01-01 12:00',
}));

const mockLogs = [
  {
    id: '1',
    action: 'file_uploaded',
    userId: 'user1',
    userName: 'John Doe',
    details: { fileName: 'test.qvd' },
    ipAddress: '127.0.0.1',
    timestamp: new Date('2025-01-01'),
    jobId: 'job1',
  },
  {
    id: '2',
    action: 'conversion_completed',
    userId: 'user2',
    userName: 'Jane Doe',
    details: { fileName: 'report.qvw' },
    ipAddress: '127.0.0.2',
    timestamp: new Date('2025-01-02'),
    jobId: 'job2',
  },
];

describe('AuditLogTable', () => {
  it('renders without crashing', () => {
    render(<AuditLogTable logs={mockLogs as any} isLoading={false} />);
    expect(screen.getByText('Audit Trail')).toBeInTheDocument();
  });

  it('shows loading state', () => {
    render(<AuditLogTable logs={[]} isLoading={true} />);
    expect(screen.getByTestId('audit-log-loading')).toBeInTheDocument();
  });

  it('renders log entries', () => {
    render(<AuditLogTable logs={mockLogs as any} isLoading={false} />);
    expect(screen.getByTestId('audit-log-1')).toBeInTheDocument();
    expect(screen.getByTestId('audit-log-2')).toBeInTheDocument();
  });

  it('shows empty state when no logs', () => {
    render(<AuditLogTable logs={[]} isLoading={false} />);
    expect(screen.getByTestId('audit-log-empty')).toBeInTheDocument();
  });

  // Task #553 (drafts #380/#254) — one unrecognized action value used to
  // crash the map callback (`actionConfig[log.action].icon`) and blank the
  // ENTIRE audit page. Unknown actions must render a generic fallback row
  // while known rows keep rendering beside them.
  describe('unknown-action fallback (Task #553)', () => {
    it('renders a humanized fallback row for an unrecognized action', () => {
      const logs = [
        ...mockLogs,
        {
          id: '3',
          action: 'quantum_flux_reconciled',
          details: null,
          ipAddress: null,
          createdAt: new Date('2025-01-03'),
        },
      ];
      render(<AuditLogTable logs={logs as any} isLoading={false} />);
      expect(screen.getByTestId('audit-log-3')).toBeInTheDocument();
      expect(screen.getByText('Quantum Flux Reconciled')).toBeInTheDocument();
      // Known rows still render beside the unknown one.
      expect(screen.getByTestId('audit-log-1')).toBeInTheDocument();
      expect(screen.getByTestId('audit-log-2')).toBeInTheDocument();
    });

    it('tolerates junk rows — non-object entries, non-string action, malformed details/timestamp', () => {
      const junk = [
        null, // non-object entries are dropped, not crashed on
        'garbage-entry',
        { id: 'j1', action: null, details: 'not-an-object', ipAddress: null, createdAt: null },
        { id: 'j2', action: 42, details: ['array', 'shape'], createdAt: 'garbage-date' },
      ];
      render(<AuditLogTable logs={junk as any} isLoading={false} />);
      expect(screen.getByTestId('audit-log-j1')).toBeInTheDocument();
      expect(screen.getByTestId('audit-log-j2')).toBeInTheDocument();
      expect(screen.getAllByText('Unknown Action')).toHaveLength(2);
      // null/garbage timestamps render as a dash — never the 1970 epoch.
      expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(2);
    });

    it('tolerates a non-array logs payload (error-object response)', () => {
      render(<AuditLogTable logs={{ message: 'boom' } as any} isLoading={false} />);
      expect(screen.getByTestId('audit-log-empty')).toBeInTheDocument();
    });
  });
});
