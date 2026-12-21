#!/usr/bin/env node
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { edgeApiDiscoveryRows, edgeApiProbePaths, loadEdgeApiManifest } from './edge-api.mjs';

/**
 * What the edge must be doing, measured rather than assumed.
 *
 * The public documents carry `s-maxage` (ADR-0175) but Cloudflare does not cache
 * HTML without a Cache Rule; before this check existed the live site answered
 * `cf-cache-status: DYNAMIC` for `/` and `/community`, so every pageview
 * reached the 0.1-CPU origin. The rules live in the Cloudflare dashboard
 * (`docs/edge-cache.md`); this script is their regression test.
 *
 * Which paths a rule should cover is declared once, in `perf/surfaces.json`
 * (`edge: "public" | "private" | "never"` on each surface row) for documents
 * and `perf/edge-api.json` for the explicit public API reads;
 * `check:surfaces` fails when a public row has no probe below, a probe names a
 * path no row calls public or private, or a concrete public document is missing
 * here. Before that gate the dashboard, the document and this list were three
 * hand-kept copies, and `/chats` was in none of them (#2451); the API list then
 * drifted the same way and `/api/community/[slug]` shipped unprobed (#2570).
 *
 * A row may carry `sampleFrom` instead of a fixed `sample` when the concrete URL
 * is minted by a page: the image optimizer's `?url=…` query is discovered from
 * `/community` and probed as an image, the same way `/_next/image` is (#2693).
 *
 * It asserts two things a rule can get wrong:
 *   - a public path is served from the edge (HIT, or REVALIDATED on the request
 *     that refreshes an expired entry), and
 *   - a private path is never served from the edge, and the feed still says
 *     `private, no-store`.
 *
 * The APK is discovered from the manifest rather than named here: the version is
 * in the filename, so the probe has to follow `apkUrl` or it would test a file
 * that no longer exists. It is the one large binary the edge stores, and it was
 * silently uncacheable for a while (the bucket's `Set-Cookie`, #2451).
 *
 * It cannot prove the authenticated case without a member's cookie: a signed-out
 * `/api/me` answers 401, and the account shells answer 200 to everyone because
 * their member data arrives on the client. The header assertions are what carry
 * that invariant: a private path that promises a shared cache (`s-maxage` or
 * `public`) fails even while the edge refuses to store it, so the header and the
 * rule cannot drift apart.
 */

export const DEFAULT_BASE = 'https://royaraqamia.com';

/**
 * Public, cookie-free documents and the explicit public API reads.
 *
 * Every document here carries `edge: "public"` on its row in
 * `perf/surfaces.json`, and every API read comes from `perf/edge-api.json`
 * (with its concrete sample generated into `PUBLIC_PATHS`). `check:surfaces`
 * fails when the two disagree — so a path the dashboard mints without a probe,
 * or a probe the manifest does not declare, is a failing command rather than a
 * slow site.
 */
const EDGE_API = loadEdgeApiManifest();
const PUBLIC_API_PATHS = edgeApiProbePaths(EDGE_API);
const DISCOVERY_ROWS = edgeApiDiscoveryRows(EDGE_API);

/** Route patterns whose concrete probe check:edge discovers from a page. */
export const DISCOVERED_PROBE_ROUTES = DISCOVERY_ROWS.map((row) => row.route);

export const PUBLIC_PATHS = [
  '/',
  '/terms',
  '/privacy',
  '/security',
  '/pricing',
  '/app-info',
  '/mcp/guide',
  '/community',
  '/chats',
  '/chats/start',
  '/cards',
  '/notes',
  '/calculator',
  '/habitflow',
  '/spendtrack',
  '/scan',
  '/news',
  '/rates',
  '/quran',
  '/quran/1',
  '/athkar',
  '/athkar/evening',
  '/verify',
  '/migrate',
  ...PUBLIC_API_PATHS,
];

/** Paths that must never be cached, whether or not the visitor is signed in. */
export const PRIVATE_PATHS = [
  '/account',
  '/account/faq',
  '/account/plan',
  '/account/submissions',
  '/account/news',
  '/account/links',
  '/community/following',
  // ADR-0244's amendment made the list and the picker public documents; the
  // thread and the composer did not follow them, and a widened `/chats` rule is
  // what these two prove did not happen.
  '/chats/00000000-0000-0000-0000-000000000000',
  '/chats/new?to=royaraqamia',
  '/admin',
  '/notifications',
  '/api/me',
  '/api/notifications',
  '/api/community/following',
  '/api/community/members',
  '/api/community/search',
  '/api/community/sync',
];

/**
 * Private API siblings the single-segment `/api/community/[^/]+$` rule branch
 * also matches. Respect origin TTL is what keeps them out of the edge cache, so
 * their own answer must keep saying `no-store`.
 */
