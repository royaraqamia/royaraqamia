import type { ChatMedia } from './chat-media';

/**
 * The name the full-screen reader and inline cards show. Kept out of
 * `chat-media.ts` so a client that only draws a picture does not pull in that
 * module's zod schema (ADR-0246's lazy-load budget).
 */
const CHAT_MEDIA_EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/ogg': 'ogv',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/webm': 'weba',
  'audio/flac': 'flac',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/json': 'json',
  'application/zip': 'zip',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};

const KIND_LABELS: Record<ChatMedia['kind'], string> = {
  image: 'صورة منشأة',
  video: 'فيديو منشأ',
  audio: 'تسجيل صوتي منشأ',
  file: 'ملف منشأ',
};

export function chatMediaFileName(
  media: Pick<ChatMedia, 'kind' | 'mimeType' | 'fileName'>
): string {
  const provided = media.fileName?.trim();
  if (provided) return provided;

  const mime = media.mimeType.trim().toLowerCase().split(';')[0] ?? '';
  const extension = CHAT_MEDIA_EXTENSION[mime] ?? 'bin';
  return `${KIND_LABELS[media.kind] ?? KIND_LABELS.file}.${extension}`;
}

/**
 * Normalize a stored or legacy `media` value into a bounded list.
 *
 * Older rows hold one descriptor object; newer rows hold `ChatMedia[]`. The
 * helper is deliberately shape-tolerant so a snapshot written by an older build
 * never breaks the thread, and at most four entries are ever painted.
 */
export function chatMediaList(value: unknown): ChatMedia[] {
  if (!value) return [];
  const raw = Array.isArray(value) ? value : [value];
  return raw.filter(isChatMediaShape).slice(0, 4);
}

function isChatMediaShape(value: unknown): value is ChatMedia {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    (candidate.kind === 'image' ||
      candidate.kind === 'video' ||
      candidate.kind === 'audio' ||
      candidate.kind === 'file') &&
    typeof candidate.url === 'string' &&
    candidate.url.length > 0 &&
    typeof candidate.mimeType === 'string' &&
    candidate.mimeType.length > 0
  );
}

/** The storage coordinates a generated-media route carries, when they parse. */
export function chatMediaLocation(url: string): { conversationId?: string; path?: string } {
  try {
    const parsed = new URL(url, 'https://localhost');
    const conversationId = parsed.searchParams.get('conversationId')?.trim() || undefined;
    const path = parsed.searchParams.get('path')?.trim() || undefined;
    return { conversationId, path };
  } catch {
    return {};
  }
}
