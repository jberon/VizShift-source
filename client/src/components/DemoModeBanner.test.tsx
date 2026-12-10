import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DemoModeBanner } from './DemoModeBanner';

const mockToggleDemoMode = vi.fn();
let mockIsDemoMode = true;
let mockIsLocked = false;

vi.mock('@/contexts/DemoModeContext', () => ({
  useDemoMode: () => ({
    isDemoMode: mockIsDemoMode,
    isLocked: mockIsLocked,
    toggleDemoMode: mockToggleDemoMode,
    refresh: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock('lucide-react', () => ({
  FlaskConical: (props: any) => <div data-testid="flask-icon" {...props} />,
  X: (props: any) => <div data-testid="x-icon" {...props} />,
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

describe('DemoModeBanner', () => {
  it('renders when demo mode is active', () => {
    mockIsDemoMode = true;
    render(<DemoModeBanner />);
    expect(screen.getByText('Demo Mode Active')).toBeInTheDocument();
  });

  it('does not render when demo mode is inactive', () => {
    mockIsDemoMode = false;
    const { container } = render(<DemoModeBanner />);
    expect(container.innerHTML).toBe('');
  });

  it('dismisses locally on close click without toggling demo mode', () => {
    mockIsDemoMode = true;
    mockIsLocked = false;
    const { container } = render(<DemoModeBanner />);
    fireEvent.click(screen.getByTestId('button-close-demo-banner'));
    // Session-local dismiss: banner unmounts, demo mode itself untouched
    // (sample data is managed in Settings, not from the banner).
    expect(container.innerHTML).toBe('');
    expect(mockToggleDemoMode).not.toHaveBeenCalled();
  });

  it('locked portal variant is not dismissible', () => {
    mockIsDemoMode = true;
    mockIsLocked = true;
    render(<DemoModeBanner />);
    expect(screen.getByText('Demo Mode Active')).toBeInTheDocument();
    expect(screen.queryByTestId('button-close-demo-banner')).toBeNull();
  });
});
