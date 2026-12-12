import { getCanonicalOrigin } from '@/frontend/shared/constants';

/**
 * The origin a copied short link is written against — the site's configured
 * origin (ADR-0178), never the host the member happens to be reading.
 *
 * `/linksnap` answers on both the apex and `www`, so `window.location.origin`
 * handed a member a link that disagreed with the canonical host the rest of the
 * product publishes. The build-inlined `NEXT_PUBLIC_SITE_URL` is the one value
 * the browser has, and `getCanonicalOrigin` is the module that owns it.
 */
export function getBaseUrl(): string {
  return getCanonicalOrigin();
}

/**
 * The origin a member reads, without its scheme: `royaraqamia.com`.
 *
 * A slug field shows where the short link lives, not how to type a URL, and
 * `https://` is twelve characters of noise in front of the part the member is
 * editing. The full URL stays what copy and share hand to the clipboard.
 */
export function getBaseHost(): string {
  return getBaseUrl().replace(/^https?:\/\//, '');
}
