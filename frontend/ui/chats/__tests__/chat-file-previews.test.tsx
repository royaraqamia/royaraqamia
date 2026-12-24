import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

/** The frame decode is a browser media read; this file tests the bubble. */
const frames = vi.hoisted(() => ({
  cached: vi.fn(() => null),
  decode: vi.fn(),
}));
const media = vi.hoisted(() => ({ cached: null as string | null }));

vi.mock('@/frontend/state/chats/use-attachment-media-url', () => ({
  useCachedAttachmentUrl: () => media.cached,
}));

vi.mock('@/frontend/ui/chats/video-first-frame', () => ({
  cachedVideoPreview: frames.cached,
  decodeVideoFirstFrame: frames.decode,
  revokePreviewUrl: vi.fn(),
  VIDEO_FRAME_TIMEOUT_MS: 4_000,
}));

// A PDF card is a card. If a bubble ever reaches the renderer, this fails
// where it happened instead of in a bundle-size graph weeks later.
vi.mock('pdfjs-dist', () => {
  throw new Error('PDF.js must stay in the viewer chunk');
});

import { ChatAttachmentPreview } from '@/frontend/ui/chats/chat-attachment-preview';
import type { ChatAttachment } from '@/shared/contracts/chat';

function attachment(
  id: string,
  fileName: string,
  mimeType: string,
  byteSize = 4_000
): ChatAttachment {
  return { id, fileName, mimeType, byteSize };
}

function preview(
  file: ChatAttachment,
  extra: Partial<Parameters<typeof ChatAttachmentPreview>[0]> = {}
) {
  const onOpen = vi.fn();
  const onDownload = vi.fn();
  const view = render(
    <ChatAttachmentPreview
      conversationId="c-1"
      attachment={file}
      messageId={`m-${file.id}`}
      threadTitle="نور"
      mine
      label={`تنزيل ${file.fileName}`}
      onDownload={onDownload}
      onOpen={onOpen}
      resolveUrl={async () => null}
      {...extra}
    />
  );
  return { ...view, onOpen, onDownload };
}

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

