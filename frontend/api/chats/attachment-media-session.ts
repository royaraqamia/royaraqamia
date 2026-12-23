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
 * The thread's attachment media, owned outside any one screen's mount (#2302,
 * #2326).
 *
 * A signed URL lives for a minute and a blob URL belongs to the document, so
 * neither can be persisted in a row. What was missing is a place for them that
 * outlives the component that asked: a chat's rows unmount and remount on every
 * entry, and the previous per-component resolver therefore started from zero
 * each time, minting one request per picture and flashing the download chip in
 * the gap.
 *
 * This session is keyed by identity. It holds:
 *
 *   - the signed URL a page's batch answer minted, trusted for the part of the
 *     server's minute that the fetch still has (the page URL's old rule);
 *   - the blob URL of bytes already on the device, reused across mounts and
 *     revoked only when the session is cleared or its small in-memory budget
 *     evicts the least recently used file; the IndexedDB copy is untouched and
 *     can be read again;
 *   - one in-flight promise per attachment, including a pending batch, so two
 *     mounts of the same picture never sign or fetch it twice.
 *
 * Bytes stay ephemeral here: only the Local Store's media cache persists them
 * (ADR-0139, ADR-0247). The UI asks {@link AttachmentMediaSession.peekCached}
 * synchronously for a device copy it can paint immediately, and
 * {@link AttachmentMediaSession.resolve} for the signed fallback.
 */

/**
 * How long a URL from the page's batch read is trusted (#2302). The server signs
 * for a minute; the rest of that minute is the fetch's, so a picture that mounts
 * late asks for its own URL instead of drawing an expired one.
 */
export const CHAT_ATTACHMENT_URL_FRESH_MS = 40_000;

/**
 * In-memory ceiling for blob URLs kept alive across mounts. The Local Store's
 * media cache has its own 250 MB budget on disk; this one only bounds the
 * decoded/blob objects this document has already opened.
 */
export const CHAT_ATTACHMENT_SESSION_BYTES = 64 * 1024 * 1024;

interface MediaEntry {
  signedUrl?: string;
  signedAt?: number;
  blobUrl?: string;
  blobBytes?: number;
  blobUsedAt?: number;
}

/** Blob URLs the session owns, so a row's unmount cleanup never revokes them. */
const ownedBlobUrls = new Set<string>();

let fallbackBlobId = 0;

/**
 * An object URL for a blob the session owns. A browser always has
 * `createObjectURL`; the fallback keeps a DOM-less test or a stripped sandbox
 * from turning a cached file into an uncached one.
 */
function createOwnedBlobUrl(blob: Blob): string {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const url = URL.createObjectURL(blob);
    ownedBlobUrls.add(url);
    return url;
  }
  fallbackBlobId += 1;
  const url = `blob:attachment-${fallbackBlobId}`;
  ownedBlobUrls.add(url);
  return url;
}

