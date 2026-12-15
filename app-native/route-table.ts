/**
 * The bundled routes, and the document each one is drawn by (#2505).
 *
 * `app-native/routes.json` is the one list the build, the gates and the shell's
 * navigation read. This module is the navigation half: given a path, which
 * bundled document answers it and at what address?
 *
 * Two shapes exist:
 *
 * - **A route with its own document** (`/news`, `/quran/[surah]`) is emitted at
 *   its pattern's directory, so a static pattern is addressed directly and a
 *   dynamic one carries the real route in `?__route=` (`route.ts` reads it).
 * - **A tab** (`/linksnap`) is drawn by the door's document, and its address is
 *   the one the site's redirect writes: `/?tab=/linksnap` (ADR-0156).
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

/** Every bundled pattern, in the plan's order. */
export function bundledRoutes(): readonly NativeBundledRoute[] {
  return BUNDLED;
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

/** The document a route is drawn by, when that document is one this build emits. */
export function documentFor(route: NativeBundledRoute): NativeDocument | null {
  return DOCUMENTS.find((document) => document.path === route.draws) ?? null;
}

/**
 * Where a bundled route is opened: the document's own address on the bundle
 * origin, with `?__route=` whenever the document's directory cannot be read back
 * as the route (a dynamic pattern, or a tab drawn at `/`).
 *
 * Null when the route has no document: a phase that has not built it yet still
 * sends the path to the live origin, which is the page it has always opened.
 */
export function bundleUrlFor(pathname: string, origin: string, search = ''): string | null {
  const route = matchBundledRoute(pathname);
  if (!route) return null;
  const document = documentFor(route);
  if (!document) return null;

  if (route.pattern === '/') {
    return `${origin}/index.html${search}`;
  }

  // A tab is a query on the door, not a document of its own: `/linksnap` is
  // `/?tab=/linksnap`, which is the address the site's redirect writes.
  if (route.draws === '/') {
    return `${origin}/index.html?tab=${encodeURIComponent(route.pattern)}`;
  }

  const directory = route.draws.replace(/^\/+|\/+$/g, '');
  // A static pattern's directory reads back as the route (`/news/index.html` →
  // `/news`); a dynamic one cannot (`[surah]` is not a sura), so the document is
  // handed the real path instead.
  const extra = search.startsWith('?') ? search.slice(1) : search;
  const direct =
    !route.pattern.includes('[') && directory === route.pattern.replace(/^\/+|\/+$/g, '');
  const query = direct
    ? extra
    : `${ROUTE_PARAM}=${encodeURIComponent(pathname)}${extra === '' ? '' : `&${extra}`}`;
  return `${origin}/${directory}/index.html${query === '' ? '' : `?${query}`}`;
}
