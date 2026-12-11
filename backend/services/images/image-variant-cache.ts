/**
 * A bounded, process-wide cache of encoded image variants (#2259).
 *
 * Every optimizer request used to download the source object — 0.8 MB for a
 * 0.7 KB avatar — and re-encode it before comparing `If-None-Match`, so a
 * repeat view paid the fetch and the one decode slot for bytes it already had.
 * The key is the source object's path plus the three inputs that change the
 * output: width, quality and the format the browser accepts. A repeat of the
 * same variant is answered from this map, so the decode slot only serves
 * genuinely new variants.
 *
 * The map is keyed by the source URL rather than its etag because the etag is
 * only knowable after the source is fetched — the cost this cache exists to
 * avoid. Replacing an object at the same path therefore serves the old variant
 * until the entry is evicted or the CDN's `s-maxage` expires; the bound below
 * makes that window finite, and a content-addressed URL is what would remove it
 * entirely.
 */
export interface ImageVariant {
  bytes: Uint8Array;
  contentType: string;
  etag: string;
}

/**
 * Bytes of encoded variants kept in memory. Variants are kilobytes (0.7 KB at
 * w=64, ~1.6 KB at w=256, tens of KB for a full-width cover), so this holds
 * thousands while staying inside the origin's 512 MiB budget.
 */
export const IMAGE_VARIANT_CACHE_MAX_BYTES = 32 * 1024 * 1024;

const variants = new Map<string, ImageVariant>();
let storedBytes = 0;

export function imageVariantCacheKey(
  sourcePath: string,
  width: number,
  quality: number,
  format: string
): string {
  return `${sourcePath}|w${width}|q${quality}|${format}`;
}

/** A cache hit, moved to the most-recent end of the eviction order. */
export function readImageVariant(key: string): ImageVariant | null {
  const hit = variants.get(key);
  if (!hit) return null;
  variants.delete(key);
  variants.set(key, hit);
  return hit;
}

/** Store a variant, evicting the least recently used entries past the bound. */
export function writeImageVariant(key: string, variant: ImageVariant): void {
  const size = variant.bytes.byteLength;
  if (size > IMAGE_VARIANT_CACHE_MAX_BYTES) return;

  const existing = variants.get(key);
  if (existing) {
    variants.delete(key);
    storedBytes -= existing.bytes.byteLength;
  }
  variants.set(key, variant);
  storedBytes += size;

  for (const [oldKey, old] of variants) {
    if (storedBytes <= IMAGE_VARIANT_CACHE_MAX_BYTES) break;
    variants.delete(oldKey);
    storedBytes -= old.bytes.byteLength;
  }
}

export function imageVariantCacheStats(): { entries: number; bytes: number; maxBytes: number } {
  return { entries: variants.size, bytes: storedBytes, maxBytes: IMAGE_VARIANT_CACHE_MAX_BYTES };
}

/** Tests own the process's cache: each case starts from an empty map. */
export function clearImageVariantCache(): void {
  variants.clear();
  storedBytes = 0;
}
