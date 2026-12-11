import { createHash } from 'node:crypto';

import sharp from 'sharp';

import {
  IMAGE_ENCODE_QUALITY,
  IMAGE_MAX_EDGE_PX,
  IMAGE_MAX_PIXELS,
  IMAGE_SOURCE_MAX_BYTES,
} from '@/shared/contracts/images';
import { withImageDecodeSlot } from '@/backend/services/images/decode-slot';
import {
  imageVariantCacheKey,
  readImageVariant,
  writeImageVariant,
} from '@/backend/services/images/image-variant-cache';

/**
 * The decode path for the images the site stores (covers and avatars).
 *
 * `next/image` normally sends these to Next's built-in optimizer, which has no
 * hook for a process-wide slot. The community cards instead use a loader that
 * points here: the source is downloaded from Storage, checked against the same
 * pixel ceiling the uploads enforce, and decoded one at a time. Images from
 * any other host keep the built-in optimizer, which is bounded separately by
 * `experimental.imgOptMaxInputPixels` in `next.config.js`.
 */

export type OptimizedImage =
  | { ok: true; bytes: Uint8Array; contentType: string; etag: string }
  | { ok: false; status: 400 | 502 };

export interface OptimizeRequest {
  src: string;
  width: number;
  quality: number;
  accept: string;
}

/** A width the browser asked for, clamped to the max edge we ever encode. */
function boundedWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return IMAGE_MAX_EDGE_PX;
  return Math.min(Math.floor(width), IMAGE_MAX_EDGE_PX);
}

function boundedQuality(quality: number): number {
  if (!Number.isFinite(quality) || quality <= 0) return IMAGE_ENCODE_QUALITY;
  return Math.min(Math.max(Math.floor(quality), 1), 100);
}

/**
 * The one host this optimizer may fetch, and the object path on it.
 *
 * HTTPS on the configured Supabase host only — not any other tenant on
 * supabase.co — and the request URL is rebuilt from that configured host and
 * the object path, so no part of the host can be supplied by the caller.
 */
function storageSource(src: string): { host: string; path: string } | null {
  const configured = process.env.NEXT_PUBLIC_SUPABASE_URL;
  let allowedHost = '';
  try {
    if (configured) allowedHost = new URL(configured).hostname;
  } catch {
    // An unparseable configuration must not open the allowlist.
  }
  try {
    const parsed = new URL(src);
    if (
      !allowedHost ||
      parsed.protocol !== 'https:' ||
      parsed.hostname !== allowedHost ||
      !parsed.hostname.endsWith('.supabase.co')
    ) {
      return null;
    }
    return { host: allowedHost, path: `${parsed.pathname}${parsed.search}` };
  } catch {
    return null;
  }
}

type VariantFormat = 'avif' | 'webp' | 'jpeg';

function variantFormat(accept: string): VariantFormat {
  if (accept.includes('image/avif')) return 'avif';
  if (accept.includes('image/webp')) return 'webp';
  return 'jpeg';
}

/**
 * The cache key the route can compute before any work (#2259): the source
 * object's path plus the three inputs that change the encoded bytes. Returns
 * null for a source this optimizer may not fetch, so the route answers it with
 * no lookup at all.
 */
export function imageVariantKey({ src, width, quality, accept }: OptimizeRequest): string | null {
  const source = storageSource(src);
  if (!source) return null;
  return imageVariantCacheKey(
    source.path,
    boundedWidth(width),
    boundedQuality(quality),
    variantFormat(accept)
  );
}

export async function optimizeImage({
  src,
  width,
  quality,
  accept,
}: OptimizeRequest): Promise<OptimizedImage> {
  const source = storageSource(src);
  if (!source) return { ok: false, status: 400 };
  const { host: allowedHost, path } = source;

  const target = boundedWidth(width);
  const q = boundedQuality(quality);
  const format = variantFormat(accept);

  // A repeat of this variant is answered from memory: no Storage fetch, no
  // decode. The route makes the same lookup to answer If-None-Match before it
  // calls this at all (#2259).
  const cacheKey = imageVariantCacheKey(path, target, q, format);
  const cached = readImageVariant(cacheKey);
  if (cached) return { ok: true, ...cached };

  const requestUrl = `https://${allowedHost}${path}`;
  let response: Response;
  try {
    response = await fetch(requestUrl, {
      headers: { Accept: 'image/avif,image/webp,image/*' },
      signal: AbortSignal.timeout(7_000),
    });
  } catch {
    return { ok: false, status: 502 };
  }

  if (!response.ok) return { ok: false, status: 502 };

  const declared = response.headers.get('content-length');
  if (declared && Number(declared) > IMAGE_SOURCE_MAX_BYTES) return { ok: false, status: 502 };

  const bytes = new Uint8Array(await response.arrayBuffer());
  const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
  if (bytes.byteLength > IMAGE_SOURCE_MAX_BYTES || !contentType.startsWith('image/')) {
    return { ok: false, status: 502 };
  }

  let pixelWidth: number | undefined;
  let pixelHeight: number | undefined;
  try {
    ({ width: pixelWidth, height: pixelHeight } = await sharp(bytes, {
      limitInputPixels: false,
    }).metadata());
  } catch {
    return { ok: false, status: 502 };
  }

  if (!pixelWidth || !pixelHeight) return { ok: false, status: 502 };

  // An over-cap source is refused, never re-served (#2357): handing the
  // original to the browser moves the decode this ceiling exists to prevent
  // into every viewer's device, and the public bucket URL would serve it
  // anyway. The storage write boundary now refuses these objects; the
  // recompress job is what retires the ones stored before it.
  if (pixelWidth * pixelHeight > IMAGE_MAX_PIXELS) {
    return { ok: false, status: 502 };
  }

  const pipeline = sharp(bytes, { limitInputPixels: IMAGE_MAX_PIXELS, sequentialRead: true })
    .rotate()
    .resize({ width: target, height: target, fit: 'inside', withoutEnlargement: true });

  let output;
  let outputType: string;
  if (format === 'avif') {
    output = pipeline.avif({ quality: Math.max(Math.round(q * (50 / 80)), 1), effort: 3 });
    outputType = 'image/avif';
  } else if (format === 'webp') {
    output = pipeline.webp({ quality: q });
    outputType = 'image/webp';
  } else {
    output = pipeline.jpeg({ quality: q, mozjpeg: true });
    outputType = 'image/jpeg';
  }

  try {
    const encoded = await withImageDecodeSlot(() => output.toBuffer());
    const variant = {
      bytes: encoded,
      contentType: outputType,
      etag: etagOf(encoded),
    };
    writeImageVariant(cacheKey, variant);
    return { ok: true, ...variant };
  } catch {
    return { ok: false, status: 502 };
  }
}

function etagOf(bytes: Uint8Array): string {
  return `W/"${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}"`;
}
