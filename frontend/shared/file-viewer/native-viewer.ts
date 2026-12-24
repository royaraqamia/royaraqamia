import capabilities from '@/shared/fixtures/file-viewer/capabilities.json';
import {
  fileViewerKind,
  type FileViewerItem,
  type FileViewerKind,
} from '@/shared/contracts/file-viewer';
import { isNativeApp, nativePlugin } from '@/frontend/shared/native-shell';

export type NativeViewerKind =
  'IMAGE' | 'TEXT' | 'ENV' | 'PDF' | 'AUDIO' | 'VIDEO' | 'DOCUMENT' | 'OFFICE' | 'APK' | 'UNKNOWN';

export interface NativeViewerCapabilities {
  schemaVersion: number;
  nativeDoors: boolean;
  limits: {
    urlBytes: number;
    dataUrlChars: number;
    dataBytes: number;
    textBytes: number;
  };
  capabilities: Record<FileViewerKind, { door: boolean; nativeKinds: NativeViewerKind[] }>;
}

export interface NativeViewerSource {
  type: 'url' | 'data' | 'text';
  value: string;
}

export interface NativeViewerOpenOptions {
  fileName: string;
  mimeType: string;
  byteSize: number;
  source: NativeViewerSource;
}

export interface NativeFileViewerPlugin {
  open(options: NativeViewerOpenOptions): Promise<{ opened?: boolean } | void>;
  /**
   * Chunked transfer for local `File`/Blob picks: the native loading screen
   * opens immediately, the page streams bounded base64 chunks into the same
   * transient session, and finish publishes it to the viewer. Optional only
   * for older installed shells.
   */
  begin?(options: {
    fileName: string;
    mimeType: string;
    byteSize: number;
  }): Promise<{ opened?: boolean; token?: string } | void>;
  append?(options: { token: string; data: string }): Promise<{ ok?: boolean } | void>;
  finish?(options: { token: string; failed?: boolean }): Promise<{ ok?: boolean } | void>;
}

export const NATIVE_VIEWER_CAPABILITIES = capabilities as unknown as NativeViewerCapabilities;

/** The doors stay on the React viewer until the owner's device parity gate opens. */
export function nativeFileViewerDoorsEnabled(
  caps: NativeViewerCapabilities = NATIVE_VIEWER_CAPABILITIES
): boolean {
  return caps.nativeDoors === true;
}

export function canUseNativeViewer(
  kind: FileViewerKind,
  caps: NativeViewerCapabilities = NATIVE_VIEWER_CAPABILITIES
): boolean {
  return caps.capabilities[kind]?.door === true;
}

/** Absolute http(s) sources only; credentials and non-web schemes stay in React. */
export function absoluteNativeSource(
  url: string,
  origin: string = typeof window !== 'undefined' ? window.location.origin : ''
): string | null {
  const value = url.trim();
  if (!value) return null;
  try {
    const parsed = new URL(value, origin || undefined);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function nativeViewerSource(
  resolvedUrl: string,
  byteSize: number,
  caps: NativeViewerCapabilities = NATIVE_VIEWER_CAPABILITIES
): NativeViewerSource | null {
  if (resolvedUrl.startsWith('data:')) {
    if (resolvedUrl.length > caps.limits.dataUrlChars) return null;
    return { type: 'data', value: resolvedUrl };
  }
  const absolute = absoluteNativeSource(resolvedUrl);
  if (!absolute) return null;
  if (Number.isFinite(byteSize) && byteSize > caps.limits.urlBytes) return null;
  return { type: 'url', value: absolute };
}

async function blobDataUrl(
  url: string,
  fallbackMime: string,
  caps: NativeViewerCapabilities
): Promise<string | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    if (blob.size > caps.limits.dataBytes) return null;
    if (Math.ceil(blob.size / 3) * 4 + 64 > caps.limits.dataUrlChars) return null;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 8_192) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 8_192));
    }
    const mime = (blob.type || fallbackMime || 'application/octet-stream').split(';')[0];
    return `data:${mime};base64,${btoa(binary)}`;
  } catch {
    return null;
  }
}

/**
 * Asks the shell's narrow FileViewer Capacitor plugin to open one item in the
 * native device viewer. The bridge materializes a transient private copy only
 * for the session, never attaching the app's cookies or session; any refusal,
 * unsupported kind or missing plugin returns false so the caller keeps the
 * React viewer fallback (ADR-0246).
 */
/** Bounded slices keep each Capacitor call small and memory flat. */
const TRANSFER_CHUNK_BYTES = 512 * 1024;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8_192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8_192));
  }
  return btoa(binary);
}

/**
 * Streams a blob's bytes into the native viewer's transient session. Returns
 * `opened` once the viewer owns the transfer (even if a later chunk fails, the
 * viewer shows the native error rather than a second React viewer opening
 * underneath it), or `unsupported` when the shell lacks the chunk methods so
 * the caller can keep the legacy data-URL path.
 */
