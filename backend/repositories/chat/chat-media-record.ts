import type { Json } from '@/backend/models/database.types';
import {
  CHAT_MEDIA_MAX_COUNT,
  ChatMediaSchema,
  type ChatMedia,
} from '@/shared/contracts/chat-media';

/**
 * The `chat_messages.media` column holds one jsonb object because of its
 * original constraint (`jsonb_typeof(media) = 'object'`, migration
 * 20261227000000). New rows wrap a list of up to four descriptors in
 * `{ items: [...] }`; legacy rows hold one descriptor directly. Both read as
 * the one list the message contract now carries, and writes stay inside the
 * existing constraint without a schema migration.
 */
export function decodeStoredChatMedia(value: unknown): ChatMedia[] | null {
  if (!value || typeof value !== 'object') return null;
  const items = Array.isArray(value)
    ? value
    : Array.isArray((value as { items?: unknown }).items)
      ? (value as { items: unknown[] }).items
      : [value];

  const parsed: ChatMedia[] = [];
  for (const item of items) {
    if (parsed.length >= CHAT_MEDIA_MAX_COUNT) break;
    const candidate = ChatMediaSchema.safeParse(item);
    if (candidate.success) parsed.push(candidate.data);
  }
  return parsed.length > 0 ? parsed : null;
}

/** The object written to jsonb: a legacy-compatible wrapper of one to four items. */
export function encodeStoredChatMedia(media: readonly ChatMedia[] | null | undefined): Json | null {
  if (!media || media.length === 0) return null;
  const items = media.slice(0, CHAT_MEDIA_MAX_COUNT);
  return (items.length === 1 ? items[0] : { items }) as unknown as Json;
}