const NO_STORE_API_PATHS = new Set([
  '/api/community/following',
  '/api/community/members',
  '/api/community/search',
  '/api/community/sync',
]);

/** Private surfaces whose document itself must declare `private`/`no-store`. */
const PERSONALIZED_PREFIXES = ['/account', '/community', '/chats', '/u/'];

const CACHE_HITS = new Set(['hit', 'revalidated']);

export function isCacheHit(status) {
  return CACHE_HITS.has(String(status ?? '').toLowerCase());
}

export function publicVerdict(probe) {
  if (probe.status !== 200) return { ok: false, reason: `status ${probe.status}` };
  if (!isCacheHit(probe.cache)) {
    return { ok: false, reason: `cf-cache-status ${probe.cache ?? 'missing'}` };
  }
  return { ok: true, reason: probe.cache };
}

export function privateVerdict(probe) {
  if (isCacheHit(probe.cache)) return { ok: false, reason: `cached (${probe.cache})` };
  const cacheControl = probe.cacheControl ?? '';
  // The other half of one contract: a path the rule excludes must not ask for a
  // shared cache. Otherwise the header promises a `s-maxage` the edge refuses,
  // which is exactly the state this check exists to turn into a failure.
  if (/s-maxage/i.test(cacheControl) || /^\s*public\b/i.test(cacheControl)) {
    return {
      ok: false,
      reason: `cache-control ${cacheControl || 'missing'} promises a shared cache the edge refused`,
    };
  }
  if (NO_STORE_API_PATHS.has(probe.path) && !/no-store/i.test(cacheControl)) {
    return {
      ok: false,
      reason: `cache-control ${cacheControl || 'missing'} — expected no-store`,
    };
  }
  const personalized = PERSONALIZED_PREFIXES.some(
    (prefix) => probe.path === prefix || probe.path.startsWith(`${prefix.replace(/\/$/, '')}/`)
  );
  if (personalized && !/private|no-store/i.test(cacheControl)) {
    return {
      ok: false,
      reason: `cache-control ${cacheControl || 'missing'} — expected private/no-store`,
    };
  }
  return { ok: true, reason: probe.cache ?? 'not cached' };
}

async function probe(base, path, { redirect = 'manual' } = {}) {
  const response = await fetch(new URL(path, base), {
    redirect,
    headers: { 'user-agent': 'royaraqamia-edge-check/1' },
  });
  // The decoder never needs the bytes, and one of the probes is the APK: reading
  // it would pull ~17 MB twice per run just to throw it away.
  if (response.body) await response.body.cancel().catch(() => {});
  return {
    path,
    status: response.status,
    cache: response.headers.get('cf-cache-status'),
    cacheControl: response.headers.get('cache-control'),
    contentType: response.headers.get('content-type'),
  };
}

function readArgs(argv) {
  const args = { base: process.env.SITE_BASE_URL || DEFAULT_BASE, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--base' && argv[i + 1]) {
      args.base = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--json') {
      args.json = true;
    }
  }
  return args;
}

function report(rows, failures, { base, json }) {
  if (json) {
    console.log(JSON.stringify({ base, rows, failures }, null, 2));
    return;
  }
  for (const row of rows) {
    const mark = row.verdict.ok ? 'PASS' : 'FAIL';
    console.log(
      `${mark}  ${row.kind.padEnd(7)} ${row.path.padEnd(24)} ${(row.cache ?? '-').padEnd(11)} ${row.verdict.reason}`
    );
  }
  console.log('');
  console.log(
    failures.length === 0
      ? `edge cache looks right on ${base}`
      : `${failures.length} failed on ${base}`
  );
}

