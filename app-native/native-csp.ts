import { createRequire } from 'node:module';

/**
 * The bundled documents' own Content-Security-Policy (#2508).
 *
 * The site's policy ships as a response header from `next.config.js`; a
 * bundled document is a static file served by Capacitor from
 * `https://localhost`, with no server to add a header. Its policy therefore
 * rides a `<meta http-equiv="Content-Security-Policy">` tag injected into every
 * entry at build time, and it is derived from the same `buildCsp` export the
 * site header uses, with the two origins named (ADR-0281): the bundle's own
 * origin and the live site's.
 *
 * A copied template would have let `connect-src` name `'self'` and silently
 * refuse every read the bundle makes to the site; deriving it keeps that
 * boundary one decision.
 */

interface CspModule {
  BUNDLED_ORIGIN: string;
  buildCsp(options?: { development?: boolean; origin?: string; siteOrigin?: string }): string;
}

const require = createRequire(import.meta.url);
const csp = require('../shared/contracts/csp.cjs') as CspModule;

/** The meta policy for a bundled document whose live origin is `siteOrigin`. */
export function nativeCsp(siteOrigin = 'https://royaraqamia.com'): string {
  return csp.buildCsp({ origin: csp.BUNDLED_ORIGIN, siteOrigin });
}

/**
 * The URL base of a document's assets, absolute so the document still finds
 * them when its address is the clean route (`/news`, `/quran/2`) after
 * `adoptRoute` or a reload/Back (#2508).
 */
export function nativeDocumentBase(routePath: string): string {
  const trimmed = routePath.replace(/^\/+|\/+$/g, '');
  return trimmed.length === 0 ? '/' : `/${trimmed}/`;
}

const CSP_META = /<meta\s+http-equiv="Content-Security-Policy"\s+content="[^"]*"\s*\/?>/i;

/** Adds the policy to an entry's `<head>`, replacing one an earlier build left. */
export function injectNativeCsp(html: string, policy: string = nativeCsp()): string {
  const value = policy.replace(/"/g, '&quot;');
  const tag = `<meta http-equiv="Content-Security-Policy" content="${value}" />`;
  if (CSP_META.test(html)) return html.replace(CSP_META, tag);
  const head = /<head[^>]*>/i.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    return `${html.slice(0, at)}\n    ${tag}${html.slice(at)}`;
  }
  return `${tag}\n${html}`;
}
