/**
 * The bounded device cache for member avatars.
 *
 * Avatars are public, immutable uploads (`/avatars/<user>/<uuid>.<ext>`), so a
 * copy is safe to keep on the device for offline community and profile screens.
 * The row snapshots and device tier store text only, which left every avatar
 * as an empty image once the network dropped — the app's read tier and the
 * service worker never held the bytes.
 *
 * The cache lives in its own Cache Storage bucket, keyed by the avatar's
 * source URL rather than one optimizer width, so an offline fallback survives a
 * different responsive width. It is bounded by entry count and bytes and prunes
 * oldest first; `public/sw.js` keeps the bucket through activation like the
 * Quran's bytes caches. Every failure is best-effort: a cache that refuses or
 * is absent leaves the component to draw its initial fallback.
 */

/** The Cache Storage bucket the page owns. `public/sw.js` keeps this name too. */
export const AVATAR_CACHE = 'royaraqamia-avatars-v1';

const KEY_PREFIX = '/__roy-avatar-cache';
const MAX_ENTRIES = 120;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
const MAX_ENTRY_BYTES = 512 * 1024;

/** One stable cache key for an avatar source, independent of its optimizer width. */
export function avatarCacheKey(src: string): string {
  return `${KEY_PREFIX}?src=${encodeURIComponent(src)}`;
}

function cacheAvailable(): boolean {
  return typeof caches !== 'undefined' && typeof fetch === 'function';
}

/** The cached bytes for an avatar source, or null on a miss or disabled cache. */
export async function readCachedAvatar(src: string): Promise<Blob | null> {
  if (!src || !cacheAvailable()) return null;
  try {
    const cache = await caches.open(AVATAR_CACHE);
    const response = await cache.match(avatarCacheKey(src));
    if (!response) return null;
    const blob = await response.blob();
    return blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
}

/**
 * Keep one avatar's bytes under its source URL.
 *
 * Called when an `<img>` has loaded (or when the device's own copy is already
 * present). The fetch is deliberately best-effort and skips non-image answers,
 * oversized files and an already-cached source; avatars are immutable, so the
 * first copy is the copy.
 */
export async function rememberAvatar(src: string, resolvedUrl: string): Promise<void> {
  if (!src || !resolvedUrl || !cacheAvailable()) return;
  if (resolvedUrl.startsWith('data:') || resolvedUrl.startsWith('blob:')) return;
  try {
    const cache = await caches.open(AVATAR_CACHE);
    const key = avatarCacheKey(src);
    if (await cache.match(key)) return;

    const response = await fetch(resolvedUrl, { credentials: 'omit' });
    if (!response.ok) return;
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType && !contentType.toLowerCase().startsWith('image/')) return;
    // Read the bytes rather than passing a Blob into Response: the latter is
    // realm-sensitive in embedded WebViews and tests, while an ArrayBuffer is
    // the same bytes everywhere.
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_ENTRY_BYTES) return;

    await cache.put(
      key,
      new Response(bytes, {
        headers: {
          'Content-Type': contentType || 'application/octet-stream',
          'X-Roy-Avatar-Bytes': String(bytes.byteLength),
        },
      })
    );
    await pruneAvatars(cache);
  } catch {
    // A cache that refuses or a network that never answered is not an error:
    // the image on screen has already loaded, and the next one will try again.
  }
}

async function pruneAvatars(cache: Cache): Promise<void> {
  const requests = await cache.keys();
  if (requests.length === 0) return;

  const entries: Array<{ request: Request; bytes: number }> = [];
  let total = 0;
  for (const request of requests) {
    const response = await cache.match(request);
    const declared = Number(response?.headers.get('x-roy-avatar-bytes') ?? 0);
    const bytes = Number.isFinite(declared) && declared > 0 ? declared : 0;
    entries.push({ request, bytes });
    total += bytes;
  }

  let count = entries.length;
  for (const entry of entries) {
    if (count <= MAX_ENTRIES && total <= MAX_TOTAL_BYTES) break;
    await cache.delete(entry.request).catch(() => false);
    count -= 1;
    total -= entry.bytes;
  }
}
