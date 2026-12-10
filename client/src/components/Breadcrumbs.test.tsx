import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Breadcrumbs } from './Breadcrumbs';

let mockLocation = '/upload';

vi.mock('wouter', () => ({
  useLocation: () => [mockLocation, vi.fn()],
  Link: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));

vi.mock('lucide-react', () => ({
  ChevronRight: (props: any) => <div data-testid="chevron" {...props} />,
  Home: (props: any) => <div data-testid="home-icon" {...props} />,
}));

describe('Breadcrumbs', () => {
  it('renders breadcrumbs for known path', () => {
    mockLocation = '/upload';
    render(<Breadcrumbs />);
    expect(screen.getByTestId('breadcrumbs')).toBeInTheDocument();
    expect(screen.getByText('Upload Files')).toBeInTheDocument();
  });

  it('renders Home link', () => {
    mockLocation = '/upload';
    render(<Breadcrumbs />);
    expect(screen.getByText('Home')).toBeInTheDocument();
  });

  it('returns null for home path', () => {
    mockLocation = '/';
    const { container } = render(<Breadcrumbs />);
    expect(container.innerHTML).toBe('');
  });

  it('returns null for command center path', () => {
    mockLocation = '/command-center';
    const { container } = render(<Breadcrumbs />);
    expect(container.innerHTML).toBe('');
  });

  it('renders section breadcrumb for pre-migration pages', () => {
    mockLocation = '/data-sources';
    render(<Breadcrumbs />);
    expect(screen.getByText('Pre-Migration')).toBeInTheDocument();
    expect(screen.getByText('Data Sources')).toBeInTheDocument();
  });
});
