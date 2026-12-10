import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, renderHook } from '@testing-library/react';
import { NotificationCenter, useNotifications } from './NotificationCenter';
import type { Notification } from './NotificationCenter';

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

vi.mock('@/components/ui/popover', () => ({
  Popover: ({ children }: any) => <div>{children}</div>,
  PopoverContent: ({ children }: any) => <div>{children}</div>,
  PopoverTrigger: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('@/components/ui/scroll-area', () => ({
  ScrollArea: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));

vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}));

vi.mock('date-fns', () => ({
  formatDistanceToNow: () => '5 min ago',
}));

const mockNotifications: Notification[] = [
  {
    id: '1',
    type: 'success',
    title: 'Conversion Complete',
    message: 'Dashboard converted successfully',
    timestamp: new Date('2025-01-01'),
    read: false,
  },
  {
    id: '2',
    type: 'error',
    title: 'Conversion Failed',
    message: 'Dashboard conversion failed',
    timestamp: new Date('2025-01-02'),
    read: true,
  },
];

const mockProps = {
  notifications: mockNotifications,
  onMarkRead: vi.fn(),
  onMarkAllRead: vi.fn(),
  onDismiss: vi.fn(),
  onClearAll: vi.fn(),
};

describe('NotificationCenter', () => {
  it('renders without crashing', () => {
    render(<NotificationCenter {...mockProps} />);
    expect(screen.getByTestId('button-notifications')).toBeInTheDocument();
  });

  it('shows notification count', () => {
    render(<NotificationCenter {...mockProps} />);
    expect(screen.getByTestId('notification-count')).toBeInTheDocument();
  });

  it('renders notification items', () => {
    render(<NotificationCenter {...mockProps} />);
    expect(screen.getByText('Conversion Complete')).toBeInTheDocument();
    expect(screen.getByText('Conversion Failed')).toBeInTheDocument();
  });

  it('renders empty state when no notifications', () => {
    render(<NotificationCenter {...mockProps} notifications={[]} />);
    expect(screen.getByText('No notifications')).toBeInTheDocument();
  });
});

describe('useNotifications pre-rename (QlikShift) carry-over', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  const legacyItems = [
    {
      id: 'legacy-1',
      type: 'success',
      title: 'Legacy Conversion Complete',
      message: 'Carried over from a QlikShift-era browser',
      timestamp: '2026-08-01T00:00:00.000Z',
      read: false,
    },
  ];

  it('imports legacy notification history once and retires the old key', () => {
    localStorage.setItem('qlikshift_notifications', JSON.stringify(legacyItems));
    const { result } = renderHook(() => useNotifications());
    expect(result.current.notifications).toHaveLength(1);
    expect(result.current.notifications[0].title).toBe('Legacy Conversion Complete');
    expect(localStorage.getItem('qlikshift_notifications')).toBeNull();
  });

  it('keeps existing VizShift history over legacy', () => {
    const current = [{ ...legacyItems[0], id: 'new-1', title: 'Post-rename item' }];
    localStorage.setItem('vizshift_notifications', JSON.stringify(current));
    localStorage.setItem('qlikshift_notifications', JSON.stringify(legacyItems));
    const { result } = renderHook(() => useNotifications());
    expect(result.current.notifications).toHaveLength(1);
    expect(result.current.notifications[0].id).toBe('new-1');
    expect(localStorage.getItem('qlikshift_notifications')).toBeNull();
  });

  it('discards a legacy value whose entries are not notification-shaped', () => {
    localStorage.setItem('qlikshift_notifications', JSON.stringify([{ id: 1, type: 'bogus' }]));
    const { result } = renderHook(() => useNotifications());
    expect(result.current.notifications).toEqual([]);
    expect(localStorage.getItem('qlikshift_notifications')).toBeNull();
  });
});
