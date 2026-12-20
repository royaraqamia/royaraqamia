/**
 * Preview frames for the video scrubber, extracted in the browser from the
 * same short-lived URL the player uses. Frames are kept only in memory (a data
 * URL thumbnail per second bucket, bounded), so no video bytes are written to
 * the device and a scrubbed clip pays for each frame at most once per session.
 */
const MAX_EDGE = 240;
const MAX_FRAMES = 40;
const FRAME_TIMEOUT_MS = 4_000;

const frames = new Map<string, string>();

function remember(key: string, frame: string): void {
  if (frames.has(key)) frames.delete(key);
  frames.set(key, frame);
  while (frames.size > MAX_FRAMES) {
    const oldest = frames.keys().next().value;
    if (oldest === undefined) break;
    frames.delete(oldest);
  }
}

export function cachedVideoFrame(id: string, timeMs: number): string | null {
  return frames.get(`${id}|${Math.round(timeMs / 1_000)}`) ?? null;
}

export function resetVideoFrames(): void {
  frames.clear();
}

/**
 * Draw one frame at `timeMs` into a small JPEG data URL. Null means the frame
 * could not be decoded (unsupported codec, cross-origin canvas, timeout); the
 * scrubber then shows the time label instead of a preview.
 */
export function captureVideoFrame(id: string, url: string, timeMs: number): Promise<string | null> {
  const key = `${id}|${Math.round(timeMs / 1_000)}`;
  const cached = frames.get(key);
  if (cached) return Promise.resolve(cached);
  if (typeof document === 'undefined') return Promise.resolve(null);

  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';

    let settled = false;
    let timer = 0;
    let target = Math.max(0, timeMs / 1_000);

    const finish = (frame: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeEventListener('loadedmetadata', onMetadata);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // The element is detached; nothing else to clean.
      }
      if (frame) remember(key, frame);
      resolve(frame);
    };

    const draw = () => {
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!width || !height) {
        finish(null);
        return;
      }
      const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d');
      if (!context) {
        finish(null);
        return;
      }
      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL('image/jpeg', 0.7));
      } catch {
        finish(null);
      }
    };

    function onMetadata() {
      const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
      if (duration > 0) target = Math.min(target, Math.max(0, duration - 0.05));
      if (target <= 0) {
        draw();
        return;
      }
      try {
        video.currentTime = target;
      } catch {
        finish(null);
      }
    }

    function onSeeked() {
      draw();
    }

    function onError() {
      finish(null);
    }

    video.addEventListener('loadedmetadata', onMetadata);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    timer = window.setTimeout(() => finish(null), FRAME_TIMEOUT_MS);
    video.src = url;
    try {
      video.load();
    } catch {
      finish(null);
    }
  });
}
