import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { HelpTooltip, MetricHelpTooltip, metricHelp } from './HelpTooltip';

vi.mock('lucide-react', () => ({
  HelpCircle: (props: any) => <div data-testid="help-icon" {...props} />,
}));

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: any) => <div>{children}</div>,
  TooltipContent: ({ children }: any) => <div data-testid="tooltip-content">{children}</div>,
  TooltipTrigger: ({ children }: any) => <div>{children}</div>,
}));

describe('HelpTooltip', () => {
  it('renders without crashing', () => {
    render(<HelpTooltip content="Test help text" />);
    expect(screen.getByTestId('help-tooltip-trigger')).toBeInTheDocument();
  });

  it('displays help content', () => {
    render(<HelpTooltip content="This is help text" />);
    expect(screen.getByText('This is help text')).toBeInTheDocument();
  });

  it('has aria-label for accessibility', () => {
    render(<HelpTooltip content="Accessible help" />);
    expect(screen.getByLabelText('Help information')).toBeInTheDocument();
  });
});

describe('MetricHelpTooltip', () => {
  it('renders with valid metric key', () => {
    render(<MetricHelpTooltip metric="adoption-score" />);
    expect(screen.getByTestId('help-tooltip-trigger')).toBeInTheDocument();
  });
});

describe('metricHelp', () => {
  it('contains expected metric keys', () => {
    expect(metricHelp['adoption-score']).toBeDefined();
    expect(metricHelp['conversion-rate']).toBeDefined();
    expect(metricHelp['roi']).toBeDefined();
  });
});
