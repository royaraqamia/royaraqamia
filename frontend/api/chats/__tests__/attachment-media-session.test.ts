import 'fake-indexeddb/auto';
import { Blob as NodeBlob } from 'node:buffer';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  getChatAttachmentUrl: vi.fn(),
  getChatAttachmentUrls: vi.fn(),
}));

vi.mock('@/frontend/api/chats', () => ({
  getChatAttachmentUrl: api.getChatAttachmentUrl,
  getChatAttachmentUrls: api.getChatAttachmentUrls,
}));

import {
  CHAT_ATTACHMENT_URL_FRESH_MS,
  AttachmentMediaSession,
  attachmentMediaSession,
  clearAttachmentMediaSession,
  clearAttachmentMediaSessions,
  isSessionOwnedMediaUrl,
} from '@/frontend/api/chats/attachment-media-session';
import { ChatsLocalStore } from '@/frontend/api/chats/local-store';
import { attachmentMediaKey } from '@/frontend/api/chats/media-cache';
import type { ChatAttachment } from '@/shared/contracts/chat';

function attachment(id: string): ChatAttachment {
  return { id, fileName: `${id}.png`, mimeType: 'image/png', byteSize: 3 };
}

async function openStore() {
  return ChatsLocalStore.open('user:u-1', new IDBFactory());
}

async function saveBytes(store: ChatsLocalStore, id: string, contents = 'abc') {
  const blob = new NodeBlob([contents]) as unknown as Blob;
  await store.saveMedia({
    key: attachmentMediaKey(id),
    clientId: null,
    conversationId: 'c-1',
    fileName: `${id}.png`,
    mimeType: 'image/png',
    bytes: blob.size,
    blob,
    kind: 'attachment',
    storedAt: 1,
    lastUsedAt: 1,
  });
}

let created: string[] = [];
let revoked: string[] = [];

beforeEach(() => {
  created = [];
  revoked = [];
  let next = 0;
  const create = vi.fn((_blob: Blob) => {
    next += 1;
    const url = `blob:session-${next}`;
    created.push(url);
    return url;
  });
  const revoke = vi.fn((url: string) => {
    revoked.push(url);
  });
  Object.defineProperty(URL, 'createObjectURL', {
    value: create,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    value: revoke,
    configurable: true,
    writable: true,
  });
  api.getChatAttachmentUrl.mockReset();
  api.getChatAttachmentUrls.mockReset();
  // A cache write after a signed URL is only an optimisation here; the test
  // answers as a failed fetch unless it is testing the cached path.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: false, blob: async () => new NodeBlob([]) }))
  );
});

