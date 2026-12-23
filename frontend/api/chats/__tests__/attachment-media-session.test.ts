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

import { attachmentMediaSession } from '@/frontend/api/chats/attachment-media-session';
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
  attachmentMediaSession('user:test').clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AttachmentMediaSession', () => {
  it('draws cached bytes from a blob URL without asking the server', async () => {
    const store = await openStore();
    await saveBytes(store, 'a-1');
    const session = attachmentMediaSession('user:test');

    const url = await session.resolve(store, 'c-1', attachment('a-1'));

    expect(url).toBe('blob:session-1');
    expect(api.getChatAttachmentUrl).not.toHaveBeenCalled();
    expect(api.getChatAttachmentUrls).not.toHaveBeenCalled();
    expect(session.peekCached('a-1')).toBe('blob:session-1');

    // A remount reuses the same blob URL instead of creating another one.
    expect(await session.resolve(store, 'c-1', attachment('a-1'))).toBe('blob:session-1');
    expect(created).toHaveLength(1);
  });

  it('prefers cached bytes even when a batch already signed the picture', async () => {
    const store = await openStore();
    await saveBytes(store, 'a-1');
    const session = attachmentMediaSession('user:test');
    api.getChatAttachmentUrls.mockResolvedValue([
      {
        id: 'a-1',
        url: 'https://signed/one',
        fileName: 'a-1.png',
        mimeType: 'image/png',
        inline: true,
      },
    ]);
    await session.warm('c-1', [attachment('a-1')]);

    await expect(session.resolve(store, 'c-1', attachment('a-1'))).resolves.toBe('blob:session-1');
  });

  it('reuses one signed URL when the row mounts again', async () => {
    const store = await openStore();
    api.getChatAttachmentUrl.mockResolvedValue({
      url: 'https://signed/one',
      fileName: 'a-1.png',
      inline: true,
    });
    const session = attachmentMediaSession('user:test');

    await expect(session.resolve(store, 'c-1', attachment('a-1'))).resolves.toBe(
      'https://signed/one'
    );
    await expect(session.resolve(null, 'c-1', attachment('a-1'))).resolves.toBe(
      'https://signed/one'
    );
    expect(api.getChatAttachmentUrl).toHaveBeenCalledTimes(1);
  });

  it('signs a page once and rows draw from that answer', async () => {
    const store = await openStore();
    api.getChatAttachmentUrls.mockResolvedValue([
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
    const session = attachmentMediaSession('user:test');

    await session.warm('c-1', [attachment('a-1'), attachment('a-2')]);

    await expect(session.resolve(store, 'c-1', attachment('a-1'))).resolves.toBe(
      'https://signed/one'
    );
    expect(api.getChatAttachmentUrls).toHaveBeenCalledTimes(1);
    expect(api.getChatAttachmentUrls).toHaveBeenCalledWith('c-1', ['a-1', 'a-2']);
    expect(api.getChatAttachmentUrl).not.toHaveBeenCalled();
  });

  it('trusts a page-signed URL for less than the server minute', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    api.getChatAttachmentUrls.mockResolvedValue([
      {
        id: 'a-1',
        url: 'https://signed/one',
        fileName: 'a-1.png',
        mimeType: 'image/png',
        inline: true,
      },
    ]);
    const session = attachmentMediaSession('user:test');
    await session.warm('c-1', [attachment('a-1')]);

    await expect(session.resolve(null, 'c-1', attachment('a-1'))).resolves.toBe(
      'https://signed/one'
    );
    now.mockReturnValue(1_000 + 40_000);
    expect(await session.resolve(null, 'c-1', attachment('a-1'))).toBeNull();
  });

  it('shares one signed request between concurrent calls', async () => {
    const store = await openStore();
    api.getChatAttachmentUrl.mockResolvedValue({
      url: 'https://signed/one',
      fileName: 'a-1.png',
      inline: true,
    });
    const session = attachmentMediaSession('user:test');

    const [first, second] = await Promise.all([
      session.resolve(store, 'c-1', attachment('a-1')),
      session.resolve(store, 'c-1', attachment('a-1')),
    ]);

    expect(first).toBe('https://signed/one');
    expect(second).toBe('https://signed/one');
    expect(api.getChatAttachmentUrl).toHaveBeenCalledTimes(1);
  });

  it('owns generated media blob URLs and revokes them on clear', () => {
    const session = attachmentMediaSession('user:test');
    const url = session.rememberBlob('media:/api/chats/media?path=x.png', new Blob(['x']));

    expect(url).toBe('blob:session-1');
    expect(session.peekCached('media:/api/chats/media?path=x.png')).toBe(url);

    session.clear();
    expect(revoked).toEqual([url]);
  });

  it('revokes the previous identity URLs when another identity takes over', async () => {
    const store = await openStore();
    await saveBytes(store, 'a-1');
    const guest = attachmentMediaSession('guest');
    const url = await guest.resolve(store, 'c-1', attachment('a-1'));

    const member = attachmentMediaSession('user:u-1');
    expect(member).not.toBe(guest);
    expect(guest.peekCached('a-1')).toBeNull();
    expect(revoked).toEqual([url]);
  });
});