beforeEach(() => {
  media.cached = null;
  frames.cached.mockReturnValue(null);
  frames.decode.mockReset();
  frames.decode.mockResolvedValue({ frame: null, durationMs: 0 });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('chat bubble file previews', () => {
  it('draws a picture where it sits and opens it on tap', async () => {
    const file = attachment('i-1', 'shot.webp', 'image/webp', 2_048);
    const { onOpen } = preview(file, { resolveUrl: async () => 'blob:shot' });

    const picture = await screen.findByRole('img', { name: 'shot.webp' });
    expect(picture).toHaveAttribute('src', 'blob:shot');
    fireEvent.click(picture);

    expect(onOpen).toHaveBeenCalledWith(file);
  });

  it('keeps a voice note as a waveform with its length and hides secondary controls in the menu', async () => {
    const file = attachment('v-1', 'voice.wav', 'audio/wav', 48_000);
    const { onDownload, onOpen } = preview(file);

    expect(screen.getByRole('slider', { name: 'رسالة صوتيَّة' })).toBeInTheDocument();
    expect(screen.getByText('0:00 / 0:02')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'سرعة التشغيل' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'فتح voice.wav' })).toBeNull();

    const trigger = screen.getByRole('button', { name: 'إجراءات الملف رسالة صوتيَّة' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'فتح في المشغّل' }));
    expect(onOpen).toHaveBeenCalledWith(file);

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'حفظ' }));
    expect(onDownload).toHaveBeenCalledWith(file);
  });

  it('treats a Telegram OGG voice note as a voice note and hides its placeholder name', async () => {
    const file = attachment('v-ogg', 'voice.ogg', 'audio/ogg', 48_000);
    preview(file);

    expect(screen.getByRole('slider', { name: 'رسالة صوتيَّة' })).toBeInTheDocument();
    expect(screen.queryByText('voice.ogg')).toBeNull();
    expect(screen.getByRole('button', { name: 'إجراءات الملف رسالة صوتيَّة' })).toBeInTheDocument();
  });

  it('draws other audio as a named, playable row with its length', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(42);
    const file = attachment('a-1', 'song.mp3', 'audio/mpeg', 800_000);
    const { container, onDownload } = preview(file, { resolveUrl: async () => 'blob:song' });

    const audio = await waitFor(() => {
      const element = container.querySelector('audio');
      expect(element).toHaveAttribute('src', 'blob:song');
      return element!;
    });
    fireEvent.loadedMetadata(audio);

    expect(screen.getByText('song.mp3')).toBeInTheDocument();
    expect(screen.getByText('0:00 / 0:42')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تشغيل الملف الصوتي' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'فتح song.mp3' })).toBeNull();

    const trigger = screen.getByRole('button', { name: 'إجراءات الملف song.mp3' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'حفظ' }));
    expect(onDownload).toHaveBeenCalledWith(file);
  });

  it('draws a video first frame, a play badge and its length within a bound', async () => {
    frames.decode.mockResolvedValue({
      frame: 'data:image/jpeg;base64,AAAA',
      durationMs: 42_000,
    });
    const file = attachment('v-2', 'clip.mp4', 'video/mp4', 900_000);
    const { onOpen } = preview(file, { resolveUrl: async () => 'blob:clip' });

    const frame = await screen.findByRole('img', { name: 'clip.mp4' });
    expect(frame).toHaveAttribute('src', 'data:image/jpeg;base64,AAAA');
    expect(screen.getByText('0:42')).toBeInTheDocument();
    expect(frames.decode).toHaveBeenCalledWith(
      'v-2',
      'blob:clip',
      expect.objectContaining({ timeoutMs: 4_000 })
    );
    fireEvent.click(frame);

    expect(onOpen).toHaveBeenCalledWith(file);
  });

  it('decodes a cached video copy without resolving its URL again', async () => {
    media.cached = 'blob:cached-clip';
    frames.decode.mockResolvedValue({ frame: 'data:image/jpeg;base64,AAAA', durationMs: 1_000 });
    const resolveUrl = vi.fn(async () => 'blob:clip');
    const file = attachment('v-cached', 'clip.mp4', 'video/mp4', 900_000);
    preview(file, { resolveUrl });

    const frame = await screen.findByRole('img', { name: 'clip.mp4' });
    expect(frame).toHaveAttribute('src', 'data:image/jpeg;base64,AAAA');
    expect(frames.decode).toHaveBeenCalledWith(
      'v-cached',
      'blob:cached-clip',
      expect.objectContaining({ timeoutMs: 4_000 })
    );
    expect(resolveUrl).not.toHaveBeenCalled();
  });

  it('keeps a play badge when the first frame cannot be decoded', async () => {
    frames.decode.mockResolvedValue({ frame: null, durationMs: 0 });
    const file = attachment('v-3', 'broken.mp4', 'video/mp4', 900_000);
    const { onOpen } = preview(file, { resolveUrl: async () => 'blob:broken' });

    const button = await waitFor(() => {
      expect(frames.decode).toHaveBeenCalled();
      return screen.getByRole('button', { name: 'فتح broken.mp4' });
    });
    expect(screen.queryByRole('img', { name: 'broken.mp4' })).toBeNull();
    expect(button.querySelector('svg')).not.toBeNull();
    fireEvent.click(button);

    expect(onOpen).toHaveBeenCalledWith(file);
  });

  it.each([
    ['pdf', 'تقرير.pdf', 'application/pdf', 'PDF'],
    ['document', 'خطة.docx', DOCX, 'DOCX'],
    ['code', 'index.ts', 'text/plain', 'TS'],
    ['archive', 'أرشيف.zip', 'application/zip', 'ZIP'],
  ])('draws a %s format card and opens it on tap', (_kind, name, mime, type) => {
    const file = attachment(`f-${name}`, name, mime, 3_000);
    const { onOpen } = preview(file);

    expect(screen.getByText(type)).toBeInTheDocument();
    expect(screen.getByText(name)).toBeInTheDocument();
    expect(screen.queryByRole('img')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `فتح ${name}` }));

    expect(onOpen).toHaveBeenCalledWith(file);
  });

  it.each([
    ['svg', 'photo.svg', 'image/svg+xml;charset=utf-8', 'SVG'],
    ['html', 'photo.html', 'text/html', 'HTML'],
  ])('never sends a %s file down the image path', (_kind, name, mime, type) => {
    preview(attachment(`x-${name}`, name, mime, 1_000), {
      resolveUrl: async () => 'blob:unsafe',
    });

    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText(type)).toBeInTheDocument();
  });
});
