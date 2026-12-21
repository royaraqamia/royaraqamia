/**
 * Saving a file the member asked to download.
 *
 * The page used to navigate the WebView to a signed URL (`window.location.assign`).
 * On Android that left the app for the system browser or a media player, and an
 * inline image URL displayed instead of downloading. This seam keeps the
 * download in the app: inside the shell, `window.RoyShellFile` streams the
 * signed URL to Downloads; in a browser, a real download anchor carries the
 * server's attachment disposition without replacing the document.
 */

interface NativeFileBridge {
  call?: (id: string, method: string, payload: string) => void;
}

interface NativeFileSink {
  __royaFileCallback?: (id: string, raw: string) => void;
}

interface NativeFileResult {
  ok?: unknown;
  error?: unknown;
}

let sequence = 0;
const pending = new Map<string, (raw: string) => void>();

function nativeBridge(): NativeFileBridge | undefined {
  if (typeof globalThis === 'undefined') return undefined;
  const candidate = (globalThis as { RoyShellFile?: NativeFileBridge }).RoyShellFile;
  return typeof candidate === 'object' && candidate !== null ? candidate : undefined;
}

function installCallback(): void {
  if (typeof globalThis === 'undefined') return;
  const holder = globalThis as NativeFileSink;
  if (typeof holder.__royaFileCallback === 'function') return;
  holder.__royaFileCallback = (id: string, raw: string) => {
    const resolve = pending.get(id);
    if (!resolve) return;
    pending.delete(id);
    resolve(typeof raw === 'string' ? raw : '');
  };
}

/** True when the bundled document is running inside the Android shell's saver. */
export function hasNativeFileSaver(): boolean {
  return typeof nativeBridge()?.call === 'function';
}

function callNative(method: string, payload: Record<string, unknown>): Promise<void> {
  const bridge = nativeBridge();
  if (typeof bridge?.call !== 'function') {
    return Promise.reject(new Error('native file saver is unavailable'));
  }
  installCallback();
  const id = `roya-file-${++sequence}`;
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error('the download timed out'));
    }, 120_000);
    pending.set(id, (raw) => {
      window.clearTimeout(timer);
      let result: NativeFileResult = {};
      try {
        result = JSON.parse(raw) as NativeFileResult;
      } catch {
        // A malformed answer is a failed save, never reported as success.
      }
      if (result.ok === true) resolve();
      else reject(new Error(typeof result.error === 'string' ? result.error : 'download failed'));
    });
    try {
      bridge.call!(id, method, JSON.stringify(payload));
    } catch {
      window.clearTimeout(timer);
      pending.delete(id);
      reject(new Error('the download could not start'));
    }
  });
}

async function blobToBase64(blob: Blob): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => {
      const data = typeof reader.result === 'string' ? reader.result : '';
      const comma = data.indexOf(',');
      if (comma < 0) reject(new Error('read failed'));
      else resolve(data.slice(comma + 1));
    };
    reader.readAsDataURL(blob);
  });
}

async function saveWithBrowser(url: string, fileName: string): Promise<void> {
  if (typeof document === 'undefined') throw new Error('no document');
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName || 'download';
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/**
 * Saves one file. `url` must be a short-lived signed http(s) URL, a local blob
 * or data URL. Resolves once the Android shell saved it or the browser was
 * handed the download; rejects when the save cannot start.
 */
export async function saveDownload({
  url,
  fileName,
  mimeType,
}: {
  url: string;
  fileName: string;
  mimeType?: string;
}): Promise<void> {
  const cleanName = fileName.trim() || 'download';
  const cleanMime = mimeType?.trim() || 'application/octet-stream';
  if (!url) throw new Error('no file URL');

  if (hasNativeFileSaver()) {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      await callNative('save', { url, fileName: cleanName, mimeType: cleanMime });
      return;
    }
    if (url.startsWith('blob:') || url.startsWith('data:')) {
      const response = await fetch(url);
      if (!response.ok) throw new Error('read failed');
      const base64 = await blobToBase64(await response.blob());
      await callNative('saveBase64', { base64, fileName: cleanName, mimeType: cleanMime });
      return;
    }
    throw new Error('unsupported URL');
  }

  await saveWithBrowser(url, cleanName);
}
