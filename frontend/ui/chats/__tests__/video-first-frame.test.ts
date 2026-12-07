import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  cachedVideoPreview,
  decodeVideoFirstFrame,
  revokePreviewUrl,
  VIDEO_FRAME_TIMEOUT_MS,
} from '@/frontend/ui/chats/video-first-frame';

function fakeVideo() {
  const listeners = new Map<string, EventListener[]>();
  return {
    muted: false,
    playsInline: false,
    preload: '',
    crossOrigin: '',
    src: '',
    duration: 42,
    videoWidth: 640,
    videoHeight: 360,
    pause: vi.fn(),
    load: vi.fn(),
    removeAttribute: vi.fn(),
    addEventListener: vi.fn((type: string, listener: EventListener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    }),
    removeEventListener: vi.fn((type: string, listener: EventListener) => {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((item) => item !== listener)
      );
    }),
    emit(type: string) {
      for (const listener of listeners.get(type) ?? []) listener(new Event(type));
    },
    listeners,
  };
}

function stubDom(video: ReturnType<typeof fakeVideo>, dataUrl: string | (() => string)) {
  const original = document.createElement.bind(document);
  const drawImage = vi.fn();
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage }),
    toDataURL: () => (typeof dataUrl === 'function' ? dataUrl() : dataUrl),
  };
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag === 'video') return video as unknown as HTMLVideoElement;
    if (tag === 'canvas') return canvas as unknown as HTMLCanvasElement;
    return original(tag as 'div');
  }) as typeof document.createElement);
  return { drawImage, canvas };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('video first frames', () => {
  it('draws a bounded frame and keeps it by attachment id in memory', async () => {
    const video = fakeVideo();
    const { canvas, drawImage } = stubDom(video, 'data:image/jpeg;base64,AAAA');

    const decoding = decodeVideoFirstFrame('frame-1', 'blob:clip');
    video.emit('loadeddata');

    await expect(decoding).resolves.toEqual({
      frame: 'data:image/jpeg;base64,AAAA',
      durationMs: 42_000,
    });
    expect(video.muted).toBe(true);
    expect(video.crossOrigin).toBe('anonymous');
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect([canvas.width, canvas.height]).toEqual([320, 180]);
    expect(cachedVideoPreview('frame-1')).toEqual({
      frame: 'data:image/jpeg;base64,AAAA',
      durationMs: 42_000,
    });
    expect(cachedVideoPreview('another-id')).toBeNull();
    expect(video.pause).toHaveBeenCalled();
  });

  it('falls back to the badge when a frame cannot be read back from the canvas', async () => {
    const video = fakeVideo();
    stubDom(video, () => {
      throw new Error('tainted');
    });

    const decoding = decodeVideoFirstFrame('frame-2', 'https://example.test/signed');
    video.emit('loadeddata');

    await expect(decoding).resolves.toEqual({ frame: null, durationMs: 42_000 });
    expect(cachedVideoPreview('frame-2')).toBeNull();
  });

  it('stops an undecodable attempt at its bound and caches nothing', async () => {
    vi.useFakeTimers();
    const video = fakeVideo();
    stubDom(video, 'data:image/jpeg;base64,AAAA');

    const decoding = decodeVideoFirstFrame('frame-3', 'blob:clip');
    await vi.advanceTimersByTimeAsync(VIDEO_FRAME_TIMEOUT_MS);

    await expect(decoding).resolves.toEqual({ frame: null, durationMs: 0 });
    expect(cachedVideoPreview('frame-3')).toBeNull();
    expect(video.pause).toHaveBeenCalled();
  });

  it('revokes only the blob URLs this row owns', () => {
    const revoke = vi.fn();
    vi.stubGlobal('URL', { revokeObjectURL: revoke });

    revokePreviewUrl('blob:owned');
    revokePreviewUrl('https://example.test/signed');
    revokePreviewUrl(null);

    expect(revoke).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith('blob:owned');
    vi.unstubAllGlobals();
  });
});
