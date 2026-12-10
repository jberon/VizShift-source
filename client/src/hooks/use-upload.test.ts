import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useUpload } from './use-upload';

describe('useUpload', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('initializes with default state', () => {
    const { result } = renderHook(() => useUpload());
    expect(result.current.isUploading).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.progress).toBe(0);
  });

  it('uploads a file successfully', async () => {
    const uploadResponse = {
      uploadURL: 'https://storage.example.com/upload',
      objectPath: '/uploads/test.txt',
      metadata: { name: 'test.txt', size: 100, contentType: 'text/plain' },
    };

    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(uploadResponse),
      })
      .mockResolvedValueOnce({ ok: true })
    );

    const onSuccess = vi.fn();
    const { result } = renderHook(() => useUpload({ onSuccess }));

    const file = new File(['content'], 'test.txt', { type: 'text/plain' });

    let response: any;
    await act(async () => {
      response = await result.current.uploadFile(file);
    });

    expect(response).toEqual(uploadResponse);
    expect(onSuccess).toHaveBeenCalledWith(uploadResponse);
    expect(result.current.isUploading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it('handles request URL failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: false,
      json: vi.fn().mockResolvedValue({ error: 'Quota exceeded' }),
    }));

    const onError = vi.fn();
    const { result } = renderHook(() => useUpload({ onError }));

    const file = new File(['content'], 'test.txt', { type: 'text/plain' });

    let response: any;
    await act(async () => {
      response = await result.current.uploadFile(file);
    });

    expect(response).toBeNull();
    expect(onError).toHaveBeenCalled();
    expect(result.current.error).toBeTruthy();
    expect(result.current.isUploading).toBe(false);
  });

  it('handles presigned URL upload failure', async () => {
    const uploadResponse = {
      uploadURL: 'https://storage.example.com/upload',
      objectPath: '/uploads/test.txt',
      metadata: { name: 'test.txt', size: 100, contentType: 'text/plain' },
    };

    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue(uploadResponse),
      })
      .mockResolvedValueOnce({ ok: false })
    );

    const onError = vi.fn();
    const { result } = renderHook(() => useUpload({ onError }));

    const file = new File(['content'], 'test.txt', { type: 'text/plain' });

    await act(async () => {
      await result.current.uploadFile(file);
    });

    expect(onError).toHaveBeenCalled();
    expect(result.current.error?.message).toBe('Failed to upload file to storage');
  });

  it('handles json parse failure gracefully', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: false,
      json: vi.fn().mockRejectedValue(new Error('parse error')),
    }));

    const onError = vi.fn();
    const { result } = renderHook(() => useUpload({ onError }));

    const file = new File(['content'], 'test.txt', { type: 'text/plain' });

    await act(async () => {
      await result.current.uploadFile(file);
    });

    expect(result.current.error?.message).toBe('Failed to get upload URL');
  });

  it('sends correct metadata to request URL', async () => {
    const mockFetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({
          uploadURL: 'https://example.com/upload',
          objectPath: '/test',
          metadata: { name: 'doc.pdf', size: 5000, contentType: 'application/pdf' },
        }),
      })
      .mockResolvedValueOnce({ ok: true });

    vi.stubGlobal('fetch', mockFetch);

    const { result } = renderHook(() => useUpload());
    const file = new File(['pdf-content'], 'doc.pdf', { type: 'application/pdf' });

    await act(async () => {
      await result.current.uploadFile(file);
    });

    const firstCallArgs = mockFetch.mock.calls[0];
    expect(firstCallArgs[0]).toBe('/api/uploads/request-url');
    expect(firstCallArgs[1].method).toBe('POST');
    expect(firstCallArgs[1].headers).toEqual({ 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' });
    const body = JSON.parse(firstCallArgs[1].body);
    expect(body.name).toBe('doc.pdf');
    expect(body.contentType).toBe('application/pdf');
  });

  it('getUploadParameters returns correct format', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({
        uploadURL: 'https://example.com/presigned',
      }),
    }));

    const { result } = renderHook(() => useUpload());

    const uppyFile = {
      name: 'photo.jpg',
      size: 2000,
      type: 'image/jpeg',
    };

    let params: any;
    await act(async () => {
      params = await result.current.getUploadParameters(uppyFile as any);
    });

    expect(params).toEqual({
      method: 'PUT',
      url: 'https://example.com/presigned',
      headers: { 'Content-Type': 'image/jpeg' },
    });
  });
});
