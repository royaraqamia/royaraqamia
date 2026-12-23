/**
 * A video's first frame, drawn in the bubble from the same short-lived URL the
 * viewer would read (#2233). It is a data URL in this module's memory for the
 * life of the page: no server thumbnail pipeline, no device write, and no
 * second copy of the bytes once the frame has been drawn.
 */
export interface VideoPreviewData {
  /** A `data:` URL when the frame could be drawn; null when the play badge wins. */
  frame: string | null;
  durationMs: number;
}

const EMPTY: VideoPreviewData = { frame: null, durationMs: 0 };

/** Keyed by attachment id only — a signed URL never enters a cache key. */
const frameCache = new Map<string, VideoPreviewData>();

/** The longest a decode may run before the play badge stands on its own. */
export const VIDEO_FRAME_TIMEOUT_MS = 4_000;

/** The longest edge of a first frame; a bubble never decodes a full-size image. */
const MAX_FRAME_EDGE = 320;

export function cachedVideoPreview(attachmentId: string): VideoPreviewData | null {
  return frameCache.get(attachmentId) ?? null;
}

interface DecodeOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export function decodeVideoFirstFrame(
  attachmentId: string,
  url: string,
  { signal, timeoutMs = VIDEO_FRAME_TIMEOUT_MS }: DecodeOptions = {}
): Promise<VideoPreviewData> {
  return new Promise<VideoPreviewData>((resolve) => {
    if (signal?.aborted) {
      resolve(EMPTY);
      return;
    }

    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.crossOrigin = 'anonymous';

    let settled = false;
    let timer = 0;

    const finish = (data: VideoPreviewData) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener('loadeddata', onFrame);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // A browser that has already dropped the element has nothing to stop.
      }
      if (data.frame) frameCache.set(attachmentId, data);
      resolve(data);
    };

    const onFrame = () => {
      const duration =
        Number.isFinite(video.duration) && video.duration > 0 ? video.duration * 1_000 : 0;
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!width || !height) {
        finish({ frame: null, durationMs: duration });
        return;
      }

      const scale = Math.min(1, MAX_FRAME_EDGE / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d');
      if (!context) {
        finish({ frame: null, durationMs: duration });
        return;
      }

      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish({ frame: canvas.toDataURL('image/jpeg', 0.72), durationMs: duration });
      } catch {
        // A cross-origin file cannot be read back out of a canvas. The badge
        // still opens the viewer, where the browser draws the video itself.
        finish({ frame: null, durationMs: duration });
      }
    };

    const onError = () => finish(EMPTY);
    const onAbort = () => finish(EMPTY);

    video.addEventListener('loadeddata', onFrame);
    video.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = window.setTimeout(() => finish(EMPTY), timeoutMs);
    video.src = url;
    try {
      video.load();
    } catch {
      // The timeout and the error listener still bound the attempt.
    }
  });
}

import { isSessionOwnedMediaUrl } from '@/frontend/api/chats/attachment-media-session';

/**
 * A blob URL belongs to this row; a signed URL belongs to the network; a blob
 * URL held by the shared attachment media session belongs to that session and
 * outlives the row.
 */
export function revokePreviewUrl(url: string | null): void {
  if (
    url?.startsWith('blob:') &&
    !isSessionOwnedMediaUrl(url) &&
    typeof URL.revokeObjectURL === 'function'
  ) {
    URL.revokeObjectURL(url);
  }
}
