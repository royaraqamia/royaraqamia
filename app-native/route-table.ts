/**
 * The bundled routes, and the shell address each one uses (#2505, ADR-0287).
 *
 * `app-native/routes.json` is the one list the build, the gates and the shell's
 * navigation read. The member app is one shell document (`/index.html`): every
 * bundled pattern is drawn by it, in place, through the client router. A tab
 * (`/linksnap`) keeps the site's redirect address (`/?tab=/linksnap`); every
 * other route uses its clean site path.
 *
 * A path no bundled route claims is not this module's business: the shim sends
 * it to the live origin, and `MainActivity.webUrlFor` makes the same split for
 * links arriving from outside the app (#2508).
 */

import manifestJson from './routes.json';
import { ROUTE_PARAM } from './route';
import type {
  NativeBundledRoute,
  NativeDocument,
  NativeManifest,
} from '@/shared/contracts/app-native';

const manifest = manifestJson as NativeManifest;

const BUNDLED: readonly NativeBundledRoute[] = manifest.bundled;
const DOCUMENTS: readonly NativeDocument[] = manifest.documents;

/** The shell document every bundled route is drawn by. */
export const SHELL_PATH = '/';

/** Every bundled pattern, in the plan's order. */
export function bundledRoutes(): readonly NativeBundledRoute[] {
  return BUNDLED;
}

/** The shell document, when this build emits one. */
export function shellDocument(): NativeDocument | null {
  return DOCUMENTS.find((document) => document.path === SHELL_PATH) ?? null;
}

/** The shell document that draws a bundled route, or null when this build has none. */
export function documentFor(_route: NativeBundledRoute): NativeDocument | null {
  return shellDocument();
}

/** One segment matches a `[name]` pattern segment; everything else is literal. */
function segmentsMatch(pattern: readonly string[], path: readonly string[]): boolean {
  if (pattern.length !== path.length) return false;
  return pattern.every((segment, index) =>
    segment.startsWith('[') && segment.endsWith(']') ? path[index] !== '' : segment === path[index]
  );
}

/**
 * The bundled route a path names, exact first and a dynamic pattern second.
 *
 * A dynamic pattern can never be an exact match (`[surah]` is not a real
 * segment), so the order only matters for keeping a literal path that sits
 * beside a pattern with the same depth from losing to it.
 *
 * A document or asset address is never a clean route: `/chats/index.html` must
 * not match the sibling `/chats/[id]` pattern with `index.html` as the id.
 */
export function matchBundledRoute(pathname: string): NativeBundledRoute | null {
  const path = pathname.split('/').filter((segment) => segment !== '');
  if (path[path.length - 1]?.includes('.')) return null;
  const exact = BUNDLED.find(
    (route) => route.pattern === pathname || (path.length === 0 && route.pattern === '/')
  );
  if (exact) return exact;

  return (
    BUNDLED.find((route) => segmentsMatch(route.pattern.split('/').filter(Boolean), path)) ?? null
  );
}

/** The dynamic params a path supplies to its matched pattern. */
export function routeParams(pattern: string, pathname: string): Record<string, string> {
  const patternSegments = pattern.split('/').filter(Boolean);
  const pathSegments = pathname.split('/').filter(Boolean);
  const params: Record<string, string> = {};
  patternSegments.forEach((segment, index) => {
    if (segment.startsWith('[') && segment.endsWith(']')) {
      const name = segment.slice(1, -1);
      params[name] = pathSegments[index] ?? '';
    }
  });
  return params;
}

/** A match plus its params; null when the path is not a bundled route. */
export type BundledMatch = {
  route: NativeBundledRoute;
  params: Record<string, string>;
};

export function matchBundledRouteWithParams(pathname: string): BundledMatch | null {
  const route = matchBundledRoute(pathname);
  if (!route) return null;
  return { route, params: routeParams(route.pattern, pathname) };
}

function queryWith(extra: string, key: string, value: string): string {
  const parts = [extra, `${key}=${value}`].filter((part) => part !== '');
  return parts.join('&');
}

/**
 * Where a bundled route is opened as a fresh shell load: the shell document
 * with the real route in `?__route=` unless the address already carries it.
 * `route.ts` rewrites the address to the clean site path before the first
 * render, with no request.
 */
export function bundleUrlFor(pathname: string, origin: string, search = ''): string | null {
  const route = matchBundledRoute(pathname);
  if (!route || shellDocument() === null) return null;

  if (route.pattern === '/') {
    return `${origin}/index.html${search}`;
  }

  // A tab is a query on the door, not a route of its own: `/linksnap` is
  // `/?tab=/linksnap`, which is the address the site's redirect writes.
  if (route.draws === '/') {
    const extra = search.replace(/^\?/, '');
    return `${origin}/index.html?tab=${encodeURIComponent(route.pattern)}${extra === '' ? '' : `&${extra}`}`;
  }

  const extra = search.startsWith('?') ? search.slice(1) : search;
  const routeQuery = `${ROUTE_PARAM}=${encodeURIComponent(pathname)}`;
  const query = extra === '' ? routeQuery : `${routeQuery}&${extra}`;
  return `${origin}/index.html?${query}`;
}

/**
 * The in-app address for a bundled path: a clean site path for a page or the
 * door's `?tab=` address for a tab. Null when the build does not own the path.
 */
export function localUrlFor(pathname: string, search = '', hash = ''): string | null {
  const route = matchBundledRoute(pathname);
  if (!route || shellDocument() === null) return null;

  if (route.pattern === '/') {
    return `/${search}${hash}`;
  }

  if (route.draws === '/') {
    const extra = search.replace(/^\?/, '');
    const query = queryWith(extra, 'tab', encodeURIComponent(route.pattern));
    return `/?${query}${hash}`;
  }

  const suffix = pathname === '/' ? '' : pathname;
  return `${suffix}${search}${hash}`;
}
