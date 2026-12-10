import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { UserRoleProvider, useUserRole } from './UserRoleContext';

const queryState = vi.hoisted(() => ({
  current: {
    data: null as { role?: unknown } | null,
    isPending: false,
    isFetching: false,
    isError: false,
  },
}));

vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>();
  return {
    ...actual,
    useQuery: () => queryState.current,
  };
});

describe('UserRoleContext', () => {
  beforeEach(() => {
    localStorage.clear();
    queryState.current = {
      data: null,
      isPending: false,
      isFetching: false,
      isError: false,
    };
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <UserRoleProvider>{children}</UserRoleProvider>
  );

  it('grants all capabilities to the authenticated admin account', () => {
    queryState.current.data = { role: 'admin' };
    const { result } = renderHook(() => useUserRole(), { wrapper });

    expect(result.current).toMatchObject({
      role: 'admin',
      isAdmin: true,
      isAuthenticated: true,
      canEdit: true,
      canDelete: true,
      canManageUsers: true,
      canViewExecutive: true,
      canExport: true,
    });
  });

  it('grants analyst capabilities without admin-only privileges', () => {
    queryState.current.data = { role: 'analyst' };
    const { result } = renderHook(() => useUserRole(), { wrapper });

    expect(result.current).toMatchObject({
      role: 'analyst',
      isAdmin: false,
      isAuthenticated: true,
      canEdit: true,
      canDelete: false,
      canManageUsers: false,
      canViewExecutive: true,
      canExport: true,
    });
  });

  it('grants no privileged capabilities to a viewer', () => {
    queryState.current.data = { role: 'viewer' };
    const { result } = renderHook(() => useUserRole(), { wrapper });

    expect(result.current).toMatchObject({
      role: 'viewer',
      isAdmin: false,
      isAuthenticated: true,
      canEdit: false,
      canDelete: false,
      canManageUsers: false,
      canViewExecutive: false,
      canExport: false,
    });
  });

  it.each([
    ['initial loading', { data: null, isPending: true, isFetching: true, isError: false }],
    ['session refetch', { data: { role: 'admin' }, isPending: false, isFetching: true, isError: false }],
    ['failed authentication', { data: { role: 'admin' }, isPending: false, isFetching: false, isError: true }],
    ['expired session', { data: null, isPending: false, isFetching: false, isError: false }],
    ['unknown server role', { data: { role: 'owner' }, isPending: false, isFetching: false, isError: false }],
    ['missing server role', { data: {}, isPending: false, isFetching: false, isError: false }],
    ['array response', { data: [] as any, isPending: false, isFetching: false, isError: false }],
    ['primitive response', { data: 'admin' as any, isPending: false, isFetching: false, isError: false }],
  ])('fails closed during %s', (_label, state) => {
    queryState.current = state;
    const { result } = renderHook(() => useUserRole(), { wrapper });

    expect(result.current.role).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.isAdmin).toBe(false);
    expect(result.current.canEdit).toBe(false);
    expect(result.current.canDelete).toBe(false);
    expect(result.current.canManageUsers).toBe(false);
    expect(result.current.canViewExecutive).toBe(false);
    expect(result.current.canExport).toBe(false);
  });

  it('ignores a stale privileged role in localStorage', () => {
    localStorage.setItem('userRole', 'admin');
    queryState.current.data = { role: 'viewer' };
    const { result } = renderHook(() => useUserRole(), { wrapper });

    expect(result.current.role).toBe('viewer');
    expect(result.current.canEdit).toBe(false);
    expect(result.current.canDelete).toBe(false);
  });

  it('drops privileges immediately when the authenticated account refreshes', () => {
    queryState.current.data = { role: 'admin' };
    const { result, rerender } = renderHook(() => useUserRole(), { wrapper });
    expect(result.current.canDelete).toBe(true);

    queryState.current.data = { role: 'viewer' };
    rerender();

    expect(result.current.role).toBe('viewer');
    expect(result.current.canDelete).toBe(false);
    expect(result.current.canEdit).toBe(false);
  });

  it('throws when used outside provider', () => {
    expect(() => {
      renderHook(() => useUserRole());
    }).toThrow('useUserRole must be used within a UserRoleProvider');
  });
});
