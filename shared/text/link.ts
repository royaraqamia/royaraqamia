/**
 * Where an address goes, before anything tries to open it (issue #2230).
 *
 * The app is a remote document in an Android WebView that holds our Supabase
 * cookies and the native bridge. A third-party page must never take that place,
 * so the answer to "is this ours?" is made here, once, from the address itself —
 * not from the component that happens to render it. The same question decides
 * whether a link stays in this tab, goes to the platform's in-app browser, or is
 * handed to another app as a deep link.
 *
 * Pure on purpose: it takes the document's origin as an argument so a test can
 * answer for any origin without a browser, and so a server render never guesses
 * one from a request (ADR-0178).
 */

export type LinkKind = 'internal' | 'external' | 'deep';

/** Schemes that may leave the document through another app. */
const DEEP_SCHEMES = new Set(['mailto:', 'tel:', 'royar:', 'whatsapp:']);

/** `scheme:` at the start of an address, without resolving it first. */
function schemeOf(value: string): string | null {
  const match = /^([a-z][a-z\d+.-]*):/i.exec(value);
  return match ? match[1]!.toLowerCase() : null;
}

/**
 * Classify an address against the origin the document is served from.
 *
 * Relative paths, absolute paths and same-origin URLs are `internal`. Other
 * `http(s)` URLs — including protocol-relative ones — are `external`. Anything
 * with another scheme is a `deep` link; `javascript:` and `data:` are deep too
 * so a caller can refuse them with the same rule it uses for every other scheme
 * (see `isSupportedDeepLink`).
 */
export function classifyLink(href: string, origin: string): LinkKind {
  const value = href.trim();
  if (!value) return 'internal';

  const scheme = schemeOf(value);
  if (scheme === 'http' || scheme === 'https') {
    try {
      return new URL(value).origin === new URL(origin).origin ? 'internal' : 'external';
    } catch {
      // A malformed absolute address is not one we can keep in this document.
      return 'external';
    }
  }
  if (scheme) return 'deep';

  // No scheme: a path, a hash or `//host` resolved against our own origin.
  try {
    const url = new URL(value, origin);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return url.origin === new URL(origin).origin ? 'internal' : 'external';
    }
    return 'deep';
  } catch {
    return 'internal';
  }
}

/**
 * A deep link we may hand off. `javascript:` and `data:` are not addresses
 * another app can answer, and a shell must not run them in its own document.
 */
export function isSupportedDeepLink(href: string): boolean {
  const scheme = schemeOf(href.trim());
  return scheme !== null && DEEP_SCHEMES.has(`${scheme}:`);
}
