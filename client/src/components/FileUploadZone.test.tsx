import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FileUploadZone } from './FileUploadZone';

vi.mock('react-dropzone', () => ({
  useDropzone: () => ({
    getRootProps: () => ({ 'data-testid': 'dropzone' }),
    getInputProps: () => ({ type: 'file' }),
    isDragActive: false,
    isDragReject: false,
  }),
}));

vi.mock('@/components/ui/card', () => ({
  Card: ({ children, ...props }: any) => <div {...props}>{children}</div>,
  CardContent: ({ children, ...props }: any) => <div {...props}>{children}</div>,
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
}));

vi.mock('@/components/ui/progress', () => ({
  Progress: (props: any) => <div data-testid="progress" {...props} />,
}));

vi.mock('@/components/ui/badge', () => ({
  Badge: ({ children, ...props }: any) => <span {...props}>{children}</span>,
}));

vi.mock('@/lib/utils', () => ({
  cn: (...args: any[]) => args.filter(Boolean).join(' '),
}));

const mockProps = {
  onFilesSelected: vi.fn(),
  onUploadFiles: vi.fn().mockResolvedValue(undefined),
  isUploading: false,
};

describe('FileUploadZone', () => {
  it('renders without crashing', () => {
    render(<FileUploadZone {...mockProps} />);
    expect(screen.getByTestId('dropzone-area')).toBeInTheDocument();
  });

  it('shows upload instructions', () => {
    render(<FileUploadZone {...mockProps} />);
    expect(screen.getByText(/drag/i)).toBeInTheDocument();
  });

  it('shows supported file types', () => {
    render(<FileUploadZone {...mockProps} />);
    expect(screen.getByText(/qvd/i)).toBeInTheDocument();
  });
});