export async function main(argv = process.argv.slice(2)) {
  const args = readArgs(argv);
  const rows = [];
  const failures = [];

  for (const path of PUBLIC_PATHS) {
    // The first request is what fills the edge; the second is the answer.
    await probe(args.base, path);
    const answer = await probe(args.base, path);
    const verdict = publicVerdict(answer);
    rows.push({ kind: 'public', path, cache: answer.cache, verdict });
    if (!verdict.ok) failures.push(`${path}: ${verdict.reason}`);
  }

  const asset = await findStaticAsset(args.base);
  if (asset) {
    await probe(args.base, asset);
    const answer = await probe(args.base, asset);
    const verdict = publicVerdict(answer);
    rows.push({ kind: 'static', path: asset, cache: answer.cache, verdict });
    if (!verdict.ok) failures.push(`${asset}: ${verdict.reason}`);
  } else {
    failures.push('the document carried no /_next/static script to check');
  }

  const image = await findOptimizedImage(args.base);
  if (image) {
    await probe(args.base, image);
    const answer = await probe(args.base, image);
    const verdict = publicVerdict(answer);
    rows.push({ kind: 'image', path: image, cache: answer.cache, verdict });
    if (!verdict.ok) failures.push(`${image}: ${verdict.reason}`);
  }

  // The stored-image optimizer mints its URL from a stored object, so the
  // concrete probe is discovered from the public hub rather than hard-coded or
  // discovered in the manifest (#2693). It must answer an image from the edge.
  for (const { route, from } of DISCOVERY_ROWS) {
    const media = await discoverProbeFrom(args.base, from, route);
    if (!media) {
      failures.push(`${from} carried no ${route} URL to check`);
      continue;
    }
    await probe(args.base, media);
    const answer = await probe(args.base, media);
    let verdict = publicVerdict(answer);
    if (verdict.ok && !/^image\//i.test(answer.contentType ?? '')) {
      verdict = { ok: false, reason: `content-type ${answer.contentType ?? 'missing'}` };
    }
    rows.push({ kind: 'media', path: media, cache: answer.cache, verdict });
    if (!verdict.ok) failures.push(`${media}: ${verdict.reason}`);
  }

  // The signed APK: the one large binary the edge is meant to keep for a year.
  // The version is in the name, so it is discovered from the manifest the shells
  // read, never hard-coded.
  const apk = await findApk(args.base);
  if (apk) {
    await probe(args.base, apk);
    const answer = await probe(args.base, apk);
    const verdict = publicVerdict(answer);
    rows.push({ kind: 'apk', path: apk, cache: answer.cache, verdict });
    if (!verdict.ok) failures.push(`${apk}: ${verdict.reason}`);
  } else {
    failures.push('the manifest carried no https apkUrl to check');
  }

  for (const path of PRIVATE_PATHS) {
    const answer = await probe(args.base, path);
    const verdict = privateVerdict(answer);
    rows.push({ kind: 'private', path, cache: answer.cache, verdict });
    if (!verdict.ok) failures.push(`${path}: ${verdict.reason}`);
  }

  // A profile renders the viewer's follow state into the HTML, so it is the
  // path a too-wide rule is most likely to leak. Discover one from the public
  // hub rather than hard-coding a member who may leave.
  const profile = await findProfile(args.base);
  if (profile) {
    const answer = await probe(args.base, profile);
    const verdict = privateVerdict(answer);
    rows.push({ kind: 'private', path: profile, cache: answer.cache, verdict });
    if (!verdict.ok) failures.push(`${profile}: ${verdict.reason}`);
  }

  report(rows, failures, args);
  return failures.length;
}

async function findProfile(base) {
  const response = await fetch(new URL('/community', base), {
    headers: { 'user-agent': 'royaraqamia-edge-check/1' },
  });
  const html = await response.text();
  return /\/u\/[^"'\s]+/.exec(html)?.[0] ?? null;
}

async function findOptimizedImage(base) {
  const response = await fetch(new URL('/community', base), {
    headers: { 'user-agent': 'royaraqamia-edge-check/1' },
  });
  const html = await response.text();
  const src = /\/_next\/image\?[^"'\s]+/.exec(html)?.[0];
  return src ? src.replaceAll('&amp;', '&') : null;
}

/** Only pages whose discovery extraction is verified here are fetched. */
function safeDiscoveryPage(page) {
  switch (page) {
    case '/community':
      return '/community';
    default:
      return null;
  }
}

/** The first URL for `route` that `page`'s HTML emits, decoded for probing. */
export async function discoverProbeFrom(base, page, route) {
  const safePage = safeDiscoveryPage(page);
  if (!safePage) return null;
  const response = await fetch(new URL(safePage, base), {
    headers: { 'user-agent': 'royaraqamia-edge-check/1' },
  });
  if (!response.ok) return null;
  const html = await response.text();
  const escaped = route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`${escaped}\\?[^"'\\s<>]+`).exec(html)?.[0];
  if (!match) return null;
  return match.replace(/&(?:amp|#38);/g, '&');
}

/** The APK the manifest currently names, as a path on this origin. */
export async function findApk(base) {
  const response = await fetch(new URL('/android/latest.json', base), {
    headers: { 'user-agent': 'royaraqamia-edge-check/1' },
  });
  if (!response.ok) return null;
  const manifest = await response.json().catch(() => null);
  const url = typeof manifest?.apkUrl === 'string' ? manifest.apkUrl : '';
  // `apkUrl` must be an https download; the path is what is probed, not the host,
  // because a preview answers the same path through the same rewrite.
  if (!/^https:\/\//i.test(url)) return null;
  try {
    const parsed = new URL(url);
    if (!parsed.pathname.startsWith('/android/')) return null;
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

async function findStaticAsset(base) {
  const response = await fetch(new URL('/', base), {
    headers: { 'user-agent': 'royaraqamia-edge-check/1' },
  });
  const html = await response.text();
  return /\/_next\/static\/[^"'\s]+\.js/.exec(html)?.[0] ?? null;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  process.exitCode = await main();
}