afterEach(() => {
  clearAttachmentMediaSessions();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AttachmentMediaSession', () => {
  it('draws cached bytes from a blob URL without asking the server', async () => {
    const store = await openStore();
    await saveBytes(store, 'a-1');
    const session = new AttachmentMediaSession();

    const url = await session.resolve(store, 'c-1', attachment('a-1'));

    expect(url).toBe('blob:session-1');
    expect(api.getChatAttachmentUrl).not.toHaveBeenCalled();
    expect(api.getChatAttachmentUrls).not.toHaveBeenCalled();
    expect(session.peekCached('a-1')).toBe('blob:session-1');
    expect(isSessionOwnedMediaUrl(url)).toBe(true);

    // A remount reuses the same blob URL instead of creating another one.
    expect(await session.resolve(store, 'c-1', attachment('a-1'))).toBe('blob:session-1');
    expect(created).toHaveLength(1);
  });

  it('prefers cached bytes even when a batch already signed the picture', async () => {
    const store = await openStore();
    await saveBytes(store, 'a-1');
    const session = new AttachmentMediaSession();
    session.noteSignedUrls([
      {
        id: 'a-1',
        url: 'https://signed/one',
        fileName: 'a-1.png',
        mimeType: 'image/png',
        inline: true,
      },
    ]);

    await expect(session.resolve(store, 'c-1', attachment('a-1'))).resolves.toBe('blob:session-1');
    expect(isSessionOwnedMediaUrl('blob:session-1')).toBe(true);
  });

  it('shares one signed request between concurrent mounts and keeps the answer', async () => {
    const store = await openStore();
    api.getChatAttachmentUrl.mockResolvedValue({
      url: 'https://signed/one',
      fileName: 'a-1.png',
      inline: true,
    });
    const session = new AttachmentMediaSession();

    const [first, second] = await Promise.all([
      session.resolve(store, 'c-1', attachment('a-1')),
      session.resolve(store, 'c-1', attachment('a-1')),
    ]);

    expect(first).toBe('https://signed/one');
    expect(second).toBe('https://signed/one');
    expect(api.getChatAttachmentUrl).toHaveBeenCalledTimes(1);
    expect(session.peekSigned('a-1')).toBe('https://signed/one');

    expect(await session.resolve(store, 'c-1', attachment('a-1'))).toBe('https://signed/one');
    expect(api.getChatAttachmentUrl).toHaveBeenCalledTimes(1);
  });

  it('signs a page once and makes a row wait for the batch instead of asking alone', async () => {
    const store = await openStore();
    let release!: (files: unknown[]) => void;
    api.getChatAttachmentUrls.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    const session = new AttachmentMediaSession();

    const warming = session.warm('c-1', [attachment('a-1'), attachment('a-2')]);
    const resolving = session.resolve(store, 'c-1', attachment('a-1'));
    await Promise.resolve();
    expect(api.getChatAttachmentUrl).not.toHaveBeenCalled();

    release([
      {
        id: 'a-1',
        url: 'https://signed/one',
        fileName: 'a-1.png',
        mimeType: 'image/png',
        inline: true,
      },
      {
        id: 'a-2',
        url: 'https://signed/two',
        fileName: 'a-2.png',
        mimeType: 'image/png',
        inline: true,
      },
    ]);
    await warming;
    await expect(resolving).resolves.toBe('https://signed/one');
    expect(api.getChatAttachmentUrls).toHaveBeenCalledTimes(1);
    expect(api.getChatAttachmentUrls).toHaveBeenCalledWith('c-1', ['a-1', 'a-2']);
    expect(api.getChatAttachmentUrl).not.toHaveBeenCalled();
  });

  it('trusts a page-signed URL for less than the server minute', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const session = new AttachmentMediaSession();
    session.noteSignedUrls([
      {
        id: 'a-1',
        url: 'https://signed/one',
        fileName: 'a-1.png',
        mimeType: 'image/png',
        inline: true,
      },
    ]);

    expect(session.peekSigned('a-1')).toBe('https://signed/one');
    now.mockReturnValue(1_000 + CHAT_ATTACHMENT_URL_FRESH_MS);
    expect(session.peekSigned('a-1')).toBeNull();
    expect(session.peek('a-1')).toBeNull();
  });

  it('revokes its blob URLs on clear and keeps sessions apart by identity', async () => {
    const store = await openStore();
    await saveBytes(store, 'a-1');
    const guest = attachmentMediaSession('guest');
    const member = attachmentMediaSession('user:u-1');

    const url = await member.resolve(store, 'c-1', attachment('a-1'));
    expect(url).toBe('blob:session-1');
    expect(guest.peekCached('a-1')).toBeNull();

    clearAttachmentMediaSession('user:u-1');
    expect(revoked).toEqual(['blob:session-1']);
    expect(isSessionOwnedMediaUrl(url)).toBe(false);
    expect(member.peekCached('a-1')).toBeNull();
    expect(attachmentMediaSession('user:u-1')).not.toBe(member);
  });

  it('drops an in-flight answer that lands after clear', async () => {
    const store = await openStore();
    let release!: (file: { url: string; fileName: string; inline: boolean } | null) => void;
    api.getChatAttachmentUrl.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    const session = new AttachmentMediaSession();
    const resolving = session.resolve(store, 'c-1', attachment('a-1'));

    session.clear();
    release({ url: 'https://signed/late', fileName: 'a-1.png', inline: true });

    await expect(resolving).resolves.toBeNull();
    expect(session.peek('a-1')).toBeNull();
    expect(session.isCached('a-1')).toBe(false);
  });
});
