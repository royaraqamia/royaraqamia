/**
 * The route a bundled document answers (#2505).
 *
 * The app target emits one document per route pattern, and Vite writes each one
 * at its pattern's directory: `news/index.html`, `quran/[surah]/index.html`. A
 * WebView can only address a file, so the document's own URL is not always the
 * site's: `/news` is `…/news/index.html`, and a dynamic pattern has no literal
 * address at all (`/quran/2` is drawn by the `[surah]` document).
 *
 * The shell therefore hands the real route to the document in `?__route=`
 * (`route-table.ts` builds that URL), and this module turns the pair back into
 * the path the site would have served:
 *
 * - `?__route=/quran/2` → the document rewrites itself to `/quran/2` before the
 *   first render, so `usePathname`, the reader's sura parameter and every link
 *   the page builds read the site's route, not a build detail;
 * - `…/news/index.html` with no parameter → `/news`, the same path a shell that
 *   opens a static document directly would have loaded;
 * - `/` stays `/` (the door's document is the root `index.html`).
 *
 * The rewrite is `history.replaceState`, so it costs no request: the document is
 * already in the WebView. The shell clears the WebView's last-document restore
 * (#2508), so a reopen starts on the bundled root rather than a stale remote
 * address.
 */

/** The query parameter the shell uses to name the route a dynamic document serves. */
export const ROUTE_PARAM = '__route';

export interface DocumentRoute {
  /** The path the site would have served: `/news`, `/quran/2`, `/`. */
  path: string;
  /** The document's query, without the route parameter. */
  search: string;
}

/** The route a document path stands for, when no parameter names one. */
export function pathOfDocument(pathname: string): string {
  const trimmed = pathname.replace(/\/index\.html$/, '');
  if (trimmed === '' || trimmed === '/') return '/';
  return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
}

/**
 * The real route a document was loaded for, from `?__route=` or from its own
 * directory. Anything that is not a rooted path is ignored: the parameter is
 * input, and a document never navigates off its own origin on its say-so.
 */
export function routeOfDocument(href: string): DocumentRoute {
  const url = new URL(href);
  const requested = url.searchParams.get(ROUTE_PARAM);
  url.searchParams.delete(ROUTE_PARAM);

  let path = pathOfDocument(url.pathname);
  if (requested !== null) {
    // A route parameter is a path, not a URL: `//host/x`, `?x` and `#x` are
    // refused rather than forwarded, so a crafted link cannot move the document
    // or smuggle a query of its own.
    const candidate =
      requested.startsWith('/') &&
      !requested.startsWith('//') &&
      !requested.includes('://') &&
      !requested.includes('?') &&
      !requested.includes('#')
        ? pathOfDocument(requested)
        : null;
    if (candidate !== null) path = candidate;
  }

  const search = url.searchParams.toString();
  return { path, search: search === '' ? '' : `?${search}` };
}

/**
 * Rewrites the document's own address to the route it answers, before the first
 * render. A URL that already names the route is left alone (the door at `/`),
 * so this is a no-op for the common case.
 */
export function adoptRoute(
  here: Pick<Location, 'href' | 'pathname' | 'search'> = location
): DocumentRoute {
  const route = routeOfDocument(here.href);
  const target = `${route.path}${route.search}`;
  const current = `${here.pathname}${here.search}`;
  if (target !== current) {
    try {
      window.history.replaceState(window.history.state, '', target);
    } catch {
      // A WebView that refuses the rewrite still draws the document; only the
      // address is wrong, and the shell clears the restored address (#2508).
    }
  }
  return route;
}

/**
 * One segment of a route, for a dynamic document: `segmentOf('/quran/2',
 * '/quran/')` is `'2'`. Null when the path does not have the shape the document
 * expects, which each entry treats as its own not-found face.
 */
export function segmentOf(path: string, prefix: string, suffix = ''): string | null {
  if (!path.startsWith(prefix)) return null;
  const rest =
    suffix === '' ? path.slice(prefix.length) : path.slice(prefix.length, -suffix.length);
  if (rest === '' || rest.includes('/')) return null;
  return rest;
}
