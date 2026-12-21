import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import type { FileViewerItem } from '@/shared/contracts/file-viewer';
import { FileViewer } from '../file-viewer';

function imageItem(
  id: string,
  extra: Partial<FileViewerItem> = {},
  resolveUrl?: () => Promise<string | null>
): FileViewerItem {
  return {
    id,
    fileName: `${id}.png`,
    mimeType: 'image/png',
    byteSize: 2048,
    resolveUrl: resolveUrl ?? (async () => `data:image/png;base64,${id}`),
    ...extra,
  };
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      decoding = '';
    }
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('image gallery polish', () => {
  it('shows a blurhash placeholder and a visible loading state until the picture loads', async () => {
    const item = imageItem('photo', {
      blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
      width: 800,
      height: 600,
    });
    render(
      <FileViewer open onOpenChange={vi.fn()} items={[item]} index={0} onIndexChange={vi.fn()} />
    );

    const picture = await screen.findByRole('img', { name: 'photo.png' });
    expect(screen.getByRole('status', { name: 'جاري تحميل الصورة' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'جاري تحميل الصورة' })).toBeInTheDocument();
    expect(picture).toHaveAttribute('width', '800');
    expect(picture).toHaveAttribute('height', '600');

    fireEvent.load(picture);

    await waitFor(() =>
      expect(screen.queryByRole('status', { name: 'جاري تحميل الصورة' })).toBeNull()
    );
    expect(picture.className).toContain('opacity-100');
  });

  it('renders a thumbnail strip, prefetches adjacent images and reuses their URL', async () => {
    class NeverIntersectObserver {
      root = null;
      rootMargin = '';
      thresholds = [];
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal('IntersectionObserver', NeverIntersectObserver);
    vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 44,
      height: 44,
      top: 0,
      bottom: 44,
      left: 0,
      right: 44,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    const resolveOne = vi.fn(async () => 'data:image/png;base64,one');
    const resolveTwo = vi.fn(async () => 'data:image/png;base64,two');
    const resolveThree = vi.fn(async () => 'data:image/png;base64,three');
    const items = [
      imageItem('one', {}, resolveOne),
      imageItem('two', {}, resolveTwo),
      imageItem('three', {}, resolveThree),
    ];
    const onIndexChange = vi.fn();
    const view = render(
      <FileViewer
        open
        onOpenChange={vi.fn()}
        items={items}
        index={0}
        onIndexChange={onIndexChange}
      />
    );

    await screen.findByRole('img', { name: 'one.png' });
    await waitFor(() => expect(resolveTwo).toHaveBeenCalledTimes(1));
    expect(resolveThree).not.toHaveBeenCalled();

    const strip = screen.getByRole('navigation', { name: 'صور المعرض' });
    const thumbTwo = within(strip).getByRole('button', { name: 'two.png' });
    fireEvent.click(thumbTwo);
    expect(onIndexChange).toHaveBeenCalledWith(1);

    view.rerender(
      <FileViewer
        open
        onOpenChange={vi.fn()}
        items={items}
        index={1}
        onIndexChange={onIndexChange}
      />
    );
    const second = await screen.findByRole('img', { name: 'two.png' });
    expect(second).toHaveAttribute('src', 'data:image/png;base64,two');
    expect(resolveTwo).toHaveBeenCalledTimes(1);
    expect(within(strip).getByRole('button', { name: 'two.png' })).toHaveAttribute(
      'aria-current',
      'true'
    );
  });

  it('shows metadata, confirms downloads and jumps to the source message', async () => {
    const item = imageItem('shot', {
      senderName: 'نور',
      createdAt: '2026-12-20T10:30:00.000Z',
      byteSize: 2048,
      width: 800,
      height: 600,
      messageId: 'message-9',
    });
    const onDownload = vi.fn(async () => {});
    const onJumpToMessage = vi.fn();
    render(
      <FileViewer
        open
        onOpenChange={vi.fn()}
        items={[item]}
        index={0}
        onIndexChange={vi.fn()}
        onDownload={onDownload}
        onJumpToMessage={onJumpToMessage}
      />
    );
    await screen.findByRole('img', { name: 'shot.png' });
    fireEvent.load(screen.getByRole('img', { name: 'shot.png' }));

    const trigger = screen.getByRole('button', { name: 'إجراءات الملف' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'معلومات الملف' }));
    const info = screen.getByRole('region', { name: 'معلومات الملف' });
    expect(info).toHaveTextContent('نور');
    expect(info).toHaveTextContent('800 × 600');
    expect(info).toHaveTextContent('2 ك.ب');

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'تنزيل' }));
    await waitFor(() => expect(onDownload).toHaveBeenCalledWith(item));
    expect(await screen.findByRole('status')).toHaveTextContent('تم بدء التنزيل');

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'الانتقال إلى الرسالة' }));
    expect(onJumpToMessage).toHaveBeenCalledWith(item);
  });

  it('reports a failed download instead of claiming it started', async () => {
    const item = imageItem('broken-download');
    const onDownload = vi.fn(async () => {
      throw new Error('offline');
    });
    render(
      <FileViewer
        open
        onOpenChange={vi.fn()}
        items={[item]}
        index={0}
        onIndexChange={vi.fn()}
        onDownload={onDownload}
      />
    );
    await screen.findByRole('img', { name: 'broken-download.png' });
    fireEvent.load(screen.getByRole('img', { name: 'broken-download.png' }));
    const trigger = screen.getByRole('button', { name: 'إجراءات الملف' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'تنزيل' }));
    expect(await screen.findByRole('status')).toHaveTextContent('تعذّر التنزيل');
  });
});
