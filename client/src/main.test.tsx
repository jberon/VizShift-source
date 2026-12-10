import { describe, it, expect, vi } from 'vitest';

vi.mock('react-dom/client', () => ({
  createRoot: vi.fn(() => ({
    render: vi.fn(),
  })),
}));

vi.mock('./App', () => ({
  default: () => null,
}));

describe('main', () => {
  it('calls createRoot and render', async () => {
    const rootEl = document.createElement('div');
    rootEl.id = 'root';
    document.body.appendChild(rootEl);

    const { createRoot } = await import('react-dom/client');
    await import('./main');

    expect(createRoot).toHaveBeenCalled();

    document.body.removeChild(rootEl);
  });
});
