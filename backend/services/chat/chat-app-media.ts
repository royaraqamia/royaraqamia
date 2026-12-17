import { randomUUID } from 'node:crypto';

import type { ChatAttachmentStorage } from '@/backend/repositories/chat/chat-attachment-storage';
import type { McpAppToolsService } from '@/backend/services/mcp/marketplace/app-tools-service';
import { logger } from '@/backend/shared/logger';
import {
  CHAT_MEDIA_MAX_BYTES,
  CHAT_MEDIA_MAX_COUNT,
  CHAT_MEDIA_ROUTE,
  chatMediaKindForMime,
  type ChatMedia,
  type ChatMediaKind,
} from '@/shared/contracts/chat-media';

/**
 * Files a connected tool produced, as one seam for both ways a tool can run:
 * directly in a turn, and after the member confirms a card (ADR-0216,
 * extended to image/video/audio/file and any connected tool).
 *
 * The answer is data, never instruction. Only a bounded https file URL is
 * followed, only through `mcp-remote`'s guarded fetch with the member's own
 * encrypted token, and the bytes are stored in our bucket. What leaves here is
 * a same-origin route that mints a one-minute signed URL on every read.
 */

export type GeneratedMediaOutcome =
  { status: 'none' } | { status: 'ok'; media: ChatMedia[] } | { status: 'failed' };

/** A tool's link to the file it generated, and what the result said about it. */
interface GeneratedMediaLink {
  url: string;
  mimeType?: string;
  fileName?: string;
}

const MEDIA_FILE_URL =
  /^https:\/\/[^\s<>"']+\.(png|jpe?g|webp|gif|avif|bmp|mp4|webm|ogv|wav|mp3|m4a|aac|ogg|flac|pdf|docx?|xlsx?|pptx?|csv|txt|md|json|zip)(?:[?#][^\s<>"']*)?$/i;

const EXTENSION_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv',
  txt: 'text/plain',
  md: 'text/markdown',
  json: 'application/json',
  zip: 'application/zip',
};

const MIME_EXTENSION: Record<string, string> = {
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
  'text/markdown': 'md',
  'application/json': 'json',
  'application/zip': 'zip',
};

const KIND_LABEL: Record<ChatMediaKind, string> = {
  image: 'صورة منشأة',
  video: 'فيديو منشأ',
  audio: 'تسجيل صوتي منشأ',
  file: 'ملف منشأ',
};

function normalizedMime(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase().split(';')[0]?.trim() ?? '';
}

function nameFromUrl(url: string): string | undefined {
  try {
    const segment = new URL(url).pathname.split('/').pop() ?? '';
    const decoded = decodeURIComponent(segment);
    return decoded || undefined;
  } catch {
    return undefined;
  }
}

function mimeFromUrl(url: string): string | null {
  const name = nameFromUrl(url);
  const extension = name?.split('.').pop()?.toLowerCase();
  return extension ? (EXTENSION_MIME[extension] ?? null) : null;
}

function cleanFileName(value: string | undefined, fallback: string): string {
  const printable = Array.from(value ?? '')
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join('');
  const stripped = printable.split(/[\\/]/).pop()?.trim().slice(0, 120);
  return stripped && stripped.length > 0 ? stripped : fallback;
}

function withExtension(name: string, extension: string): string {
  return name.includes('.') ? name : `${name}.${extension}`;
}

function extensionFor(mimeType: string, fileName: string | undefined, kind: ChatMediaKind): string {
  const mapped = MIME_EXTENSION[mimeType];
  if (mapped) return mapped;
  const fromName = fileName?.split('.').pop()?.toLowerCase();
  if (fromName && /^[a-z0-9]{1,8}$/.test(fromName)) return fromName;
  const subtype = mimeType.split('/')[1]?.split('+')[0]?.split(';')[0]?.toLowerCase() ?? '';
  if (/^[a-z0-9]{1,8}$/.test(subtype) && subtype !== 'octet-stream') return subtype;
  return kind === 'video' ? 'mp4' : kind === 'audio' ? 'mp3' : kind === 'image' ? 'png' : 'bin';
}

function declaredMime(value: unknown): string | undefined {
  return typeof value === 'string' && value.includes('/') ? value : undefined;
}

function declaredName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const name = value.trim();
  return name.length > 0 && name.length <= 255 ? name : undefined;
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * Find the media links in an untrusted tool answer. Bounded in depth and count
 * so a nested provider document cannot hold this scan open, and deduplicated so
 * the same file named twice is stored once.
 */