function revokeOwnedBlobUrl(url: string | undefined): void {
  if (!url) return;
  ownedBlobUrls.delete(url);
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

/**
 * Whether a `blob:` URL belongs to the attachment media session, so a row that
 * shares it must leave its lifetime to the session. Tests and DOM-less callers
 * without a session keep the old per-component revoke path.
 */
export function isSessionOwnedMediaUrl(url: string | null | undefined): boolean {
  return Boolean(url) && ownedBlobUrls.has(url as string);
}

export class AttachmentMediaSession {
  private entries = new Map<string, MediaEntry>();
  private inFlight = new Map<string, Promise<string | null>>();
  /** The page batch covering an attachment, until it settles. */
  private batches = new Map<string, Promise<void>>();
  private listeners = new Set<() => void>();
  /** Bumped by {@link clear} so an answer landing after the purge is dropped. */
  private generation = 0;
  /** Attachments currently mounted by a row; the memory budget never evicts them. */
  private retained = new Map<string, number>();

  /** The ready device copy, synchronously, for a first paint from cache. */
  peekCached(attachmentId: string): string | null {
    const entry = this.entries.get(attachmentId);
    if (!entry?.blobUrl) return null;
    entry.blobUsedAt = Date.now();
    return entry.blobUrl;
  }

  /** The fresh signed URL a page batch already minted, if any. */
  peekSigned(attachmentId: string): string | null {
    const entry = this.entries.get(attachmentId);
    if (!entry?.signedUrl || entry.signedAt === undefined) return null;
    return Date.now() - entry.signedAt < CHAT_ATTACHMENT_URL_FRESH_MS ? entry.signedUrl : null;
  }

  /** Any ready URL, preferring the device's copy; used by callers like prefetch. */
  peek(attachmentId: string): string | null {
    return this.peekCached(attachmentId) ?? this.peekSigned(attachmentId);
  }

  isCached(attachmentId: string): boolean {
    return Boolean(this.entries.get(attachmentId)?.blobUrl);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Keeps a mounted row's blob alive until it unmounts. */
  retain(attachmentId: string): void {
    this.retained.set(attachmentId, (this.retained.get(attachmentId) ?? 0) + 1);
  }

  release(attachmentId: string): void {
    const count = (this.retained.get(attachmentId) ?? 0) - 1;
    if (count > 0) this.retained.set(attachmentId, count);
    else this.retained.delete(attachmentId);
  }

  /** Records a batch's signed URLs without disturbing a blob already owned. */
  noteSignedUrls(files: readonly ChatAttachmentFile[]): void {
    this.rememberSignedUrls(files, this.generation);
  }

  private rememberSignedUrls(files: readonly ChatAttachmentFile[], generation: number): void {
    if (generation !== this.generation) return;
    let changed = false;
    const at = Date.now();
    for (const file of files) {
      if (!file.id || !file.url) continue;
      const entry = this.ensureEntry(file.id);
      entry.signedUrl = file.url;
      entry.signedAt = at;
      changed = true;
    }
    if (changed) this.notify();
  }

  /**
   * Signs every attachment of a row set the page holds in one request (#2302).
   * Files already signed by an in-flight batch or already ready (a device copy,
   * or a fresh signed URL) are left alone, as the old page map did.
   */
  async warm(conversationId: string, attachments: readonly ChatAttachment[]): Promise<void> {
    const wanted = [...new Set(attachments.map((attachment) => attachment.id))].filter(
      (id) => !this.peek(id) && !this.batches.has(id)
    );
    if (wanted.length === 0) return;

    const ids = wanted.slice(0, CHAT_ATTACHMENT_BATCH_LIMIT);
    const generation = this.generation;
    const request = getChatAttachmentUrls(conversationId, ids)
      .then((files) => {
        this.rememberSignedUrls(files, generation);
      })
      .catch(() => undefined);
    for (const id of ids) this.batches.set(id, request);
    void request.then(() => {
      for (const id of ids) {
        if (this.batches.get(id) === request) this.batches.delete(id);
      }
    });
    await request;
  }

  /**
   * The URL a row should draw: a blob URL when the device holds the bytes, else
   * a signed URL (from the page batch when one covers it, or the single route).
   * Concurrent asks for the same attachment share one task.
   */
  resolve(
    store: ChatsLocalStore | null,
    conversationId: string,
    attachment: ChatAttachment
  ): Promise<string | null> {
    // Only a device copy can skip the store read: a signed URL answers "the
    // server will give me bytes", not "this device does not already hold them".
    const cached = this.peekCached(attachment.id);
    if (cached) return Promise.resolve(cached);

    const pending = this.inFlight.get(attachment.id);
    if (pending) return pending;

    const generation = this.generation;
    const task = this.load(store, conversationId, attachment, generation).finally(() => {
      if (this.inFlight.get(attachment.id) === task) this.inFlight.delete(attachment.id);
    });
    this.inFlight.set(attachment.id, task);
    return task;
  }

  /** Revokes every object URL and forgets every resolved entry. */
  clear(): void {
    this.generation += 1;
    for (const entry of this.entries.values()) {
      revokeOwnedBlobUrl(entry.blobUrl);
    }
    this.entries.clear();
    this.inFlight.clear();
    this.batches.clear();
    this.notify();
  }

  private async load(
    store: ChatsLocalStore | null,
    conversationId: string,
    attachment: ChatAttachment,
    generation: number
  ): Promise<string | null> {
    if (store) {
      const key = localAttachmentMediaKey(attachment.id) ?? attachmentMediaKey(attachment.id);
      const blob = await store.getMedia(key).catch(() => null);
      if (generation !== this.generation) return null;
      if (blob) return this.rememberBlob(attachment, blob);
    }

    // The batch or another mount may have answered while the store was read.
    const cached = this.peekCached(attachment.id);
    if (cached) return cached;

    const batch = this.batches.get(attachment.id);
    if (batch) await batch;
    if (generation !== this.generation) return null;
    const signed = this.peekSigned(attachment.id);
    if (signed) return this.cacheAndReturn(store, conversationId, attachment, signed, generation);

    const file = await getChatAttachmentUrl(conversationId, attachment.id);
    if (generation !== this.generation) return null;
    if (!file?.url) return null;
    this.rememberSigned(attachment.id, file.url);
    return this.cacheAndReturn(store, conversationId, attachment, file.url, generation);
  }

  /**
   * Keeps the bytes the member just opened on the device (#1033), then returns
   * the blob URL. A failed cache still leaves the signed URL to draw from.
   */
  private async cacheAndReturn(
    store: ChatsLocalStore | null,
    conversationId: string,
    attachment: ChatAttachment,
    signedUrl: string,
    generation: number
  ): Promise<string | null> {
    if (!store) return signedUrl;
    const blob = await cacheChatAttachment(store, conversationId, attachment, signedUrl);
    if (generation !== this.generation) return null;
    if (!blob) return signedUrl;
    return this.rememberBlob(attachment, blob);
  }

  private rememberSigned(attachmentId: string, url: string): void {
    const entry = this.ensureEntry(attachmentId);
    entry.signedUrl = url;
    entry.signedAt = Date.now();
    this.notify();
  }

  private rememberBlob(attachment: ChatAttachment, blob: Blob): string {
    const entry = this.ensureEntry(attachment.id);
    if (entry.blobUrl) revokeOwnedBlobUrl(entry.blobUrl);
    const url = createOwnedBlobUrl(blob);
    entry.blobUrl = url;
    entry.blobBytes = attachment.byteSize > 0 ? attachment.byteSize : blob.size;
    entry.blobUsedAt = Date.now();
    this.evictBlobBudget(attachment.id);
    this.notify();
    return url;
  }

  /** Keeps the session's in-memory blobs bounded, oldest use first. */
  private evictBlobBudget(protectedId: string): void {
    let usage = 0;
    for (const entry of this.entries.values()) usage += entry.blobBytes ?? 0;
    if (usage <= CHAT_ATTACHMENT_SESSION_BYTES) return;

    const candidates = [...this.entries.entries()]
      .filter(
        ([id, entry]) => id !== protectedId && entry.blobUrl && (this.retained.get(id) ?? 0) === 0
      )
      .sort(
        ([aId, a], [bId, b]) => (a.blobUsedAt ?? 0) - (b.blobUsedAt ?? 0) || aId.localeCompare(bId)
      );
    for (const [, entry] of candidates) {
      if (usage <= CHAT_ATTACHMENT_SESSION_BYTES) break;
      usage -= entry.blobBytes ?? 0;
      revokeOwnedBlobUrl(entry.blobUrl);
      delete entry.blobUrl;
      delete entry.blobBytes;
      delete entry.blobUsedAt;
    }
  }

  private ensureEntry(attachmentId: string): MediaEntry {
    let entry = this.entries.get(attachmentId);
    if (!entry) {
      entry = {};
      this.entries.set(attachmentId, entry);
    }
    return entry;
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

const sessions = new Map<LocalIdentity, AttachmentMediaSession>();

/** The one media session an identity's chat surfaces share for the document. */
export function attachmentMediaSession(identity: LocalIdentity): AttachmentMediaSession {
  let session = sessions.get(identity);
  if (!session) {
    session = new AttachmentMediaSession();
    sessions.set(identity, session);
  }
  return session;
}

/** Revokes one identity's object URLs, e.g. when a sign-out or account swap lands. */
export function clearAttachmentMediaSession(identity: LocalIdentity): void {
  const session = sessions.get(identity);
  if (!session) return;
  session.clear();
  sessions.delete(identity);
}

/** Revokes every identity's object URLs. */
export function clearAttachmentMediaSessions(): void {
  for (const session of sessions.values()) session.clear();
  sessions.clear();
}
