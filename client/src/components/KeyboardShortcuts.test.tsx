import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { KeyboardShortcuts } from './KeyboardShortcuts';

const mockSetLocation = vi.fn();

vi.mock('wouter', () => ({
  useLocation: () => ['/dashboard', mockSetLocation],
}));

vi.mock('lucide-react', () => ({
  Keyboard: (props: any) => <div data-testid="keyboard-icon" {...props} />,
}));

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ children, open }: any) => open ? <div data-testid="shortcuts-dialog">{children}</div> : null,
  DialogContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  DialogDescription: ({ children }: any) => <p>{children}</p>,
  DialogHeader: ({ children }: any) => <div>{children}</div>,
  DialogTitle: ({ children }: any) => <h2>{children}</h2>,
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

describe('KeyboardShortcuts', () => {
  it('renders without crashing', () => {
    render(<KeyboardShortcuts />);
    expect(screen.getByTestId('button-keyboard-shortcuts')).toBeInTheDocument();
  });

  it('opens shortcuts dialog on ? keypress', () => {
    render(<KeyboardShortcuts />);
    fireEvent.keyDown(document, { key: '?' });
    expect(screen.getByTestId('shortcuts-dialog')).toBeInTheDocument();
  });

  it('shows keyboard shortcut descriptions', () => {
    render(<KeyboardShortcuts />);
    fireEvent.keyDown(document, { key: '?' });
    expect(screen.getByText('Go to Upload')).toBeInTheDocument();
    expect(screen.getByText('Go to Command Center')).toBeInTheDocument();
  });

  it('navigates on Ctrl+U', () => {
    render(<KeyboardShortcuts />);
    fireEvent.keyDown(document, { key: 'u', ctrlKey: true });
    expect(mockSetLocation).toHaveBeenCalledWith('/upload');
  });
});
