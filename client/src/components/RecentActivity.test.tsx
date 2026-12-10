import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RecentActivity } from './RecentActivity';

vi.mock('wouter', () => ({
  Link: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

vi.mock('lucide-react', () => ({
  Upload: (props: any) => <div data-testid="icon-Upload" {...props} />,
  CheckCircle2: (props: any) => <div data-testid="icon-CheckCircle2" {...props} />,
  ShieldCheck: (props: any) => <div data-testid="icon-ShieldCheck" {...props} />,
  XCircle: (props: any) => <div data-testid="icon-XCircle" {...props} />,
  Clock: (props: any) => <div data-testid="icon-Clock" {...props} />,
  ArrowRight: (props: any) => <div data-testid="icon-ArrowRight" {...props} />,
  Loader2: (props: any) => <div data-testid="icon-Loader2" {...props} />,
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

vi.mock('@/components/ui/scroll-area', () => ({
  ScrollArea: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));

vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}));

vi.mock('date-fns', () => ({
  formatDistanceToNow: () => '2 hours ago',
}));

const mockJobs = [
  {
    id: '1',
    name: 'Patient Dashboard',
    status: 'completed',
    department: 'Clinical',
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
    progress: 100,
    fileSize: 1024,
    originalFileName: 'patient.qvd',
  },
  {
    id: '2',
    name: 'Finance Report',
    status: 'failed',
    department: 'Finance',
    createdAt: new Date('2025-01-02'),
    updatedAt: new Date('2025-01-02'),
    progress: 50,
    fileSize: 2048,
    originalFileName: 'finance.qvw',
  },
];

describe('RecentActivity', () => {
  it('renders without crashing', () => {
    render(<RecentActivity jobs={[]} isLoading={false} />);
    expect(screen.getByText('Recent Activity')).toBeInTheDocument();
  });

  it('shows loading state', () => {
    render(<RecentActivity jobs={[]} isLoading={true} />);
    expect(screen.getByTestId('icon-Loader2')).toBeInTheDocument();
  });

  it('renders job entries', () => {
    render(<RecentActivity jobs={mockJobs as any} isLoading={false} />);
    expect(screen.getByText('Patient Dashboard')).toBeInTheDocument();
    expect(screen.getByText('Finance Report')).toBeInTheDocument();
  });

  it('shows empty message when no jobs', () => {
    render(<RecentActivity jobs={[]} isLoading={false} />);
    expect(screen.getByText('No recent activity')).toBeInTheDocument();
  });
});
