import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { LocalFirstRunBanner } from './LocalFirstRunBanner';

let health: { local?: { mode?: boolean; firstLaunch?: boolean } } | undefined;

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: health }),
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('lucide-react', () => ({
  HardDrive: (props: any) => <span {...props} />,
  X: (props: any) => <span {...props} />,
}));

describe('LocalFirstRunBanner', () => {
  beforeEach(() => {
    localStorage.clear();
    health = { local: { mode: true, firstLaunch: true } };
  });

  it('greets a first launch on a local install', () => {
    render(<LocalFirstRunBanner />);
    expect(screen.getByTestId('banner-local-first-run')).toBeInTheDocument();
  });

  it('stays hidden once dismissed', () => {
    render(<LocalFirstRunBanner />);
    fireEvent.click(screen.getByTestId('button-dismiss-local-first-run'));
    expect(screen.queryByTestId('banner-local-first-run')).toBeNull();
    expect(localStorage.getItem('vizshift.localFirstRunBanner.dismissed')).toBe('1');
  });

  it('does not greet when the database is not fresh', () => {
    health = { local: { mode: true, firstLaunch: false } };
    render(<LocalFirstRunBanner />);
    expect(screen.queryByTestId('banner-local-first-run')).toBeNull();
  });

  describe('pre-rename (QlikShift) carry-over', () => {
    it('honors a legacy dismissal and retires the old key', () => {
      localStorage.setItem('qlikshift.localFirstRunBanner.dismissed', '1');
      render(<LocalFirstRunBanner />);
      expect(screen.queryByTestId('banner-local-first-run')).toBeNull();
      expect(localStorage.getItem('vizshift.localFirstRunBanner.dismissed')).toBe('1');
      expect(localStorage.getItem('qlikshift.localFirstRunBanner.dismissed')).toBeNull();
    });

    it('discards an invalid legacy value and still greets', () => {
      localStorage.setItem('qlikshift.localFirstRunBanner.dismissed', 'yes');
      render(<LocalFirstRunBanner />);
      expect(screen.getByTestId('banner-local-first-run')).toBeInTheDocument();
      expect(localStorage.getItem('vizshift.localFirstRunBanner.dismissed')).toBeNull();
      expect(localStorage.getItem('qlikshift.localFirstRunBanner.dismissed')).toBeNull();
    });

    it('never overwrites an existing VizShift dismissal decision', () => {
      // The user saw the banner post-rename and did NOT dismiss it… then a
      // stale legacy dismissal must not silently hide it going forward.
      localStorage.setItem('vizshift.localFirstRunBanner.dismissed', '0');
      localStorage.setItem('qlikshift.localFirstRunBanner.dismissed', '1');
      render(<LocalFirstRunBanner />);
      expect(localStorage.getItem('vizshift.localFirstRunBanner.dismissed')).toBe('0');
      expect(localStorage.getItem('qlikshift.localFirstRunBanner.dismissed')).toBeNull();
      expect(screen.getByTestId('banner-local-first-run')).toBeInTheDocument();
    });
  });
});