async function openChunked(
  plugin: NativeFileViewerPlugin,
  item: FileViewerItem,
  resolvedUrl: string,
  byteSize: number,
  caps: NativeViewerCapabilities
): Promise<'opened' | 'unsupported' | 'failed'> {
  if (
    typeof plugin.begin !== 'function' ||
    typeof plugin.append !== 'function' ||
    typeof plugin.finish !== 'function'
  ) {
    return 'unsupported';
  }
  if (Number.isFinite(byteSize) && byteSize > caps.limits.urlBytes) return 'failed';
  let begun: { opened?: boolean; token?: string } | void;
  try {
    begun = await plugin.begin({
      fileName: item.fileName,
      mimeType: item.mimeType,
      byteSize,
    });
  } catch {
    return 'unsupported';
  }
  const token =
    begun && typeof begun === 'object' && typeof begun.token === 'string' ? begun.token : null;
  if (!token) return 'unsupported';

  const append = plugin.append.bind(plugin);
  const finish = plugin.finish.bind(plugin);
  try {
    const response = await fetch(resolvedUrl);
    if (!response.ok) throw new Error('blob read failed');
    const body = response.body as
      | { getReader?: () => { read: () => Promise<{ done: boolean; value?: Uint8Array }> } }
      | null
      | undefined;
    if (body && typeof body.getReader === 'function') {
      const reader = body.getReader();
      let carry = new Uint8Array(0);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const merged = new Uint8Array(carry.length + value.byteLength);
        merged.set(carry, 0);
        merged.set(value, carry.length);
        let offset = 0;
        while (merged.byteLength - offset >= TRANSFER_CHUNK_BYTES) {
          await append({
            token,
            data: bytesToBase64(merged.subarray(offset, offset + TRANSFER_CHUNK_BYTES)),
          });
          offset += TRANSFER_CHUNK_BYTES;
        }
        carry = merged.slice(offset);
      }
      if (carry.byteLength > 0) await append({ token, data: bytesToBase64(carry) });
    } else {
      const blob = await response.blob();
      if (blob.size > caps.limits.urlBytes) throw new Error('too large');
      const bytes = new Uint8Array(await blob.arrayBuffer());
      for (let offset = 0; offset < bytes.byteLength; offset += TRANSFER_CHUNK_BYTES) {
        await append({
          token,
          data: bytesToBase64(bytes.subarray(offset, offset + TRANSFER_CHUNK_BYTES)),
        });
      }
    }
    await finish({ token });
    return 'opened';
  } catch {
    try {
      await finish({ token, failed: true });
    } catch {
      // The viewer's pending-wait timeout still lands on the same error state.
    }
    return 'opened';
  }
}

export async function openInNativeFileViewer(
  item: FileViewerItem,
  options: { capabilities?: NativeViewerCapabilities } = {}
): Promise<boolean> {
  const caps = options.capabilities ?? NATIVE_VIEWER_CAPABILITIES;
  if (!nativeFileViewerDoorsEnabled(caps)) return false;
  if (!isNativeApp()) return false;
  const plugin = nativePlugin<NativeFileViewerPlugin>('FileViewer');
  if (!plugin || typeof plugin.open !== 'function') return false;

  const kind = fileViewerKind(item.mimeType, item.fileName);
  if (!canUseNativeViewer(kind, caps)) return false;

  let resolved: string | null;
  try {
    resolved = await item.resolveUrl();
  } catch {
    return false;
  }
  if (!resolved) return false;

  const byteSize = Number.isFinite(item.byteSize) ? Math.max(0, item.byteSize) : 0;
  let source: NativeViewerSource | null;
  if (resolved.startsWith('blob:')) {
    if (!nativeFileViewerDoorsEnabled(caps)) return false;
    const chunked = await openChunked(plugin, item, resolved, byteSize, caps);
    if (chunked === 'opened') return true;
    if (chunked === 'failed') return false;
    const data = await blobDataUrl(resolved, item.mimeType, caps);
    source = data ? { type: 'data', value: data } : null;
  } else if (resolved.startsWith('data:')) {
    // A locally generated data URL is usually small; stream it in chunks when
    // it has grown past the single-call data ceiling.
    if (
      resolved.length > caps.limits.dataUrlChars &&
      typeof plugin.begin === 'function' &&
      typeof plugin.append === 'function' &&
      typeof plugin.finish === 'function'
    ) {
      const chunked = await openChunked(plugin, item, resolved, byteSize, caps);
      if (chunked === 'opened') return true;
      if (chunked === 'failed') return false;
    }
    source = nativeViewerSource(resolved, byteSize, caps);
  } else {
    source = nativeViewerSource(resolved, byteSize, caps);
  }
  if (!source) return false;

  try {
    const result = await plugin.open({
      fileName: item.fileName,
      mimeType: item.mimeType,
      byteSize,
      source,
    });
    if (result && typeof result === 'object' && result.opened === false) return false;
    return true;
  } catch {
    return false;
  }
}
