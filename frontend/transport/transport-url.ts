import { isBundledOrigin } from '@/shared/contracts/app-native';
import { getCanonicalOrigin } from '@/frontend/shared/constants';

/**
 * Where a root-relative read is sent from the bundle (#2505).
 *
 * Every request is root-relative because the site is the document's origin.
 * In the app target the document's origin is `https://localhost` — the APK's own
 * files — so a relative `/api/...` would address the bundle and 404. The live
 * origin is prefixed for exactly that document; on the site, on a dev server and
 * in a test, the URL is left alone, so this seam cannot rewrite a same-origin
 * read it was not asked to move (ADR-0281).
 *
 * Kept in its own module so the shell's update manifest read can use it without
 * importing `http.ts`, which already imports the shell update channel.
 */
export function transportUrl(url: string): string {
  if (!url.startsWith('/') || url.startsWith('//')) return url;
  if (typeof location === 'undefined' || !isBundledOrigin(location.origin)) return url;
  return `${getCanonicalOrigin()}${url}`;
}
