import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RecentlyViewed } from './RecentlyViewed';

vi.mock('wouter', () => ({
  useLocation: () => ['/dashboard', vi.fn()],
  Link: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

vi.mock('@/components/ui/card', () => ({
  Card: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardHeader: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardTitle: ({ children, ...props }: any) => <h3 {...props}>{children}</h3>,
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

Object.defineProperty(window, 'localStorage', {
  value: {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  },
});

describe('RecentlyViewed', () => {
  it('renders null when no recent items', () => {
    const { container } = render(<RecentlyViewed />);
    expect(container.innerHTML).toBe('');
  });

  it('renders items when localStorage has data', () => {
    const recentItems = [
      { path: '/dashboard', title: 'Dashboard', type: 'page', timestamp: Date.now() },
      { path: '/queue', title: 'Conversion Queue', type: 'page', timestamp: Date.now() - 60000 },
    ];
    (window.localStorage.getItem as any).mockReturnValue(JSON.stringify(recentItems));
    render(<RecentlyViewed />);
    expect(screen.getByText('Recently Viewed')).toBeInTheDocument();
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
    expect(screen.getByText('Conversion Queue')).toBeInTheDocument();
  });
});

describe('RecentlyViewed pre-rename (QlikShift) carry-over', () => {
  let store: Record<string, string>;

  beforeEach(() => {
    store = {};
    (window.localStorage.getItem as ReturnType<typeof vi.fn>).mockImplementation(
      (key: string) => (key in store ? store[key] : null),
    );
    (window.localStorage.setItem as ReturnType<typeof vi.fn>).mockImplementation(
      (key: string, value: string) => {
        store[key] = String(value);
      },
    );
    (window.localStorage.removeItem as ReturnType<typeof vi.fn>).mockImplementation(
      (key: string) => {
        delete store[key];
      },
    );
  });

  it('imports legacy history once, renders it, and retires the old key', () => {
    const legacy = JSON.stringify([
      { path: '/queue', title: 'Conversion Queue', type: 'page', timestamp: Date.now() },
    ]);
    store['qlikshift-recently-viewed'] = legacy;
    render(<RecentlyViewed />);
    expect(screen.getByText('Conversion Queue')).toBeInTheDocument();
    expect(store['qlikshift-recently-viewed']).toBeUndefined();
    expect(store['vizshift-recently-viewed']).toBe(legacy);
  });

  it('keeps existing VizShift history over legacy', () => {
    const current = JSON.stringify([
      { path: '/upload', title: 'Upload Center', type: 'page', timestamp: Date.now() },
    ]);
    store['vizshift-recently-viewed'] = current;
    store['qlikshift-recently-viewed'] = JSON.stringify([
      { path: '/queue', title: 'Old Entry', type: 'page', timestamp: 1 },
    ]);
    render(<RecentlyViewed />);
    expect(screen.getByText('Upload Center')).toBeInTheDocument();
    expect(screen.queryByText('Old Entry')).toBeNull();
    expect(store['vizshift-recently-viewed']).toBe(current);
    expect(store['qlikshift-recently-viewed']).toBeUndefined();
  });

  it('discards a corrupt legacy value and renders nothing', () => {
    store['qlikshift-recently-viewed'] = '["broken';
    const { container } = render(<RecentlyViewed />);
    expect(container.innerHTML).toBe('');
    expect(store['qlikshift-recently-viewed']).toBeUndefined();
    expect(store['vizshift-recently-viewed']).toBeUndefined();
  });
});
