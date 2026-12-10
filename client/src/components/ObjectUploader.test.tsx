import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ObjectUploader } from './ObjectUploader';

vi.mock('@uppy/core', () => {
  return {
    default: class MockUppy {
      use() { return this; }
      on() { return this; }
      off() { return this; }
      close() { return this; }
      getFiles() { return []; }
    },
  };
});

vi.mock('@uppy/react/dashboard-modal', () => ({
  default: (props: any) => <div data-testid="uppy-dashboard" />,
}));

vi.mock('@uppy/aws-s3', () => ({
  default: class MockAwsS3 {},
}));

vi.mock('@uppy/core/css/style.min.css', () => ({}));
vi.mock('@uppy/dashboard/css/style.min.css', () => ({}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

describe('ObjectUploader', () => {
  const mockProps = {
    onGetUploadParameters: vi.fn().mockResolvedValue({ method: 'PUT' as const, url: 'https://example.com/upload' }),
    children: 'Upload File',
  };

  it('renders button with children', () => {
    render(<ObjectUploader {...mockProps} />);
    expect(screen.getByText('Upload File')).toBeInTheDocument();
  });

  it('opens modal on button click', () => {
    render(<ObjectUploader {...mockProps} />);
    fireEvent.click(screen.getByText('Upload File'));
    expect(screen.getByTestId('uppy-dashboard')).toBeInTheDocument();
  });
});
