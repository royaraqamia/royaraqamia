import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AVATAR_CACHE,
  avatarCacheKey,
  readCachedAvatar,
  rememberAvatar,
} from '@/frontend/shared/avatar-cache';

function fakeCaches() {
  const buckets = new Map<string, Map<string, Response>>();
  const open = vi.fn(async (name: string) => {
    let bucket = buckets.get(name);
    if (!bucket) {
      bucket = new Map();
      buckets.set(name, bucket);
    }
    const entries = bucket;
    return {
      match: async (key: string | Request) => entries.get(typeof key === 'string' ? key : key.url),
      put: async (key: string | Request, response: Response) => {
        entries.set(typeof key === 'string' ? key : key.url, response);
      },
      delete: async (key: string | Request) =>
        entries.delete(typeof key === 'string' ? key : key.url),
      keys: async () => [...entries.keys()] as unknown as Request[],
    };
  });
  return { buckets, open };
}

describe('avatar cache', () => {
  let store: ReturnType<typeof fakeCaches>;

  beforeEach(() => {
    store = fakeCaches();
    vi.stubGlobal('caches', store);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps an avatar under its source URL, independent of the optimizer width', async () => {
    const src = 'https://abc.supabase.co/storage/v1/object/public/avatars/u/face.webp';
    const fetchMock = vi.fn(
      async () =>
        new Response('abc', {
          status: 200,
          headers: { 'content-type': 'image/webp' },
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    await rememberAvatar(src, `/api/media/optimize?url=${encodeURIComponent(src)}&w=96&q=75`);

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/media/optimize?url=${encodeURIComponent(src)}&w=96&q=75`,
      { credentials: 'omit' }
    );
    expect([...(store.buckets.get(AVATAR_CACHE)?.keys() ?? [])]).toEqual([avatarCacheKey(src)]);
    const blob = await readCachedAvatar(src);
    expect(blob?.size).toBe(3);
    expect(blob?.type).toBe('image/webp');
  });

  it('ignores a non-image answer and a repeated source', async () => {
    const src = 'https://abc.supabase.co/storage/v1/object/public/avatars/u/face.webp';
    const fetchMock = vi.fn(
      async () =>
        new Response('not an image', { status: 200, headers: { 'content-type': 'text/html' } })
    );
    vi.stubGlobal('fetch', fetchMock);

    await rememberAvatar(src, '/api/media/optimize?url=face');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await readCachedAvatar(src)).toBeNull();
  });

  it('bounds the bucket by evicting the oldest entries', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(new Uint8Array([1]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    for (let index = 0; index < 121; index += 1) {
      await rememberAvatar(`https://example.test/avatar-${index}.png`, '/optimized');
    }

    const keys = [...(store.buckets.get(AVATAR_CACHE)?.keys() ?? [])];
    expect(keys).toHaveLength(120);
    expect(keys).not.toContain(avatarCacheKey('https://example.test/avatar-0.png'));
    expect(keys).toContain(avatarCacheKey('https://example.test/avatar-120.png'));
  });

  it('resolves null on a device with no Cache Storage', async () => {
    vi.stubGlobal('caches', undefined);

    await expect(
      rememberAvatar('https://example.test/a.png', '/optimized')
    ).resolves.toBeUndefined();
    await expect(readCachedAvatar('https://example.test/a.png')).resolves.toBeNull();
  });

  it('uses the cache name the worker is told to keep', () => {
    const worker = readFileSync(resolve(process.cwd(), 'public', 'sw.js'), 'utf8');

    expect(worker).toContain(`const AVATAR_CACHE = '${AVATAR_CACHE}'`);
    expect(worker).toMatch(/key !== AVATAR_CACHE/);
  });
});
