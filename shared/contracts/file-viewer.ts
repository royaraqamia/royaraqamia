import {
  CHAT_DOCUMENT_MIME_TYPES,
  chatAttachmentIsReadableText,
} from '@/shared/contracts/chat-constants';

/**
 * The kinds of file the in-app viewer can draw. A `file` is still a file: it
 * opens in the viewer and can be forwarded or downloaded from there, but its
 * bytes are not interpreted.
 */
export const FILE_VIEWER_KINDS = [
  'image',
  'audio',
  'video',
  'pdf',
  'document',
  'code',
  'file',
] as const;

export type FileViewerKind = (typeof FILE_VIEWER_KINDS)[number];

/**
 * The most text the reader will hold. A local surface (a coding diff, a
 * command's output) checks the same bound before offering its door, so a
 * document that cannot be read in the viewer keeps its own in-page rendering.
 */
export const FILE_VIEWER_TEXT_MAX_BYTES = 2 * 1024 * 1024;

/** The viewer's own pessimistic UTF-16 measure, shared with every door. */
export function fileViewerTextFits(text: string): boolean {
  return text.length * 2 <= FILE_VIEWER_TEXT_MAX_BYTES;
}

/** A subtitle track a viewer can attach to a video when the file carries one. */
export interface FileViewerTextTrack {
  src: string;
  label: string;
  /** BCP 47 language code, e.g. `ar` or `en`. */
  language: string;
  default?: boolean;
}

/** One file a viewer can open. Its bytes are resolved only when it is shown. */
export interface FileViewerItem {
  id: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  /** Set for chat attachments, whose document text is extracted on the server. */
  conversationId?: string;
  /** Set for a generated document, whose text route takes a storage path. */
  mediaPath?: string;
  /** Sidecar captions/subtitles when the attachment carries them. */
  textTracks?: readonly FileViewerTextTrack[];
  /** Words spoken in a voice note or generated speech, when available. */
  transcript?: string | null;
  /** The chat line a picture came from, for jump-to-message in the viewer. */
  messageId?: string;
  /** Picture dimensions, when known, to reserve the box and read metadata. */
  width?: number | null;
  height?: number | null;
  /** A BlurHash placeholder for a picture whose bytes are still arriving. */
  blurhash?: string | null;
  /** Optional attribution shown in the viewer's info panel. */
  senderName?: string | null;
  createdAt?: string | null;
  resolveUrl: () => Promise<string | null>;
  /**
   * A server-rendered page picture for a PDF (`page` is 1-based, `rotation`
   * clockwise degrees), when the surface can reach one. The PDF reader starts
   * on this view when offered and can switch back to the vector document.
   */
  resolvePreviewUrl?: (page: number, rotation?: number) => string | null;
  /**
   * The attachment-disposition URL for an explicit save. Absent when the
   * surface's `onDownload` owns the save; otherwise the viewer falls back to
   * `resolveUrl` and a browser download anchor.
   */
  resolveDownloadUrl?: () => Promise<string | null>;
}

/**
 * Raster types only. SVG is a document with scripts, and HEIC/HEIF are not
 * decoded by the WebView this app ships, so none of them take the image path.
 * The same exact list keeps a parameter-smuggled `image/svg+xml;charset=utf-8`
 * out of an `<img>` (issue #1852).
 */
const IMAGE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
]);

const AUDIO_MIME = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/webm',
  'audio/flac',
]);

const VIDEO_MIME = new Set(['video/mp4', 'video/webm', 'video/ogg']);

/**
 * A file whose browser-reported type is `application/octet-stream` still has
 * a name. The extension only ever chooses a text renderer, never a media one:
 * a `photo.html` named `.png` is not opened as a picture.
 */
const CODE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'json',
  'jsonc',
  'csv',
  'py',
  'sql',
  'css',
  'scss',
  'html',
  'htm',
  'xml',
  'md',
  'markdown',
  'yml',
  'yaml',
  'sh',
  'bash',
  'go',
  'rs',
  'java',
  'kt',
  'kts',
  'rb',
  'php',
  'c',
  'cc',
  'cpp',
  'h',
  'hpp',
  'cs',
  'swift',
  'vue',
  'svelte',
  'diff',
  'patch',
  'txt',
  'log',
  'env',
]);

function normalizedMime(mimeType: string): string {
  return mimeType.trim().toLowerCase().split(';')[0]?.trim() ?? '';
}

function extensionOf(fileName: string): string {
  const name = fileName.split(/[\\/]/).pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** The one decision both clients use: what renderer opens this file. */
export function fileViewerKind(mimeType: string, fileName: string): FileViewerKind {
  const mime = normalizedMime(mimeType);

  if (mime === 'application/pdf') return 'pdf';
  if (IMAGE_MIME.has(mime)) return 'image';
  if (AUDIO_MIME.has(mime)) return 'audio';
  if (VIDEO_MIME.has(mime)) return 'video';
  if ((CHAT_DOCUMENT_MIME_TYPES as readonly string[]).includes(mime)) return 'document';
  if (chatAttachmentIsReadableText(mime)) return 'code';
  if (CODE_EXTENSIONS.has(extensionOf(fileName))) return 'code';

  return 'file';
}

/**
 * The language hint for the code renderer. It is only a colour choice: the
 * renderer never executes what it highlights, and an unknown name is plain
 * text.
 */
export function fileViewerLanguage(fileName: string, mimeType: string): string | null {
  const byMime: Record<string, string> = {
    'application/json': 'json',
    'application/xml': 'xml',
    'application/javascript': 'javascript',
    'application/x-yaml': 'yaml',
    'text/x-diff': 'diff',
    'text/x-patch': 'diff',
  };
  const fromMime = byMime[normalizedMime(mimeType)];
  if (fromMime) return fromMime;

  const extension = extensionOf(fileName);
  const byExtension: Record<string, string> = {
    ts: 'typescript',
    tsx: 'typescript',
    js: 'javascript',
    jsx: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    json: 'json',
    jsonc: 'json',
    py: 'python',
    sql: 'sql',
    css: 'css',
    scss: 'css',
    html: 'xml',
    htm: 'xml',
    xml: 'xml',
    yml: 'yaml',
    yaml: 'yaml',
    sh: 'bash',
    bash: 'bash',
    go: 'go',
    rs: 'rust',
    java: 'java',
    kt: 'kotlin',
    kts: 'kotlin',
    rb: 'ruby',
    php: 'php',
    c: 'c',
    cc: 'cpp',
    cpp: 'cpp',
    h: 'c',
    hpp: 'cpp',
    cs: 'csharp',
    swift: 'swift',
    md: 'markdown',
    markdown: 'markdown',
    diff: 'diff',
    patch: 'diff',
  };
  return byExtension[extension] ?? null;
}
