import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { clearImageVariantCache } from '@/backend/services/images/image-variant-cache';
import { GET } from '../route';

const SOURCE = 'https://example.supabase.co/storage/v1/object/public/post-images/u/cover.png';
const ORIGIN = 'http://localhost';

function request(width: number, headers: Record<string, string> = {}) {
  const params = new URLSearchParams({ url: SOURCE, w: String(width), q: '75' });
  return new NextRequest(`${ORIGIN}/api/media/optimize?${params.toString()}`, { headers });
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  clearImageVariantCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('GET /api/media/optimize (#2259)', () => {
  it('answers a revalidation of a cached variant with 304 and no fetch', async () => {
    const bytes = await sharp({
      create: { width: 900, height: 600, channels: 3, background: '#0f172a' },
    })
      .png()
      .toBuffer();
    const fetchMock = vi.fn(
      async () => new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/png' } })
    );
    vi.stubGlobal('fetch', fetchMock);

    const first = await GET(request(576, { accept: 'image/webp' }));
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toContain('s-maxage');
    expect(first.headers.get('cdn-cache-control')).toBeTruthy();
    const etag = first.headers.get('etag');
    expect(etag).toBeTruthy();

    const second = await GET(request(576, { accept: 'image/webp', 'if-none-match': etag! }));

    expect(second.status).toBe(304);
    expect(second.headers.get('etag')).toBe(etag);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps JPEG, WebP and AVIF negotiation distinct in the response cache key (#2693)', async () => {
    const bytes = await sharp({
      create: { width: 64, height: 64, channels: 3, background: '#0f172a' },
    })
      .png()
      .toBuffer();
    const fetchMock = vi.fn(
      async () => new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/png' } })
    );
    vi.stubGlobal('fetch', fetchMock);

    const accepts = ['image/jpeg', 'image/webp', 'image/avif'];
    const answers = [];
    for (const accept of accepts) {
      const response = await GET(request(32, { accept }));
      expect(response.status).toBe(200);
      expect(response.headers.get('vary')).toMatch(/accept/i);
      answers.push({
        contentType: response.headers.get('content-type'),
        etag: response.headers.get('etag'),
      });
    }

    expect(answers.map((answer) => answer.contentType)).toEqual([
      'image/jpeg',
      'image/webp',
      'image/avif',
    ]);
    expect(new Set(answers.map((answer) => answer.etag)).size).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const repeat = await GET(request(32, { accept: 'image/webp' }));
    expect(repeat.status).toBe(200);
    expect(repeat.headers.get('content-type')).toBe('image/webp');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('serves a cached variant from memory without a second fetch', async () => {
    const bytes = await sharp({
      create: { width: 900, height: 600, channels: 3, background: '#0f172a' },
    })
      .png()
      .toBuffer();
    const fetchMock = vi.fn(
      async () => new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/png' } })
    );
    vi.stubGlobal('fetch', fetchMock);

    await GET(request(576, { accept: 'image/webp' }));
    const second = await GET(request(576, { accept: 'image/webp' }));

    expect(second.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
