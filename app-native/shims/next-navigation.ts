/**
 * `next/navigation` for the app target (#2504, #2505, ADR-0287).
 *
 * The bundled app is one shell document, not one document per route. The hooks
 * below answer from the document's own location, and navigation between owned
 * routes is a history write inside that document — the previous screen, the
 * provider stack and the in-memory caches all stay alive. Only a remote route
 * (or an external URL) is a crossing to another origin.
 *
 * Same-path query writes keep the existing view contract (ADR-0156); every
 * other bundled path is a client-side route change. The shell loads and renders
 * the target route; `targetOf` alone decides local versus crossing, so a test
 * can describe it without a browser navigation.
 */

import { useCallback, useMemo, useSyncExternalStore } from 'react';

import { isBundledOrigin } from '@/shared/contracts/app-native';

import { localUrlFor, matchBundledRouteWithParams } from '../route-table';

/** The live origin the bundle's reads address, inlined by the build. */
const SITE_ORIGIN = typeof __NATIVE_SITE_ORIGIN__ === 'string' ? __NATIVE_SITE_ORIGIN__ : '';

/** Where a click leads: a rewrite of this document, or a crossing to a page. */
export interface NavigationTarget {
  kind: 'local' | 'cross';
  url: string;
}

/**
 * The decision alone, so a test can describe it without a browser navigation.
 *
 * `here` is the document's own origin and path (`window.location` in the shim).
 */
export function targetOf(
  href: string,
  here: { origin: string; pathname: string }
): NavigationTarget {
  const target = new URL(href, `${here.origin}${here.pathname}`);
  const rest = `${target.pathname}${target.search}${target.hash}`;

  if (target.origin !== here.origin) return { kind: 'cross', url: target.href };
  // The same path is a view of this document (ADR-0156): the query changes and
  // the entry stays.
  if (target.pathname === here.pathname) return { kind: 'local', url: rest };

  // In the bundle, every owned route is a client-side change in this shell.
  if (isBundledOrigin(here.origin)) {
    const local = localUrlFor(target.pathname, target.search, target.hash);
    if (local !== null) return { kind: 'local', url: local };
  }

  return { kind: 'cross', url: `${SITE_ORIGIN}${rest}` };
}

const LOCATION_EVENT = 'royaraqamia:native-location';

function subscribe(listener: () => void): () => void {
  window.addEventListener('popstate', listener);
  window.addEventListener(LOCATION_EVENT, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(LOCATION_EVENT, listener);
  };
}

export function announceLocation(): void {
  window.dispatchEvent(new Event(LOCATION_EVENT));
}

export const ROUTE_INDEX_KEY = '__royIndex';

/**
 * Gives the shell's first history entry an index so Back can tell "return to
 * the previous screen" from "leave the app" without trusting WebView.canGoBack
 * for same-document entries (ADR-0287).
 */
export function initialiseHistoryIndex(): void {
  if (typeof window === 'undefined') return;
  const current = window.history.state;
  if (current && typeof current === 'object' && typeof current[ROUTE_INDEX_KEY] === 'number') {
    return;
  }
  const next =
    current && typeof current === 'object'
      ? { ...current, [ROUTE_INDEX_KEY]: 0 }
      : { [ROUTE_INDEX_KEY]: 0 };
  try {
    window.history.replaceState(next, '');
  } catch {
    // A refused state keeps the plain URL; the router still renders it.
  }
}

/** The shell installs this so `useRouter().prefetch` can load a route chunk. */
type RoutePrefetcher = (url: string) => void;
let routePrefetcher: RoutePrefetcher | null = null;

export function setRoutePrefetcher(prefetcher: RoutePrefetcher | null): void {
  routePrefetcher = prefetcher;
}

/**
 * Resolves `href` and decides where it goes. Same path: rewrite the query and
 * announce it. A bundled path: keep the document and let the shell router
 * render it. Anything else: hand the whole navigation to the WebView.
 */
function navigate(href: string, replace: boolean): void {
  const target = targetOf(href, window.location);

  if (target.kind === 'cross') {
    window.location.assign(target.url);
    return;
  }

  const current = window.history.state;
  const index =
    current && typeof current === 'object' && typeof current[ROUTE_INDEX_KEY] === 'number'
      ? (current[ROUTE_INDEX_KEY] as number)
      : 0;
  const next = {
    ...(current && typeof current === 'object' ? current : {}),
    [ROUTE_INDEX_KEY]: replace ? index : index + 1,
  };
  if (replace) window.history.replaceState(next, '', target.url);
  else window.history.pushState(next, '', target.url);
  announceLocation();
}

export interface NativeRouter {
  push: (href: string, options?: { scroll?: boolean }) => void;
  replace: (href: string, options?: { scroll?: boolean }) => void;
  back: () => void;
  forward: () => void;
  refresh: () => void;
  prefetch: (href: string) => void;
}

export function useRouter(): NativeRouter {
  const push = useCallback((href: string) => navigate(href, false), []);
  const replace = useCallback((href: string) => navigate(href, true), []);
  const back = useCallback(() => window.history.back(), []);
  const forward = useCallback(() => window.history.forward(), []);
  const refresh = useCallback(() => {
    // The document is already the truth: the reads behind it own their state.
  }, []);
  const prefetch = useCallback((href: string) => {
    const target = targetOf(href, window.location);
    if (target.kind === 'local') routePrefetcher?.(target.url);
  }, []);

  // One object for the component's life, as Next's router is. A fresh literal
  // per render makes `useEffect(..., [router])` re-run on every render; in the
  // bundle `SessionProvider` checks the session in that effect, so each failed
  // check rerendered and checked again — a loop that left login buttons dead.
  return useMemo(
    () => ({ push, replace, back, forward, refresh, prefetch }),
    [push, replace, back, forward, refresh, prefetch]
  );
}

export function usePathname(): string {
  return useSyncExternalStore(
    subscribe,
    () => window.location.pathname,
    () => '/'
  );
}

export function useSearchParams(): URLSearchParams {
  const search = useSyncExternalStore(
    subscribe,
    () => window.location.search,
    () => ''
  );
  return new URLSearchParams(search);
}

export function useParams(): Record<string, string> {
  const pathname = usePathname();
  return useMemo(() => matchBundledRouteWithParams(pathname)?.params ?? {}, [pathname]);
}

/** The door draws no selected layout segment: every tab is a query, not a path. */
export function useSelectedLayoutSegment(): string | null {
  return null;
}

export function useSelectedLayoutSegments(): string[] {
  return [];
}

/** `notFound()` outside Next has no boundary to draw: the message is the whole answer. */
export function notFound(): never {
  throw new Error('notFound(): the app target has no not-found boundary');
}

export function redirect(href: string): never {
  navigate(href, true);
  throw new Error(`redirect(${href}): the app target has no router to hand control back to`);
}
