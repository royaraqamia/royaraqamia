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
  // A chat/generated PDF with a server page fallback keeps the React PDF.js
  // reader inside the shell: PDFium draws broken font subsets literally, while
  // that reader can switch to the server-rendered page pictures.
  if (kind === 'pdf' && item.resolvePreviewUrl) return false;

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
    const data = await blobDataUrl(resolved, item.mimeType, caps);
    source = data ? { type: 'data', value: data } : null;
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
