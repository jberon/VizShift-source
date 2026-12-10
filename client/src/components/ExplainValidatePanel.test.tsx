import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ExplainValidatePanel } from './ExplainValidatePanel';

vi.mock('@/components/ui/card', () => ({
  Card: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardDescription: ({ children, ...props }: any) => <p {...props}>{children}</p>,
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

vi.mock('@/components/ui/scroll-area', () => ({
  ScrollArea: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));

vi.mock('@/components/ui/progress', () => ({
  Progress: (props: any) => <div data-testid="progress" {...props} />,
}));

vi.mock('@/components/ui/separator', () => ({
  Separator: (props: any) => <hr {...props} />,
}));

const mockProps = {
  originalExpression: "Sum(Sales)",
  convertedExpression: "SUM(Sales[Amount])",
  conversionSteps: [
    { step: 1, description: "Identify aggregate", before: "Sum(Sales)", after: "SUM(Sales[Amount])" },
  ],
  confidenceScore: 95,
  confidenceLevel: "high" as const,
  confidenceFactors: { patternMatch: 90, complexity: 85, validation: 100 },
  warnings: [],
  testResults: [
    { name: "Syntax Check", status: "pass" as const, message: "Valid DAX syntax" },
  ],
  similarPatterns: [],
};

describe('ExplainValidatePanel', () => {
  it('renders without crashing', () => {
    render(<ExplainValidatePanel {...mockProps} />);
    expect(screen.getByText('Explain & Validate')).toBeInTheDocument();
  });

  it('displays Qlik expression', () => {
    render(<ExplainValidatePanel {...mockProps} />);
    expect(screen.getByText('Sum(Sales)')).toBeInTheDocument();
  });

  it('displays DAX expression', () => {
    render(<ExplainValidatePanel {...mockProps} />);
    expect(screen.getByText('SUM(Sales[Amount])')).toBeInTheDocument();
  });

  it('displays confidence score', () => {
    render(<ExplainValidatePanel {...mockProps} />);
    expect(screen.getByText('95%')).toBeInTheDocument();
  });
});