function collectMediaLinks(
  value: unknown,
  out: GeneratedMediaLink[],
  seen: Set<string>,
  limit: number,
  depth = 0
): void {
  if (out.length >= limit || value == null || depth > 6) return;

  if (typeof value === 'string') {
    const text = value.trim();
    const parsed = /^[[{]/.test(text) ? tryParseJson(text) : null;
    if (parsed !== null) {
      collectMediaLinks(parsed, out, seen, limit, depth + 1);
      return;
    }
    const candidates = text.match(/https:\/\/[^\s<>"']+/g) ?? [];
    for (const candidate of candidates) {
      if (out.length >= limit) return;
      const url = candidate.replace(/[),.;]+$/, '');
      if (!MEDIA_FILE_URL.test(url) || seen.has(url)) continue;
      seen.add(url);
      out.push({ url, mimeType: mimeFromUrl(url) ?? undefined, fileName: nameFromUrl(url) });
    }
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectMediaLinks(item, out, seen, limit, depth + 1);
      if (out.length >= limit) return;
    }
    return;
  }

  if (typeof value !== 'object') return;
  const object = value as Record<string, unknown>;
  const declared = declaredMime(object.mimeType ?? object.contentType ?? object.type);
  const fileName = declaredName(object.fileName ?? object.filename ?? object.name);

  const candidates: Array<[string, boolean]> = [
    ['url', false],
    ['href', false],
    ['imageUrl', true],
    ['videoUrl', true],
    ['audioUrl', true],
    ['fileUrl', true],
    ['downloadUrl', true],
    ['mediaUrl', true],
  ];

  for (const [key, explicit] of candidates) {
    if (out.length >= limit) return;
    const candidate = object[key];
    if (typeof candidate !== 'string') continue;
    const url = candidate.trim();
    if (!url.startsWith('https://') || seen.has(url)) continue;
    const looksLikeMedia =
      explicit ||
      MEDIA_FILE_URL.test(url) ||
      Boolean(declared && chatMediaKindForMime(declared, fileName));
    if (!looksLikeMedia) continue;
    seen.add(url);
    out.push({
      url,
      ...(declared ? { mimeType: declared } : { mimeType: mimeFromUrl(url) ?? undefined }),
      ...(fileName ? { fileName } : {}),
    });
  }

  for (const item of Object.values(object)) {
    if (out.length >= limit) return;
    collectMediaLinks(item, out, seen, limit, depth + 1);
  }
}

/** Every media link in a tool result, bounded to the remaining media slots. */
export function mediaLinksIn(result: unknown, limit: number): GeneratedMediaLink[] {
  if (limit <= 0) return [];
  const envelope = result as { isError?: unknown; structured?: unknown; content?: unknown } | null;
  if (!envelope || typeof envelope !== 'object' || envelope.isError === true) return [];
  const out: GeneratedMediaLink[] = [];
  const seen = new Set<string>();
  collectMediaLinks(envelope.structured, out, seen, limit);
  collectMediaLinks(envelope.content, out, seen, limit);
  return out;
}

export async function storeGeneratedMedia({
  apps,
  attachments,
  userId,
  connectionId,
  conversationId,
  result,
  signal,
  limit = CHAT_MEDIA_MAX_COUNT,
  excludeUrls,
  appName,
}: {
  apps: Pick<McpAppToolsService, 'fetchMedia'>;
  attachments: Pick<ChatAttachmentStorage, 'upload'>;
  userId: string;
  connectionId: string;
  conversationId: string;
  result: unknown;
  signal?: AbortSignal;
  /** How many media slots this turn has left (at most CHAT_MEDIA_MAX_COUNT). */
  limit?: number;
  /** URLs already stored earlier in this same turn. */
  excludeUrls?: ReadonlySet<string>;
  /** The connected app's display name for attribution. */
  appName?: string;
}): Promise<GeneratedMediaOutcome> {
  const envelope = result as { isError?: unknown; structured?: unknown; content?: unknown } | null;
  if (!envelope || typeof envelope !== 'object') return { status: 'none' };
  if (envelope.isError === true) return { status: 'failed' };

  const links = mediaLinksIn(envelope, Math.max(0, Math.min(limit, CHAT_MEDIA_MAX_COUNT))).filter(
    (link) => !excludeUrls?.has(link.url)
  );
  if (links.length === 0) return { status: 'none' };

  const media: ChatMedia[] = [];
  let failed = 0;

  for (const link of links) {
    try {
      const fetched = await apps.fetchMedia({ userId, connectionId, url: link.url, signal });
      const fetchedMime = normalizedMime(fetched.mimeType);
      const declared = fetchedMime || normalizedMime(link.mimeType) || mimeFromUrl(link.url) || '';
      const fallbackName = nameFromUrl(link.url) ?? KIND_LABEL.file;
      const rawName = cleanFileName(link.fileName, fallbackName);
      const kind = chatMediaKindForMime(declared, rawName);
      if (
        !kind ||
        fetched.bytes.byteLength === 0 ||
        fetched.bytes.byteLength > CHAT_MEDIA_MAX_BYTES
      ) {
        failed += 1;
        continue;
      }

      const mimeType = declared || 'application/octet-stream';
      const extension = extensionFor(mimeType, rawName, kind);
      const fileName = withExtension(
        rawName === KIND_LABEL.file ? `${KIND_LABEL[kind]}.${extension}` : rawName,
        extension
      );
      // The path begins with the conversation id: the route that signs it pins
      // that same prefix, so a member cannot borrow a URL from another thread.
      const storagePath = `${conversationId}/generated/${randomUUID()}.${extension}`;
      const stored = await attachments.upload(storagePath, fetched.bytes, mimeType);
      if (!stored) {
        failed += 1;
        continue;
      }

      const query = new URLSearchParams({ conversationId, path: storagePath });
      media.push({
        kind,
        url: `${CHAT_MEDIA_ROUTE}?${query.toString()}`,
        mimeType,
        fileName,
        byteSize: fetched.bytes.byteLength,
        ...(appName ? { appName: appName.slice(0, 120) } : {}),
      });
    } catch (error) {
      failed += 1;
      logger.warn('Assistant app media could not be stored', { error: String(error) });
    }
  }

  if (media.length > 0) return { status: 'ok', media };
  if (failed > 0) return { status: 'failed' };
  return { status: 'none' };
}
