import { CHAT_ATTACHMENT_BATCH_LIMIT } from '@/shared/contracts/chat-constants';
import type { ChatAttachment } from '@/shared/contracts/chat';
import type { LocalIdentity } from '@/frontend/shared/local-store/identity';
import {
  getChatAttachmentUrl,
  getChatAttachmentUrls,
  type ChatAttachmentFile,
} from '@/frontend/api/chats';
import { ChatsLocalStore, localAttachmentMediaKey } from '@/frontend/api/chats/local-store';
import { attachmentMediaKey, cacheChatAttachment } from '@/frontend/api/chats/media-cache';

/**
 * The thread's attachment media, owned outside any one screen mount (#2302,
 * #2326): one identity-scoped session holds fresh page-signed URLs, blob URLs
 * for bytes already in the Local Store, and the page batch in flight. Signed
 * URLs stay ephemeral; only the Local Store's media cache persists bytes
 * (ADR-0139, ADR-0247).
 */

/** How long a page-batch signed URL is trusted: the server's minute minus fetch slack. */
export const CHAT_ATTACHMENT_URL_FRESH_MS = 40_000;

/** One attachment: signed URL/timestamp, device blob URL, and its pending batch. */
interface Entry {
  s?: [string, number];
  b?: string;
  w?: Promise<void>;
}

/** Blob URLs this session owns, so a row's unmount cleanup never revokes them. */
const owned = new Set<string>();

function own(blob: Blob): string {
  const url = URL.createObjectURL(blob);
  owned.add(url);
  return url;
}

function revoke(url: string | undefined): void {
  if (!url) return;
  owned.delete(url);
  if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}

/** Whether a `blob:` URL belongs to the media session and outlives the row. */
export function isSessionOwnedMediaUrl(url: string | null | undefined): boolean {
  return Boolean(url) && owned.has(url as string);
}

class AttachmentMediaSession {
  private entries = new Map<string, Entry>();

  /** The ready device copy, synchronously, for a first paint from cache. */
  peekCached(id: string): string | null {
    return this.entries.get(id)?.b ?? null;
  }

  /** A ready device or fresh signed URL, or null. */
  peek(id: string): string | null {
    const entry = this.entries.get(id);
    if (entry?.b) return entry.b;
    const signed = entry?.s;
    return signed && Date.now() - signed[1] < CHAT_ATTACHMENT_URL_FRESH_MS ? signed[0] : null;
  }

  /**
   * Signs every attachment of a row set the page holds in one request (#2302).
   * Files already ready are left alone; a row waiting on this batch joins it
   * instead of asking the single route.
   */
  async warm(conversationId: string, attachments: readonly ChatAttachment[]): Promise<void> {
    const ids = [...new Set(attachments.map((attachment) => attachment.id))]
      .filter((id) => !this.peek(id) && !this.entries.get(id)?.w)
      .slice(0, CHAT_ATTACHMENT_BATCH_LIMIT);
    if (ids.length === 0) return;

    const at = Date.now();
    const request = getChatAttachmentUrls(conversationId, ids)
      .then((files: readonly ChatAttachmentFile[]) => {
        for (const file of files) {
          if (file.id && file.url) this.entry(file.id).s = [file.url, at];
        }
      })
      .catch(() => undefined);
    for (const id of ids) (this.entries.get(id) ?? this.entry(id)).w = request;
    await request;
    for (const id of ids) {
      const entry = this.entries.get(id);
      if (entry?.w === request) delete entry.w;
    }
  }

  /**
   * The URL a row should draw: a blob URL when the device holds the bytes, else
   * a signed URL (from the page batch when one covers it, or the single route).
   */
  resolve(
    store: ChatsLocalStore | null,
    conversationId: string,
    attachment: ChatAttachment
  ): Promise<string | null> {
    const cached = this.peekCached(attachment.id);
    if (cached) return Promise.resolve(cached);
    return this.load(store, conversationId, attachment);
  }

  /** Revokes every object URL and forgets every resolved entry. */
  clear(): void {
    this.entries.forEach((entry) => revoke(entry.b));
    this.entries.clear();
  }

  private async load(
    store: ChatsLocalStore | null,
    conversationId: string,
    attachment: ChatAttachment
  ): Promise<string | null> {
    if (store) {
      const key = localAttachmentMediaKey(attachment.id) ?? attachmentMediaKey(attachment.id);
      const blob = await store.getMedia(key).catch(() => null);
      if (blob) return this.rememberBlob(attachment, blob);
    }

    // Another mount may have answered while the store read.
    const cached = this.peekCached(attachment.id);
    if (cached) return cached;
    const batch = this.entries.get(attachment.id)?.w;
    if (batch) await batch;

    let signed = this.peek(attachment.id);
    if (!signed) {
      const file = await getChatAttachmentUrl(conversationId, attachment.id);
      if (!file?.url) return null;
      this.entry(attachment.id).s = [file.url, Date.now()];
      signed = file.url;
    }
    if (!store) return signed;
    const blob = await cacheChatAttachment(store, conversationId, attachment, signed);
    return blob ? this.rememberBlob(attachment, blob) : signed;
  }

  private rememberBlob(attachment: ChatAttachment, blob: Blob): string {
    const entry = this.entry(attachment.id);
    revoke(entry.b);
    const url = own(blob);
    entry.b = url;
    return url;
  }

  private entry(id: string): Entry {
    let entry = this.entries.get(id);
    if (!entry) {
      entry = {};
      this.entries.set(id, entry);
    }
    return entry;
  }
}

const sessions = new Map<LocalIdentity, AttachmentMediaSession>();

/** The one media session an identity's chat surfaces share for the document. */
export function attachmentMediaSession(identity: LocalIdentity): AttachmentMediaSession {
  let session = sessions.get(identity);
  if (!session) sessions.set(identity, (session = new AttachmentMediaSession()));
  return session;
}

/** Revokes one identity's object URLs, e.g. when an identity swap lands. */
export function clearAttachmentMediaSession(identity: LocalIdentity): void {
  const session = sessions.get(identity);
  if (!session) return;
  session.clear();
  sessions.delete(identity);
}

/** Revokes every identity's object URLs. */
export function clearAttachmentMediaSessions(): void {
  sessions.forEach((session) => session.clear());
  sessions.clear();
}
