/** The chat-media contract's values, apart from its schemas. */

export const CHAT_MEDIA_KINDS = ['image', 'video', 'audio', 'file'] as const;
export type ChatMediaKind = (typeof CHAT_MEDIA_KINDS)[number];

/** Up to four generated files ride one assistant reply. */
export const CHAT_MEDIA_MAX_COUNT = 4;

/** The bucket's own per-file ceiling: a 25 MB object (ADR-0113). */
export const CHAT_MEDIA_MAX_BYTES = 25 * 1024 * 1024;

/** The one route that turns a stored object into a short-lived signed URL. */
export const CHAT_MEDIA_ROUTE = '/api/chats/media';

/** Words extracted from a generated document, for the same viewer. */
export const CHAT_MEDIA_TEXT_ROUTE = '/api/chats/media/text';

/** One page of a generated PDF as a server-rendered picture. */
export const CHAT_MEDIA_PREVIEW_ROUTE = '/api/chats/media/preview';

/**
 * The curated catalogue row that can produce billable media (ADR-0216). It is
 * kept for the catalogue mirror and the media-app refusal sentence; any
 * connected MCP tool whose result carries a media link is now stored through
 * the same guarded seam.
 */
export const HIGGSFIELD_REGISTRY_NAME = 'io.higgsfield/mcp';

export const MEDIA_APP_REGISTRY_NAMES: readonly string[] = [HIGGSFIELD_REGISTRY_NAME];

/** The image formats the chat renders; SVG stays a file (a script, not a picture). */
const IMAGE_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
]);

const VIDEO_MIME = new Set(['video/mp4', 'video/webm', 'video/ogg']);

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

const MIME_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;

/** The kind a fetched file is stored as, or null when it cannot be a media row. */
export function chatMediaKindForMime(mimeType: string, fileName?: string): ChatMediaKind | null {
  const raw = mimeType.trim().toLowerCase().split(';')[0]?.trim() ?? '';
  const mime = raw === 'application/octet-stream' ? '' : raw;

  if (IMAGE_MIME.has(mime)) return 'image';
  if (VIDEO_MIME.has(mime)) return 'video';
  if (AUDIO_MIME.has(mime)) return 'audio';
  if (mime && MIME_PATTERN.test(mime)) return 'file';

  // Some providers omit or genericise the Content-Type; only a recognized
  // media extension may rescue the classification, and never for image/svg.
  const name = (fileName ?? '').trim().toLowerCase();
  if (
    name.endsWith('.png') ||
    name.endsWith('.jpg') ||
    name.endsWith('.jpeg') ||
    name.endsWith('.webp') ||
    name.endsWith('.gif') ||
    name.endsWith('.avif') ||
    name.endsWith('.bmp')
  )
    return 'image';
  if (name.endsWith('.mp4') || name.endsWith('.webm') || name.endsWith('.ogv')) return 'video';
  if (
    name.endsWith('.wav') ||
    name.endsWith('.mp3') ||
    name.endsWith('.m4a') ||
    name.endsWith('.aac') ||
    name.endsWith('.ogg') ||
    name.endsWith('.flac')
  )
    return 'audio';
  if (name && /\.[a-z0-9]{1,10}$/.test(name)) return 'file';
  return null;
}

/** The one Arabic sentence a spent-credit or vendor refusal produces. */
export const CHAT_MEDIA_UNAVAILABLE =
  'تعذّر إنشاء الملف من التطبيق المرتبط؛ رصيد التطبيق غير كافٍ أو أن الخدمة رفضت الطلب.';

/** Alt text, from the same contract both clients read. */
export const CHAT_MEDIA_ALT: Record<ChatMediaKind, string> = {
  image: 'صورة أنشأها التطبيق المرتبط',
  video: 'فيديو أنشأه التطبيق المرتبط',
  audio: 'تسجيل صوتي أنشأه التطبيق المرتبط',
  file: 'ملف أنشأه التطبيق المرتبط',
};

export { chatMediaFileName, chatMediaList, chatMediaLocation } from './chat-media-file-name';
