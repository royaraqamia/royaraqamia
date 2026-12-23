import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FileViewerItem } from '@/shared/contracts/file-viewer';
import {
  NATIVE_VIEWER_CAPABILITIES,
  absoluteNativeSource,
  nativeFileViewerDoorsEnabled,
  openInNativeFileViewer,
  type NativeViewerCapabilities,
} from '../native-viewer';

function item(overrides: Partial<FileViewerItem> = {}): FileViewerItem {
  return {
    id: 'item-1',
    fileName: 'photo.png',
    mimeType: 'image/png',
    byteSize: 100,
    resolveUrl: async () => 'https://cdn.example.test/photo.png?sig=abc',
    ...overrides,
  };
}

const ENABLED: NativeViewerCapabilities = { ...NATIVE_VIEWER_CAPABILITIES, nativeDoors: true };

function setNative(plugin: { open: (options: unknown) => Promise<unknown> } | undefined) {
  (globalThis as typeof globalThis & { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    Plugins: plugin ? { FileViewer: plugin } : {},
  };
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'Capacitor');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('native viewer doors', () => {
  it('keeps the door disabled while the shared parity flag is closed', async () => {
    const closed: NativeViewerCapabilities = { ...ENABLED, nativeDoors: false };
    const open = vi.fn(async () => ({ opened: true }));
    setNative({ open });

    await expect(openInNativeFileViewer(item(), { capabilities: closed })).resolves.toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(nativeFileViewerDoorsEnabled(closed)).toBe(false);
    expect(nativeFileViewerDoorsEnabled(ENABLED)).toBe(true);
  });

  it('opens an http(s) item through the plugin when the parity flag is open', async () => {
    const open = vi.fn(async () => ({ opened: true }));
    setNative({ open });

    await expect(openInNativeFileViewer(item(), { capabilities: ENABLED })).resolves.toBe(true);
    expect(open).toHaveBeenCalledWith({
      fileName: 'photo.png',
      mimeType: 'image/png',
      byteSize: 100,
      source: { type: 'url', value: 'https://cdn.example.test/photo.png?sig=abc' },
    });
  });

  it('resolves relative image sources and passes generated data URLs unchanged', async () => {
    const open = vi.fn(async () => ({ opened: true }));
    setNative({ open });

    await expect(
      openInNativeFileViewer(
        item({
          resolveUrl: async () => '/media/cover.webp',
          fileName: 'cover.webp',
          mimeType: 'image/webp',
        }),
        { capabilities: ENABLED }
      )
    ).resolves.toBe(true);
    expect(open).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: {
          type: 'url',
          value: new URL('/media/cover.webp', window.location.origin).toString(),
        },
      })
    );

    const dataUrl = 'data:text/csv;charset=utf-8,date%2Camount';
    await expect(
      openInNativeFileViewer(
        item({
          fileName: 'spendtrack.csv',
          mimeType: 'text/csv;charset=utf-8',
          byteSize: 20,
          resolveUrl: async () => dataUrl,
        }),
        { capabilities: ENABLED }
      )
    ).resolves.toBe(true);
    expect(open).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: { type: 'data', value: dataUrl } })
    );
  });

  it('reads a bounded cached blob into a native data source', async () => {
    const open = vi.fn(async () => ({ opened: true }));
    setNative({ open });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        blob: async () => ({
          size: 3,
          type: 'image/png',
          arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        }),
      }))
    );

    await expect(
      openInNativeFileViewer(item({ resolveUrl: async () => 'blob:https://localhost/abc' }), {
        capabilities: ENABLED,
      })
    ).resolves.toBe(true);
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({
        source: { type: 'data', value: 'data:image/png;base64,AQID' },
      })
    );

    await expect(
      openInNativeFileViewer(item({ resolveUrl: async () => 'blob:https://localhost/abc' }), {
        capabilities: {
          ...ENABLED,
          limits: { ...ENABLED.limits, dataBytes: 2 },
        },
      })
    ).resolves.toBe(false);
  });

  it('does not switch the React viewer for unsupported kinds, credentials or failures', async () => {
    const open = vi.fn(async () => ({ opened: true }));
    setNative({ open });

    await expect(
      openInNativeFileViewer(item({ fileName: 'icon.svg', mimeType: 'image/svg+xml' }), {
        capabilities: ENABLED,
      })
    ).resolves.toBe(false);

    expect(absoluteNativeSource('https://user:pass@example.test/a.png')).toBeNull();
    expect(absoluteNativeSource('file:///sdcard/a.png')).toBeNull();
    expect(absoluteNativeSource('https://example.test/a.png')).toBe('https://example.test/a.png');

    await expect(
      openInNativeFileViewer(item({ byteSize: NATIVE_VIEWER_CAPABILITIES.limits.urlBytes + 1 }), {
        capabilities: ENABLED,
      })
    ).resolves.toBe(false);

    open.mockRejectedValueOnce(new Error('bridge refused'));
    await expect(openInNativeFileViewer(item(), { capabilities: ENABLED })).resolves.toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('keeps PDFs with a server page fallback on the React reader', async () => {
    const open = vi.fn(async () => ({ opened: true }));
    setNative({ open });
    const pdf = item({
      fileName: 'broken.pdf',
      mimeType: 'application/pdf',
      resolveUrl: async () => 'https://cdn.example.test/broken.pdf?sig=abc',
      resolvePreviewUrl: (page) => `/api/preview?page=${page}`,
    });

    await expect(openInNativeFileViewer(pdf, { capabilities: ENABLED })).resolves.toBe(false);
    expect(open).not.toHaveBeenCalled();

    const plainPdf = item({
      fileName: 'plain.pdf',
      mimeType: 'application/pdf',
      resolveUrl: async () => 'https://cdn.example.test/plain.pdf?sig=abc',
    });
    await expect(openInNativeFileViewer(plainPdf, { capabilities: ENABLED })).resolves.toBe(true);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('returns false outside the shell or without the plugin', async () => {
    await expect(openInNativeFileViewer(item(), { capabilities: ENABLED })).resolves.toBe(false);
    setNative(undefined);
    await expect(openInNativeFileViewer(item(), { capabilities: ENABLED })).resolves.toBe(false);
  });
});
