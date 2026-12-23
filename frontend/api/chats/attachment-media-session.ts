/**
 * The thread's attachment media, owned outside any one screen mount (#2302,
 * #2326): one identity-scoped session holds fresh page-signed URLs, blob URLs
 * for bytes already in the Local Store, and one in-flight batch or single task
 * per attachment. Signed URLs stay ephemeral; only the Local Store's media
 * cache persists bytes (ADR-0139, ADR-0247).
 */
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

/** How long a page-batch signed URL is trusted: the server's minute minus fetch slack. */
export const CHAT_ATTACHMENT_URL_FRESH_MS = 40_000;
/** One attachment: signed URL/timestamp, device blob URL, single and batch tasks. */
interface Entry {
  s?: [string, number];
  b?: string;
  p?: Promise<string | null>;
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

export class AttachmentMediaSession {
  private e = new Map<string, Entry>();
  private l = new Set<() => void>();
  /** Bumped by clear() so an answer landing after the purge is dropped. */
  private g = 0;

  /** The ready device copy, synchronously, for a first paint from cache. */
  peekCached(id: string): string | null {
    return this.e.get(id)?.b ?? null;
  }

  peek(id: string): string | null {
    const ready = this.peekCached(id);
    if (ready) return ready;
    const signed = this.e.get(id)?.s;
    return signed && Date.now() - signed[1] < CHAT_ATTACHMENT_URL_FRESH_MS ? signed[0] : null;
  }

  subscribe(fn: () => void): () => void {
    this.l.add(fn);
    return () => {
      this.l.delete(fn);
    };
  }

  noteSignedUrls(files: readonly ChatAttachmentFile[]): void {
    const at = Date.now();
    for (const file of files) {
      if (file.id && file.url) this.get(file.id).s = [file.url, at];
    }
  }

  /** Signs a row set's files in one page batch, reusing any fresh answer. */
  async warm(conversationId: string, attachments: readonly ChatAttachment[]): Promise<void> {
    const g = this.g;
    const ids = [...new Set(attachments.map((a) => a.id))]
      .filter((id) => !this.peek(id) && !this.e.get(id)?.w)
      .slice(0, CHAT_ATTACHMENT_BATCH_LIMIT);
    if (!ids.length) return;
    const req = getChatAttachmentUrls(conversationId, ids)
      .then((files) => {
        if (g === this.g) this.noteSignedUrls(files);
      })
      .catch(() => undefined);
    const entries = ids.map((id) => this.get(id));
    for (const e of entries) e.w = req;
    await req;
    for (const e of entries) if (e.w === req) e.w = undefined;
  }

  /** The blob URL when cached, else a batch/single signed URL; concurrent calls share one task. */
  resolve(
    store: ChatsLocalStore | null,
    conversationId: string,
    attachment: ChatAttachment
  ): Promise<string | null> {
    const e = this.get(attachment.id);
    if (e.b) return Promise.resolve(e.b);
    if (e.p) return e.p;
    const g = this.g;
    const task = this.load(store, conversationId, attachment, g).finally(() => {
      if (e.p === task) e.p = undefined;
    });
    e.p = task;
    return task;
  }

  clear(): void {
    this.g += 1;
    this.e.forEach((entry) => revoke(entry.b));
    this.e.clear();
    this.emit();
  }

  private async load(
    store: ChatsLocalStore | null,
    cid: string,
    a: ChatAttachment,
    g: number
  ): Promise<string | null> {
    if (store) {
      const blob = await store
        .getMedia(localAttachmentMediaKey(a.id) ?? attachmentMediaKey(a.id))
        .catch(() => null);
      if (g !== this.g) return null;
      if (blob) return this.blob(a, blob);
    }
    const cached = this.peekCached(a.id);
    if (cached) return cached;
    const batch = this.e.get(a.id)?.w;
    if (batch) await batch;
    if (g !== this.g) return null;
    let signed = this.peek(a.id);
    if (!signed) {
      const file = await getChatAttachmentUrl(cid, a.id);
      if (g !== this.g || !file?.url) return null;
      this.get(a.id).s = [file.url, Date.now()];
      signed = file.url;
    }
    if (!store) return signed;
    const blob = await cacheChatAttachment(store, cid, a, signed);
    if (g !== this.g) return null;
    return blob ? this.blob(a, blob) : signed;
  }

  /** Keeps up to 64 attachment entries, revoking the oldest blob when the window overflows. */
  private blob(a: ChatAttachment, blob: Blob): string {
    const e = this.get(a.id);
    revoke(e.b);
    const url = own(blob);
    e.b = url;
    if (this.e.size > 64) {
      const oldest = this.e.keys().next().value;
      if (oldest && oldest !== a.id) {
        revoke(this.e.get(oldest)?.b);
        this.e.delete(oldest);
      }
    }
    this.emit();
    return url;
  }

  private get(id: string): Entry {
    let e = this.e.get(id);
    if (!e) this.e.set(id, (e = {}));
    return e;
  }

  private emit(): void {
    this.l.forEach((fn) => fn());
  }
}

const sessions = new Map<LocalIdentity, AttachmentMediaSession>();
export function attachmentMediaSession(identity: LocalIdentity): AttachmentMediaSession {
  let s = sessions.get(identity);
  if (!s) sessions.set(identity, (s = new AttachmentMediaSession()));
  return s;
}
export function clearAttachmentMediaSession(identity: LocalIdentity): void {
  const s = sessions.get(identity);
  if (!s) return;
  s.clear();
  sessions.delete(identity);
}
export function clearAttachmentMediaSessions(): void {
  sessions.forEach((s) => s.clear());
  sessions.clear();
}
