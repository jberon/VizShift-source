import { describe, it, expect, beforeEach } from 'vitest';
import { reducer } from './use-toast';

interface ToasterToast {
  id: string;
  title?: string;
  open?: boolean;
  [key: string]: any;
}

interface State {
  toasts: ToasterToast[];
}

describe('toast reducer', () => {
  let initialState: State;

  beforeEach(() => {
    initialState = { toasts: [] };
  });

  describe('ADD_TOAST', () => {
    it('adds a toast to an empty list', () => {
      const toast = { id: '1', title: 'Hello', open: true };
      const result = reducer(initialState, { type: 'ADD_TOAST', toast } as any);
      expect(result.toasts).toHaveLength(1);
      expect(result.toasts[0]).toEqual(toast);
    });

    it('prepends new toasts', () => {
      const state: State = {
        toasts: [{ id: '1', title: 'First', open: true }],
      };
      const newToast = { id: '2', title: 'Second', open: true };
      const result = reducer(state as any, { type: 'ADD_TOAST', toast: newToast } as any);
      expect(result.toasts[0].id).toBe('2');
    });

    it('limits to TOAST_LIMIT (1)', () => {
      const state: State = {
        toasts: [{ id: '1', title: 'First', open: true }],
      };
      const newToast = { id: '2', title: 'Second', open: true };
      const result = reducer(state as any, { type: 'ADD_TOAST', toast: newToast } as any);
      expect(result.toasts).toHaveLength(1);
      expect(result.toasts[0].id).toBe('2');
    });
  });

  describe('UPDATE_TOAST', () => {
    it('updates a toast by id', () => {
      const state: State = {
        toasts: [{ id: '1', title: 'Old Title', open: true }],
      };
      const result = reducer(state as any, {
        type: 'UPDATE_TOAST',
        toast: { id: '1', title: 'New Title' },
      } as any);
      expect(result.toasts[0].title).toBe('New Title');
    });

    it('does not modify other toasts', () => {
      const state: State = {
        toasts: [
          { id: '1', title: 'First', open: true },
        ],
      };
      const result = reducer(state as any, {
        type: 'UPDATE_TOAST',
        toast: { id: '999', title: 'Updated' },
      } as any);
      expect(result.toasts[0].title).toBe('First');
    });
  });

  describe('DISMISS_TOAST', () => {
    it('sets open to false for a specific toast', () => {
      const state: State = {
        toasts: [{ id: '1', title: 'Test', open: true }],
      };
      const result = reducer(state as any, {
        type: 'DISMISS_TOAST',
        toastId: '1',
      } as any);
      expect(result.toasts[0].open).toBe(false);
    });

    it('dismisses all toasts when no id is provided', () => {
      const state: State = {
        toasts: [
          { id: '1', title: 'A', open: true },
        ],
      };
      const result = reducer(state as any, {
        type: 'DISMISS_TOAST',
      } as any);
      expect(result.toasts.every((t: any) => t.open === false)).toBe(true);
    });
  });

  describe('REMOVE_TOAST', () => {
    it('removes a specific toast by id', () => {
      const state: State = {
        toasts: [{ id: '1', title: 'Test', open: true }],
      };
      const result = reducer(state as any, {
        type: 'REMOVE_TOAST',
        toastId: '1',
      } as any);
      expect(result.toasts).toHaveLength(0);
    });

    it('removes all toasts when no id is provided', () => {
      const state: State = {
        toasts: [{ id: '1', title: 'A', open: true }],
      };
      const result = reducer(state as any, {
        type: 'REMOVE_TOAST',
        toastId: undefined,
      } as any);
      expect(result.toasts).toHaveLength(0);
    });

    it('does not remove toasts that do not match', () => {
      const state: State = {
        toasts: [{ id: '1', title: 'A', open: true }],
      };
      const result = reducer(state as any, {
        type: 'REMOVE_TOAST',
        toastId: '999',
      } as any);
      expect(result.toasts).toHaveLength(1);
    });
  });
});
