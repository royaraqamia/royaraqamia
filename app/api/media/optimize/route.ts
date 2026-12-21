import { NextResponse } from 'next/server';

import { readImageVariant } from '@/backend/services/images/image-variant-cache';
import { imageVariantKey, optimizeImage } from '@/backend/services/images/optimize-image';
import { defineStreamRoute } from '@/backend/transport/route';

/**
 * The decode slot lives around the work this route does, so concurrent first
 * hits for a cover queue instead of each materialising the whole source in
 * the one 512 MiB origin (#1787).
 */
export const runtime = 'nodejs';

/**
 * A variant is a function of the source object and the request's width,
 * quality and accepted format, and the URL carries all three. That makes it
 * cacheable by a shared cache, which is why the response grants `s-maxage`
 * and a CDN directive — Cloudflare only stores a dynamic route when the
 * response says it may (#2259). The `/api/media/optimize` row in
 * `perf/edge-api.json` puts it on the edge rule and keys that rule on the
 * `Vary: Accept` value, so each negotiated format is a separate entry (#2693).
 *
 * The URL is not content-addressed, so the variant is immutable only until the
 * source object is replaced: a week at the edge is the window this accepts,
 * and a content-addressed URL is what would make it immutable for good.
 */
const CACHE_SECONDS = 604_800;

function variantHeaders(contentType: string, etag: string): Record<string, string> {
  return {
    'Content-Type': contentType,
    'Cache-Control': `public, max-age=86400, s-maxage=${CACHE_SECONDS}, stale-while-revalidate=${CACHE_SECONDS}`,
    'CDN-Cache-Control': `public, max-age=${CACHE_SECONDS}, stale-while-revalidate=${CACHE_SECONDS}`,
    ETag: etag,
    Vary: 'Accept',
  };
}

export const GET = defineStreamRoute(
  { who: 'public', limiter: 'none', body: 'none', telemetry: 'none' },
  {
    handler: async ({ request: req }) => {
      const params = req.nextUrl.searchParams;
      const request = {
        src: params.get('url') ?? '',
        width: Number(params.get('w') ?? 0),
        quality: Number(params.get('q') ?? 0),
        accept: req.headers.get('accept') ?? '',
      };

      // Answered before any fetch or decode: a revalidation of a variant this
      // process already encoded is a 304 with no work behind it (#2259).
      const key = imageVariantKey(request);
      const cached = key ? readImageVariant(key) : null;
      if (cached) {
        const headers = variantHeaders(cached.contentType, cached.etag);
        if (req.headers.get('if-none-match') === cached.etag) {
          return new Response(null, { status: 304, headers });
        }
        return new Response(new Uint8Array(cached.bytes), { status: 200, headers });
      }

      const result = await optimizeImage(request);

      if (!result.ok) {
        return NextResponse.json(
          { error: 'الصورة غير متاحة' },
          { status: result.status, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const headers = variantHeaders(result.contentType, result.etag);

      if (req.headers.get('if-none-match') === result.etag) {
        return new Response(null, { status: 304, headers });
      }

      return new Response(new Uint8Array(result.bytes), { status: 200, headers });
    },
  }
);
