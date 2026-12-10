import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DemoModeToggle } from './DemoModeToggle';

const mockToggleDemoMode = vi.fn();
let mockIsDemoMode = false;

vi.mock('@/contexts/DemoModeContext', () => ({
  useDemoMode: () => ({
    isDemoMode: mockIsDemoMode,
    toggleDemoMode: mockToggleDemoMode,
    isLocked: true,
  }),
}));

vi.mock('lucide-react', () => ({
  FlaskConical: (props: any) => <div data-testid="flask-icon" {...props} />,
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: any) => <div>{children}</div>,
  TooltipContent: ({ children }: any) => <div data-testid="tooltip-content">{children}</div>,
  TooltipTrigger: ({ children }: any) => <div>{children}</div>,
}));

describe('DemoModeToggle', () => {
  it('renders button', () => {
    render(<DemoModeToggle />);
    expect(screen.getByTestId('button-demo-mode')).toBeInTheDocument();
  });

  it('calls toggleDemoMode on click', () => {
    render(<DemoModeToggle />);
    fireEvent.click(screen.getByTestId('button-demo-mode'));
    expect(mockToggleDemoMode).toHaveBeenCalled();
  });

  it('shows disable tooltip when demo mode active', () => {
    mockIsDemoMode = true;
    render(<DemoModeToggle />);
    expect(screen.getByText('Disable Demo Mode')).toBeInTheDocument();
  });

  it('shows enable tooltip when demo mode inactive', () => {
    mockIsDemoMode = false;
    render(<DemoModeToggle />);
    expect(screen.getByText('Enable Demo Mode')).toBeInTheDocument();
  });
});
