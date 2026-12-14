import { isBundledOrigin } from '@/shared/contracts/app-native';
import { getCanonicalOrigin } from '@/frontend/shared/constants';

/**
 * Where a root-relative read is sent from the bundle (#2505, #2506).
 *
 * Every `request()` is root-relative because the site is the document's origin.
 * In the app target the document's origin is `https://localhost` — the APK's own
 * files — so a relative `/api/...` would address the bundle and 404. The live
 * origin is prefixed for exactly that document; on the site, on a dev server and
 * in a test, the URL is left alone, so this seam cannot rewrite a same-origin
 * read it was not asked to move (ADR-0281).
 *
 * It lives apart from `http.ts` so a surface that reads with a bare `fetch`
 * (the mention lookup, which deliberately avoids the transport's error copy and
 * schema weight) can still cross the bundle's origin without importing the whole
 * module. The transport re-exports it, so existing callers are unchanged.
 */
export function transportUrl(url: string): string {
  if (!url.startsWith('/') || url.startsWith('//')) return url;
  if (typeof location === 'undefined' || !isBundledOrigin(location.origin)) return url;
  return `${getCanonicalOrigin()}${url}`;
}
