import 'server-only';

/**
 * The shell APK, answered by the origin instead of proxied from the bucket
 * (ADR-0047's 2026-12-13 amendment).
 *
 * The download path has not changed: a device still asks for
 * `https://royaraqamia.com/android/royaraqamia-<version>.apk`, the manifest still
 * names exactly that URL, and the bytes still live in the public `android`
 * bucket (ADR-0044). What changed is who answers. The rewrite used to point
 * straight at the Supabase object, and that object comes back with the bucket's
 * own `Set-Cookie` (`__cf_bm`, `Domain=supabase.co`); Cloudflare never stores a
 * response that sets a cookie, so the APK cache rule could not store a byte and
 * every install went to Supabase (#2451). A streaming route gives the origin its
 * own headers — a year at the edge, no cookie, nobody else's decorations — and
 * the rewrite below it keeps the public URL.
 *
 * The bucket response is not trusted for anything but the bytes and the four
 * validators a download wants (length, range, etag, last-modified). Every other
 * header is dropped, which is the point: the edge caches the answer, so a header
 * the bucket invents would be frozen for a year and served to every device.
 */

/** The only APK file shape the manifest ever names, and the only one served. */
const APK_NAME = /^royaraqamia-\d+\.\d+\.\d+\.apk$/;

/** The bundle channel's immutable artifact name (ADR-0282, #2511). */
const BUNDLE_NAME = /^app-bundle-[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.zip$/;

export const APK_CONTENT_TYPE = 'application/vnd.android.package-archive';
export const BUNDLE_CONTENT_TYPE = 'application/zip';

/**
 * A version's bytes never change and the filename carries the version, so both
 * caches may keep it for a year; the version is the cache key. `stale-while-
 * revalidate` lets an expired edge entry answer while it refreshes, which is what
 * keeps a release day from turning a cache miss into a slow first install.
 */
export const APK_CACHE_CONTROL =
  'public, max-age=31536000, s-maxage=31536000, stale-while-revalidate=86400, immutable';

/** `royaraqamia-1.9.0.apk` — anything else is not an APK this site publishes. */
export function isApkName(name: string): boolean {
  return APK_NAME.test(name);
}

/** `app-bundle-<version>.zip` — the bundle channel's only published shape. */
export function isBundleName(name: string): boolean {
  return BUNDLE_NAME.test(name);
}

/** The content type for an artifact this channel publishes. */
export function androidAssetContentType(name: string): string | null {
  if (isApkName(name)) return APK_CONTENT_TYPE;
  if (isBundleName(name)) return BUNDLE_CONTENT_TYPE;
  return null;
}

/** The public object this version's bytes live in. */
export function apkObjectUrl(base: string, name: string): string {
  return `${base.replace(/\/+$/, '')}/storage/v1/object/public/android/${encodeURIComponent(name)}`;
}

/**
 * What the origin says about the file: the bytes, the validators, and a cache
 * policy of our own. Deliberately a whitelist — `set-cookie` and the bucket's
 * `sb-*`/`alt-svc`/`report-to` headers never reach the edge.
 */
export function apkResponseHeaders(
  upstream: Headers,
  contentType: string = APK_CONTENT_TYPE
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'Cache-Control': APK_CACHE_CONTROL,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
  };
  const passthrough = ['content-length', 'content-range', 'etag', 'last-modified'];
  for (const name of passthrough) {
    const value = upstream.get(name);
    if (value) headers[name] = value;
  }
  return headers;
}

export interface ApkRequest {
  /** The name segment the router matched, already decoded. */
  file: string;
  /** The `Range` header a resuming download sends, or null. */
  range?: string | null;
  /** `NEXT_PUBLIC_SUPABASE_URL` in production; absent in a local build. */
  base?: string;
  /** Injected in tests. */
  fetcher?: typeof fetch;
  /** `HEAD` asks for the validators and no body. */
  head?: boolean;
}

const NOT_FOUND = { status: 404, cacheControl: 'no-store' } as const;

/**
 * The download, as the public response. A file the site never published is a
 * 404 with `no-store`; a bucket that answers something other than 200/206 is a
 * 502 the edge must not remember, because a transient failure frozen for a year
 * would outlive the incident.
 */
export async function apkDownload(input: ApkRequest): Promise<Response> {
  const { file, range = null, base, fetcher = fetch, head = false } = input;

  const contentType = androidAssetContentType(file);
  if (!contentType || !base) {
    return new Response(null, {
      status: NOT_FOUND.status,
      headers: { 'Cache-Control': NOT_FOUND.cacheControl },
    });
  }

  const upstream = await fetcher(apkObjectUrl(base, file), {
    method: head ? 'HEAD' : 'GET',
    headers: range ? { range } : undefined,
    cache: 'no-store',
    // The bucket is not this app: no Next cache, no cookies, no credentials.
    credentials: 'omit',
    redirect: 'error',
  }).catch(() => null);

  if (!upstream) {
    return new Response(null, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }

  if (upstream.status === 404) {
    return new Response(null, {
      status: 404,
      headers: { 'Cache-Control': NOT_FOUND.cacheControl },
    });
  }

  if (upstream.status !== 200 && upstream.status !== 206) {
    await upstream.body?.cancel().catch(() => undefined);
    return new Response(null, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }

  return new Response(head ? null : upstream.body, {
    status: upstream.status,
    headers: apkResponseHeaders(upstream.headers, contentType),
  });
}
