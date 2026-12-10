import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MigrationJourneyTracker } from './MigrationJourneyTracker';
import { CANONICAL_MIGRATION_STAGES } from '@/lib/migrationStages';

vi.mock('@/components/ui/card', () => ({
  Card: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardHeader: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardTitle: ({ children, ...props }: any) => <h3 {...props}>{children}</h3>,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

describe('MigrationJourneyTracker', () => {
  it('renders without crashing', () => {
    render(<MigrationJourneyTracker />);
    expect(screen.getByText('Migration Journey')).toBeInTheDocument();
  });

  it('renders all seven canonical stages', () => {
    render(<MigrationJourneyTracker />);
    expect(screen.getByText('Discovery')).toBeInTheDocument();
    expect(screen.getByText('Assessment')).toBeInTheDocument();
    expect(screen.getByText('Planning')).toBeInTheDocument();
    expect(screen.getByText('Conversion')).toBeInTheDocument();
    expect(screen.getByText('Validation')).toBeInTheDocument();
    expect(screen.getByText('Deployment')).toBeInTheDocument();
    expect(screen.getByText('Adoption')).toBeInTheDocument();
  });

  it('stays in lock-step with the canonical stage source', () => {
    render(<MigrationJourneyTracker />);
    for (const stage of CANONICAL_MIGRATION_STAGES) {
      expect(screen.getByText(stage.name)).toBeInTheDocument();
    }
  });

  it('renders with custom phase', () => {
    render(<MigrationJourneyTracker currentPhase="conversion" />);
    expect(screen.getByText('Conversion')).toBeInTheDocument();
  });

  it('renders compact mode', () => {
    render(<MigrationJourneyTracker compact={true} />);
    expect(screen.getByText('Discovery')).toBeInTheDocument();
  });
});
