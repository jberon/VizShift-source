import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { FavoritesProvider, useFavorites } from './FavoritesContext';

describe('FavoritesContext', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <FavoritesProvider>{children}</FavoritesProvider>
  );

  it('starts with empty favorites', () => {
    const { result } = renderHook(() => useFavorites(), { wrapper });
    expect(result.current.favorites).toEqual([]);
  });

  it('loads favorites from localStorage', () => {
    localStorage.setItem('vizshift-favorites', JSON.stringify(['a', 'b']));
    const { result } = renderHook(() => useFavorites(), { wrapper });
    expect(result.current.favorites).toEqual(['a', 'b']);
  });

  it('adds a favorite', () => {
    const { result } = renderHook(() => useFavorites(), { wrapper });

    act(() => {
      result.current.addFavorite('item-1');
    });

    expect(result.current.favorites).toContain('item-1');
  });

  it('does not add duplicate favorites', () => {
    const { result } = renderHook(() => useFavorites(), { wrapper });

    act(() => {
      result.current.addFavorite('item-1');
    });
    act(() => {
      result.current.addFavorite('item-1');
    });

    expect(result.current.favorites.filter((f) => f === 'item-1')).toHaveLength(1);
  });

  it('removes a favorite', () => {
    localStorage.setItem('vizshift-favorites', JSON.stringify(['a', 'b']));
    const { result } = renderHook(() => useFavorites(), { wrapper });

    act(() => {
      result.current.removeFavorite('a');
    });

    expect(result.current.favorites).toEqual(['b']);
  });

  it('checks if an item is a favorite', () => {
    localStorage.setItem('vizshift-favorites', JSON.stringify(['a']));
    const { result } = renderHook(() => useFavorites(), { wrapper });

    expect(result.current.isFavorite('a')).toBe(true);
    expect(result.current.isFavorite('b')).toBe(false);
  });

  it('toggles a favorite on', () => {
    const { result } = renderHook(() => useFavorites(), { wrapper });

    act(() => {
      result.current.toggleFavorite('x');
    });

    expect(result.current.isFavorite('x')).toBe(true);
  });

  it('toggles a favorite off', () => {
    localStorage.setItem('vizshift-favorites', JSON.stringify(['x']));
    const { result } = renderHook(() => useFavorites(), { wrapper });

    act(() => {
      result.current.toggleFavorite('x');
    });

    expect(result.current.isFavorite('x')).toBe(false);
  });

  it('persists changes to localStorage', () => {
    const { result } = renderHook(() => useFavorites(), { wrapper });

    act(() => {
      result.current.addFavorite('saved');
    });

    const stored = JSON.parse(localStorage.getItem('vizshift-favorites') || '[]');
    expect(stored).toContain('saved');
  });

  it('throws when used outside provider', () => {
    expect(() => {
      renderHook(() => useFavorites());
    }).toThrow('useFavorites must be used within a FavoritesProvider');
  });
});

describe('FavoritesContext pre-rename (QlikShift) carry-over', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <FavoritesProvider>{children}</FavoritesProvider>
  );

  it('imports legacy favorites once and retires the old key', () => {
    localStorage.setItem('qlikshift-favorites', JSON.stringify(['legacy-a', 'legacy-b']));
    const { result } = renderHook(() => useFavorites(), { wrapper });
    expect(result.current.favorites).toEqual(['legacy-a', 'legacy-b']);
    expect(localStorage.getItem('qlikshift-favorites')).toBeNull();
    expect(localStorage.getItem('vizshift-favorites')).toBe(
      JSON.stringify(['legacy-a', 'legacy-b']),
    );
  });

  it('never overwrites existing VizShift favorites', () => {
    localStorage.setItem('vizshift-favorites', JSON.stringify(['new-1']));
    localStorage.setItem('qlikshift-favorites', JSON.stringify(['legacy-a']));
    const { result } = renderHook(() => useFavorites(), { wrapper });
    expect(result.current.favorites).toEqual(['new-1']);
    expect(localStorage.getItem('qlikshift-favorites')).toBeNull();
  });

  it('discards a corrupt legacy value', () => {
    localStorage.setItem('qlikshift-favorites', '{not json');
    const { result } = renderHook(() => useFavorites(), { wrapper });
    expect(result.current.favorites).toEqual([]);
    expect(localStorage.getItem('qlikshift-favorites')).toBeNull();
  });

  it('discards a legacy value with non-string elements', () => {
    localStorage.setItem('qlikshift-favorites', JSON.stringify(['ok', 42]));
    const { result } = renderHook(() => useFavorites(), { wrapper });
    expect(result.current.favorites).toEqual([]);
    expect(localStorage.getItem('qlikshift-favorites')).toBeNull();
  });
});
