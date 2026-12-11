import { beforeEach, describe, expect, it } from 'vitest';

import {
  IMAGE_VARIANT_CACHE_MAX_BYTES,
  clearImageVariantCache,
  imageVariantCacheKey,
  imageVariantCacheStats,
  readImageVariant,
  writeImageVariant,
} from '@/backend/services/images/image-variant-cache';

const variant = (size: number, etag = 'W/"a"') => ({
  bytes: new Uint8Array(size),
  contentType: 'image/webp',
  etag,
});

describe('image variant cache (#2259)', () => {
  beforeEach(() => clearImageVariantCache());

  it('keys a variant by the source path and the three inputs that change it', () => {
    expect(imageVariantCacheKey('/cover.png', 576, 75, 'webp')).toBe('/cover.png|w576|q75|webp');
  });

  it('evicts the least recently used entry past the byte bound', () => {
    const half = Math.floor(IMAGE_VARIANT_CACHE_MAX_BYTES / 2) + 1;
    writeImageVariant('a', variant(half, 'W/"a"'));
    writeImageVariant('b', variant(half, 'W/"b"'));

    expect(imageVariantCacheStats().bytes).toBeLessThanOrEqual(IMAGE_VARIANT_CACHE_MAX_BYTES);
    expect(readImageVariant('a')).toBeNull();
    expect(readImageVariant('b')?.etag).toBe('W/"b"');
  });

  it('evicts by use, not insertion: a variant just read survives the next write', () => {
    const third = Math.floor(IMAGE_VARIANT_CACHE_MAX_BYTES / 3) + 1;
    writeImageVariant('a', variant(third, 'W/"a"'));
    writeImageVariant('b', variant(third, 'W/"b"'));
    readImageVariant('a');

    // A third entry pushes the total past the bound; the unused `b` goes.
    writeImageVariant('c', variant(third, 'W/"c"'));

    expect(readImageVariant('a')?.etag).toBe('W/"a"');
    expect(readImageVariant('b')).toBeNull();
    expect(readImageVariant('c')?.etag).toBe('W/"c"');
  });

  it('refuses a single variant larger than the whole cache', () => {
    writeImageVariant('huge', variant(IMAGE_VARIANT_CACHE_MAX_BYTES + 1));
    expect(imageVariantCacheStats().entries).toBe(0);
  });
});
