import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DataLineageGraph } from './DataLineageGraph';

vi.mock('@/components/ui/card', () => ({
  Card: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardHeader: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardTitle: ({ children, ...props }: any) => <h3 {...props}>{children}</h3>,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

const mockDataSources = [
  { id: '1', name: 'Patient Data', type: 'sql_server' },
  { id: '2', name: 'Claims DB', type: 'oracle' },
];

const mockDashboards = [
  { id: '1', name: 'Patient Overview', department: 'Clinical' },
  { id: '2', name: 'Financial Report', department: 'Finance' },
];

const mockDependencies = [
  { dataSourceId: '1', jobId: '1' },
  { dataSourceId: '2', jobId: '2' },
];

describe('DataLineageGraph', () => {
  it('renders without crashing', () => {
    render(
      <DataLineageGraph
        dataSources={mockDataSources}
        dashboards={mockDashboards}
        dependencies={mockDependencies}
      />
    );
    expect(screen.getByText(/Data Lineage/)).toBeInTheDocument();
  });

  it('renders data source nodes', () => {
    render(
      <DataLineageGraph
        dataSources={mockDataSources}
        dashboards={mockDashboards}
        dependencies={mockDependencies}
      />
    );
    expect(screen.getByText('Patient Data')).toBeInTheDocument();
    expect(screen.getByText('Claims DB')).toBeInTheDocument();
  });

  it('renders dashboard nodes', () => {
    render(
      <DataLineageGraph
        dataSources={mockDataSources}
        dashboards={mockDashboards}
        dependencies={mockDependencies}
      />
    );
    expect(screen.getByText('Patient Overview')).toBeInTheDocument();
    expect(screen.getByText('Financial Report')).toBeInTheDocument();
  });

  it('renders with empty data', () => {
    render(
      <DataLineageGraph
        dataSources={[]}
        dashboards={[]}
        dependencies={[]}
      />
    );
    expect(screen.getByText(/Data Lineage/)).toBeInTheDocument();
  });
});
