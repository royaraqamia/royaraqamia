'use strict';

/**
 * The Content-Security-Policy, generated from one list of sources (#2391).
 *
 * `connect-src` used to carry bare `wss:` and `ws:`, and `img-src` a bare
 * `https:`. A bare scheme in a network directive is an allowlist that names
 * every host on that scheme: a script injected into a document could open a
 * socket to any server on the internet and walk a member's record out through
 * it. That is the exfiltration boundary `script-src` cannot hold while it still
 * carries `'unsafe-inline'` (#1667), so the policy is built here, once, from
 * the origins the app actually reaches.
 *
 * `scripts/__tests__/security-config.test.ts` refuses a source that is neither
 * a keyword (`'self'`, `data:`, `blob:`) nor a full origin (`scheme://host`).
 * A host joining the policy is a decision; it is written down in this file and
 * the test reads the same export, so the shipped header cannot drift from the
 * assertion by hand-editing a template string.
 *
 * CommonJS on purpose: `next.config.js` is loaded by Node with no build step
 * and `require`s this file, while the test `require`s the same export. The app
 * target's Vite config reads the same export for the bundled documents' meta
 * CSP (#2508); both origins come from the same parameters rather than a copied
 * template string.
 */

/** The canonical public origin — the host every page and every absolute URL runs on. */
const SITE_ORIGIN = 'https://royaraqamia.com';

/** Where the APK serves its bundled documents (ADR-0281). */
const BUNDLED_ORIGIN = 'https://localhost';

/**
 * The hosts a page may load a picture from.
 *
 * A CSP source and an `images.remotePatterns` entry name the same host for two
 * different readers, so the list lives here and `next.config.js` derives the
 * patterns from it. A host added to one but not the other is how `img-src`
 * ended up as a bare `https:` that named every host on the internet.
 *
 * Mirrors `images.remotePatterns`: a member's avatar (Google), a stored upload
 * and a profile cover (`*.supabase.co`, `*.royaraqamia.com`), a seeded photo
 * (`picsum.photos`) and the site's own documents.
 */
const IMAGE_HOSTS = Object.freeze([
  'royaraqamia.com',
  '*.royaraqamia.com',
  '*.supabase.co',
  'picsum.photos',
  '*.googleusercontent.com',
]);

/**
 * Sources that name no network host: a keyword, or content the page already
 * holds (`blob:`, `data:`) — the reader's staged file and generated export
 * (ADR-0252).
 */
const CONTENT_SOURCES = new Set([
  "'self'",
  "'none'",
  "'unsafe-inline'",
  "'unsafe-eval'",
  "'wasm-unsafe-eval'",
  'data:',
  'blob:',
]);

/** A full source: a scheme, `://`, and at least a host. A bare `https:` is not one. */
const ORIGIN_SOURCE = /^[a-z][a-z0-9+.-]*:\/\/[^\s;]+$/i;

/** `https://` plus a hostname, the spelling every image host takes. */
const asOrigin = (hostname) => `https://${hostname}`;

/** One occurrence of each source, in its first-seen order. */
const unique = (values) => [...new Set(values)];

/**
 * The policy for a document served from `origin`.
 *
 * The site is served from `siteOrigin` and its own reads are same-origin, so
 * `'self'` already names it (the canonical origin is still written out because
 * previews and the production build share this list). The bundle is served
 * from `https://localhost`, a different origin from the live site (ADR-0281),
 * so its policy names both `siteOrigin` and the bundle origin in every
 * directive that leaves the document; deriving it here is what keeps the two
 * from drifting (#2508).
 *
 * `development` adds only what `next dev` needs — the compiler's `'unsafe-eval'`
 * and its Hot Module Replacement socket on the loopback host. A production
 * build (the image, the APK's WebView, a preview) never carries either.
 */
function buildCsp({ development = false, origin = SITE_ORIGIN, siteOrigin = SITE_ORIGIN } = {}) {
  const bundled = origin === BUNDLED_ORIGIN;
  const networkOrigins = bundled ? [siteOrigin, origin] : [origin];
  const connect = [
    'connect-src',
    "'self'",
    'blob:',
    'data:',
    ...networkOrigins,
    'https://*.supabase.co',
    // Realtime: `frontend/transport/supabase/client.ts` builds the socket from
    // `NEXT_PUBLIC_SUPABASE_URL` as `wss://<project>.supabase.co/realtime/v1`
    // (ADR-0169). The wildcard is the project host a build does not know, never
    // a scheme source: any other wss origin is refused by the browser.
    'wss://*.supabase.co',
    'https://challenges.cloudflare.com',
    'https://audio.royaraqamia.com',
  ];
  if (development) connect.push('ws://localhost:3000', 'ws://127.0.0.1:3000');

  const extraOrigin = bundled ? [siteOrigin] : [];
  const images = [
    'img-src',
    ...unique(["'self'", 'data:', 'blob:', ...IMAGE_HOSTS.map(asOrigin), ...extraOrigin]),
  ];
  const media = [
    'media-src',
    ...unique([
      "'self'",
      'https://audio.royaraqamia.com',
      'https://*.supabase.co',
      'blob:',
      ...extraOrigin,
    ]),
  ];
  const formAction = [
    'form-action',
    ...unique([
      "'self'",
      'https://forms.gle',
      'http://127.0.0.1:*',
      'http://localhost:*',
      ...extraOrigin,
    ]),
  ];

  return (
    [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://challenges.cloudflare.com${
        development ? " 'unsafe-eval'" : ''
      }`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      images.join(' '),
      media.join(' '),
      "worker-src 'self' blob:",
      connect.join(' '),
      'frame-src https://challenges.cloudflare.com',
      "base-uri 'self'",
      formAction.join(' '),
      "frame-ancestors 'self'",
      'upgrade-insecure-requests',
    ].join('; ') + ';'
  );
}

/** The sources of one directive in `policy`, or `[]` when it is absent. */
function directiveSources(policy, name) {
  const directive = policy
    .split(';')
    .map((part) => part.trim().split(/\s+/).filter(Boolean))
    .find(([directiveName]) => directiveName === name);
  return directive ? directive.slice(1) : [];
}

/**
 * Every source in `policy` that is not a keyword or a full origin, as
 * `"<directive> <source>"` for a readable failure.
 *
 * The list is empty for a policy that names hosts. It is what catches the
 * regression this module exists for: `connect-src … wss: ws:` is two entries,
 * and a browser would have let either one reach any host on its scheme.
 */
function disallowedSources(policy) {
  const refused = [];
  for (const part of policy.split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/).filter(Boolean);
    if (!name) continue;
    for (const source of sources) {
      if (CONTENT_SOURCES.has(source) || ORIGIN_SOURCE.test(source)) continue;
      refused.push(`${name} ${source}`);
    }
  }
  return refused;
}

module.exports = {
  SITE_ORIGIN,
  BUNDLED_ORIGIN,
  IMAGE_HOSTS,
  CONTENT_SOURCES,
  buildCsp,
  directiveSources,
  disallowedSources,
};
