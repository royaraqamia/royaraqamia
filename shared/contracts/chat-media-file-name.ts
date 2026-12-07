import type { ChatMedia } from '@/shared/contracts/chat-media';

/**
 * The name the full-screen reader shows in its header. Kept out of
 * `chat-media.ts` so a client that only draws a picture does not pull in that
 * module's zod schema (ADR-0246's lazy-load budget).
 */
const CHAT_MEDIA_EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
};

export function chatMediaFileName(media: ChatMedia): string {
  const mime = media.mimeType.trim().toLowerCase().split(';')[0] ?? '';
  const extension = CHAT_MEDIA_EXTENSION[mime] ?? 'bin';
  return `${media.kind === 'video' ? 'فيديو منشأ' : 'صورة منشأة'}.${extension}`;
}
