import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

import type { ChatAttachment } from '@/shared/contracts/chat';

const api = vi.hoisted(() => ({ getChatAttachmentUrl: vi.fn() }));
const media = vi.hoisted(() => ({ cached: null as string | null }));

vi.mock('@/frontend/api/chats', () => ({ getChatAttachmentUrl: api.getChatAttachmentUrl }));
vi.mock('@/frontend/state/chats/use-attachment-media-url', () => ({
  useCachedAttachmentUrl: () => media.cached,
}));

import { ChatImage } from '@/frontend/ui/chats/chat-image';

const ATTACHMENT: ChatAttachment = {
  id: 'a-1',
  fileName: 'photo.png',
  mimeType: 'image/png',
  byteSize: 4096,
};

/**
 * A picture that mounts is not a picture the reader can see: a 200-line thread
 * holds every row, so reading on mount spent a request and a download on files
 * nobody had scrolled to (#2302).
 */
describe('ChatImage', () => {
  /** The observer the component created, and a way to say "this row is near". */
  let intersect: (() => void) | null = null;
  let observed = 0;

  class FakeObserver {
    root = null;
    rootMargin = '';
    thresholds = [];
    constructor(private readonly callback: IntersectionObserverCallback) {}
    observe() {
      observed += 1;
      intersect = () =>
        this.callback(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver
        );
    }
    disconnect() {}
    unobserve() {}
    takeRecords() {
      return [];
    }
  }

  function draw(resolveUrl = vi.fn(async () => 'blob:photo')) {
    render(
      <ChatImage
        conversationId="c-1"
        attachment={ATTACHMENT}
        label="تنزيل photo.png"
        onDownload={() => {}}
        resolveUrl={resolveUrl}
      />
    );
    return resolveUrl;
  }

  beforeEach(() => {
    media.cached = null;
    // The picture is laid out where a scrolled-to row would be, so the gate can
    // actually judge it; jsdom lays nothing out and reports a 0x0 box.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 120,
      height: 80,
      top: 4000,
      bottom: 4080,
      left: 0,
      right: 120,
      x: 0,
      y: 4000,
      toJSON: () => ({}),
    } as DOMRect);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    intersect = null;
    observed = 0;
  });

  it('draws a cached device copy on the first render without reading', () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    media.cached = 'blob:cached';
    const resolveUrl = draw();

    const image = screen.getByRole('img', { name: 'photo.png' });
    expect(image).toHaveAttribute('src', 'blob:cached');
    expect(image.className).toContain('opacity-100');
    expect(resolveUrl).not.toHaveBeenCalled();
  });

  it('reads nothing until the picture is nearly on screen', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const resolveUrl = draw();

    expect(observed).toBe(1);
    expect(resolveUrl).not.toHaveBeenCalled();
    // The reserved box is a neutral placeholder, not a download chip that
    // would make an unread picture look like an undownloaded file.
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByText('photo.png')).toBeNull();

    await act(async () => {
      intersect?.();
    });

    expect(resolveUrl).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('img', { name: 'photo.png' })).toHaveAttribute(
      'src',
      'blob:photo'
    );
  });

  it('decodes off the paint path once it has bytes', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    draw();

    await act(async () => {
      intersect?.();
    });

    expect(await screen.findByRole('img', { name: 'photo.png' })).toHaveAttribute(
      'decoding',
      'async'
    );
  });

  it('reads at once in an engine without an observer', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const resolveUrl = draw();

    await act(async () => {});

    expect(resolveUrl).toHaveBeenCalledTimes(1);
  });

  /**
   * #2326: the row reserves the picture's own box. The size rides as the
   * attributes the browser turns into an aspect ratio, so nothing moves when the
   * bytes land — and a row stored before sizes were recorded keeps drawing as it
   * did.
   */
  it('reserves the picture box the attachment carries', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const resolved = vi.fn(async () => 'blob:photo');
    render(
      <ChatImage
        conversationId="c-1"
        attachment={{ ...ATTACHMENT, width: 480, height: 1400 }}
        label="تنزيل photo.png"
        onDownload={() => {}}
        resolveUrl={resolved}
      />
    );

    await act(async () => {
      intersect?.();
    });

    const image = await screen.findByRole('img', { name: 'photo.png' });
    expect(image).toHaveAttribute('width', '480');
    expect(image).toHaveAttribute('height', '1400');
  });

  it('draws a row with no recorded size unchanged', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    draw();

    await act(async () => {
      intersect?.();
    });

    const image = await screen.findByRole('img', { name: 'photo.png' });
    expect(image).not.toHaveAttribute('width');
    expect(image).not.toHaveAttribute('height');
  });

  it('holds the picture box while its bytes are still on their way', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    render(
      <ChatImage
        conversationId="c-1"
        attachment={{ ...ATTACHMENT, width: 480, height: 1400 }}
        label="تنزيل photo.png"
        onDownload={() => {}}
        resolveUrl={vi.fn(() => new Promise<string | null>(() => {}))}
      />
    );

    await act(async () => {
      intersect?.();
    });

    // The box is reserved from the recorded size, with a neutral placeholder
    // rather than the download chip while the lookup is unresolved.
    const reserved = document.querySelector('img[width="480"]');
    expect(reserved).toHaveAttribute('height', '1400');
    expect(screen.queryByText('photo.png')).toBeNull();
  });

  it('shows the file chip once a picture resolves to no readable source', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    render(
      <ChatImage
        conversationId="c-1"
        attachment={{ ...ATTACHMENT, width: 480, height: 1400 }}
        label="تنزيل photo.png"
        onDownload={() => {}}
        resolveUrl={vi.fn(async () => null)}
      />
    );

    await act(async () => {
      intersect?.();
    });

    const reserved = document.querySelector('img[width="480"]');
    expect(reserved).toHaveAttribute('height', '1400');
    expect(screen.getByText('photo.png')).toBeInTheDocument();
  });

  it('fades a signed image in once it has decoded, without a loading pill', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    draw(vi.fn(async () => 'https://signed/photo'));
    await act(async () => {
      intersect?.();
    });
    const image = await screen.findByRole('img', { name: 'photo.png' });
    expect(image.className).toContain('opacity-0');
    fireEvent.load(image);
    expect(image.className).toContain('opacity-100');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('draws a device copy at once without a loading pill', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    draw();
    await act(async () => {
      intersect?.();
    });

    const image = await screen.findByRole('img', { name: 'photo.png' });
    expect(image.className).toContain('opacity-100');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('falls back with a retry when the image cannot load', async () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const resolveUrl = draw();
    await act(async () => {
      intersect?.();
    });
    const image = await screen.findByRole('img', { name: 'photo.png' });
    fireEvent.error(image);

    expect(screen.getByRole('status')).toHaveTextContent('تعذّر تحميل الصورة');
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));

    expect(await screen.findByRole('img', { name: 'photo.png' })).toBeInTheDocument();
    expect(resolveUrl).toHaveBeenCalledTimes(2);
  });

  it('shows upload progress and a failed-row retry alongside the action menu', () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const onRetryTransfer = vi.fn();
    const { rerender } = render(
      <ChatImage
        conversationId="c-1"
        attachment={ATTACHMENT}
        label="تنزيل photo.png"
        onDownload={() => {}}
        resolveUrl={async () => 'blob:photo'}
        transferState="uploading"
        menu={<span>menu</span>}
      />
    );
    expect(screen.getByRole('status')).toHaveTextContent('جاري الإرسال');
    expect(screen.getByText('menu')).toBeInTheDocument();

    rerender(
      <ChatImage
        conversationId="c-1"
        attachment={ATTACHMENT}
        label="تنزيل photo.png"
        onDownload={() => {}}
        resolveUrl={async () => 'blob:photo'}
        transferState="failed"
        onRetryTransfer={onRetryTransfer}
      />
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('تعذّر الإرسال');
    fireEvent.click(screen.getAllByRole('button', { name: 'إعادة المحاولة' })[0]!);
    expect(onRetryTransfer).toHaveBeenCalledTimes(1);
  });
});
