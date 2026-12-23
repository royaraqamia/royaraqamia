import { CHAT_ATTACHMENT_BATCH_LIMIT } from '@/shared/contracts/chat-constants';
import type { ChatAttachment } from '@/shared/contracts/chat';
import type { LocalIdentity } from '@/frontend/shared/local-store/identity';
import { getChatAttachmentUrl, getChatAttachmentUrls } from '@/frontend/api/chats';
import { ChatsLocalStore, localAttachmentMediaKey } from '@/frontend/api/chats/local-store';
import { attachmentMediaKey, cacheChatAttachment } from '@/frontend/api/chats/media-cache';

/**
 * The thread's attachment media, owned outside any one screen mount (#2302,
 * #2326): one identity-scoped session holds fresh page-signed URLs and blob
 * URLs for bytes already in the Local Store. Signed URLs stay ephemeral; only
 * the Local Store's media cache persists bytes (ADR-0139, ADR-0247).
 */

interface Entry {
  s?: [string, number];
  b?: string;
  p?: Promise<string | null>;
}

function revoke(url: string | undefined): void {
  if (url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}

function fresh(entry: Entry | undefined): string | null {
  const signed = entry?.s;
  return signed && Date.now() - signed[1] < 40_000 ? signed[0] : null;
}

class AttachmentMediaSession {
  private entries = new Map<string, Entry>();

  /** The ready device copy, synchronously, for a first paint from cache. */
  peekCached(id: string): string | null {
    return this.entries.get(id)?.b ?? null;
  }

  /**
   * Signs every attachment of a row set the page holds in one request (#2302).
   * Files already ready are left alone.
   */
  async warm(conversationId: string, attachments: readonly ChatAttachment[]): Promise<void> {
    const ids = [...new Set(attachments.map((attachment) => attachment.id))]
      .filter((id) => !this.peekCached(id) && !fresh(this.entries.get(id)))
      .slice(0, CHAT_ATTACHMENT_BATCH_LIMIT);
    if (ids.length === 0) return;

    const at = Date.now();
    const request = getChatAttachmentUrls(conversationId, ids)
      .then((files) => {
        for (const file of files) {
          if (file.id && file.url) this.entry(file.id).s = [file.url, at];
        }
      })
      .catch(() => undefined);
    await request;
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
    const entry = this.entry(attachment.id);
    if (entry.b) return Promise.resolve(entry.b);
    if (entry.p) return entry.p;
    const task = this.load(store, conversationId, attachment).finally(() => {
      if (entry.p === task) delete entry.p;
    });
    entry.p = task;
    return task;
  }

  /** Keeps bytes the device already holds and returns their session-owned blob URL. */
  rememberBlob(id: string, blob: Blob): string {
    const entry = this.entry(id);
    revoke(entry.b);
    const url = URL.createObjectURL(blob);
    entry.b = url;
    return url;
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
      if (blob) return this.rememberBlob(attachment.id, blob);
    }

    // Another mount may have answered while the store read.
    const cached = this.peekCached(attachment.id);
    if (cached) return cached;

    let signed = fresh(this.entries.get(attachment.id));
    if (!signed) {
      const file = await getChatAttachmentUrl(conversationId, attachment.id);
      if (!file?.url) return null;
      this.entry(attachment.id).s = [file.url, Date.now()];
      signed = file.url;
    }
    if (!store) return signed;
    const blob = await cacheChatAttachment(store, conversationId, attachment, signed);
    return blob ? this.rememberBlob(attachment.id, blob) : signed;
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

/** The one media session an identity's chat surfaces share for the document; a new identity drops the old one's URLs. */
export function attachmentMediaSession(identity: LocalIdentity): AttachmentMediaSession {
  let session = sessions.get(identity);
  if (!session) {
    sessions.forEach((other) => other.clear());
    sessions.clear();
    sessions.set(identity, (session = new AttachmentMediaSession()));
  }
  return session;
}
