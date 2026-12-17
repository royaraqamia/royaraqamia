'use client';

import { useEffect, useMemo, useState } from 'react';

import {
  announceLocation,
  setRoutePrefetcher,
  usePathname,
  useSearchParams,
} from './shims/next-navigation';
import { localUrlFor, matchBundledRouteWithParams } from './route-table';
import { routeLoader, routeTitle, type RouteComponent } from './route-registry';
import { recordRouteState } from './route-state';

const SITE_ORIGIN = typeof __NATIVE_SITE_ORIGIN__ === 'string' ? __NATIVE_SITE_ORIGIN__ : '';

/** Loaded route views stay cached for the life of the shell document. */
const loadedViews = new Map<string, RouteComponent>();
const pendingViews = new Map<string, Promise<RouteComponent | null>>();

/** Load one route view (and its CSS chunk), caching both the module and the promise. */
export function preloadRoutePattern(pattern: string): Promise<RouteComponent | null> {
  const existing = loadedViews.get(pattern);
  if (existing) return Promise.resolve(existing);

  const pending = pendingViews.get(pattern);
  if (pending) return pending;

  const loader = routeLoader(pattern);
  if (!loader) return Promise.resolve(null);

  const promise = loader()
    .then((module) => {
      loadedViews.set(pattern, module.default);
      pendingViews.delete(pattern);
      return module.default;
    })
    .catch((error: unknown) => {
      pendingViews.delete(pattern);
      throw error;
    });
  pendingViews.set(pattern, promise);
  return promise;
}

/** Load the route chunk for a local URL without navigating to it. */
export function preloadUrl(url: string): void {
  try {
    const target = new URL(url, window.location.origin);
    const match = matchBundledRouteWithParams(target.pathname);
    if (match) void preloadRoutePattern(match.route.pattern).catch(() => undefined);
  } catch {
    // A malformed URL is not a route to warm.
  }
}

interface RenderedView {
  pattern: string;
  pathname: string;
  params: Readonly<Record<string, string>>;
  Component: RouteComponent;
}

/**
 * The one persistent router for the bundled shell (ADR-0287).
 *
 * A path change starts loading the target route's chunk while the previous
 * screen stays on screen. When the chunk (JS and CSS) is ready the view swaps
 * in; a same-route query write only rerenders the current view. Nothing here
 * replaces the document, remounts AppProviders, or clears the read cache.
 */
export function ShellRouter() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  const match = useMemo(() => matchBundledRouteWithParams(pathname), [pathname]);
  const [view, setView] = useState<RenderedView | null>(() => {
    const initial = match?.route.pattern ? loadedViews.get(match.route.pattern) : undefined;
    return initial && match
      ? { pattern: match.route.pattern, pathname, params: match.params, Component: initial }
      : null;
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRoutePrefetcher(preloadUrl);
    return () => setRoutePrefetcher(null);
  }, []);

  // A tab pattern has no page of its own on the site: `/linksnap` is the
  // door's `/?tab=/linksnap` address. Normalize a direct clean path once.
  useEffect(() => {
    if (!match) return;
    const route = match.route;
    if (route.pattern !== '/' && route.draws === '/') {
      const canonical = localUrlFor(route.pattern, '', window.location.hash);
      if (
        canonical !== null &&
        `${window.location.pathname}${window.location.search}${window.location.hash}` !== canonical
      ) {
        window.history.replaceState(window.history.state, '', canonical);
        announceLocation();
      }
    }
  }, [match]);

  useEffect(() => {
    if (!match) {
      // An unowned local address is a remote page: cross to the live origin.
      if (SITE_ORIGIN && window.location.origin !== SITE_ORIGIN) {
        window.location.replace(
          `${SITE_ORIGIN}${window.location.pathname}${window.location.search}${window.location.hash}`
        );
      }
      return;
    }

    const route = match.route;
    const currentPattern = route.pattern;
    const cached = loadedViews.get(currentPattern);
    if (cached) {
      setError(null);
      setView((previous) =>
        previous?.pattern === currentPattern &&
        previous?.pathname === pathname &&
        previous.Component === cached
          ? previous
          : { pattern: currentPattern, pathname, params: match.params, Component: cached }
      );
      return;
    }

    let alive = true;
    setError(null);
    void preloadRoutePattern(currentPattern)
      .then((Component) => {
        if (!alive || !Component) return;
        setView({ pattern: currentPattern, pathname, params: match.params, Component });
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        setError(cause instanceof Error ? cause.message : 'route chunk failed');
      });
    return () => {
      alive = false;
    };
  }, [match, pathname]);

  const shown = useMemo(() => {
    if (!view) return null;
    const currentPattern = match?.route.pattern;
    // While a new pattern is still loading, keep the previous screen exactly
    // where it was; only swap when the new view has arrived.
    if (currentPattern !== view.pattern) return view;
    return { ...view, pathname };
  }, [match, pathname, view]);

  // The door owns its title (HomePageContent sets the selected app's label);
  // every other route names the document from the registry once per pattern.
  useEffect(() => {
    if (!shown || shown.pattern === '/') return;
    document.title = routeTitle(shown.pattern);
  }, [shown]);

  useEffect(() => {
    if (!shown) return;
    const recorded = [shown.pattern];
    if (shown.pattern === '/') {
      const tab = new URLSearchParams(search).get('tab');
      if (tab !== null && tab.startsWith('/') && !tab.startsWith('//')) recorded.push(tab);
    }
    let frame = 0;
    if (typeof requestAnimationFrame === 'function') {
      frame = requestAnimationFrame(() => {
        for (const pattern of recorded) recordRouteState(pattern, 'painted');
      });
    } else {
      for (const pattern of recorded) recordRouteState(pattern, 'painted');
    }
    return () => {
      if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
    };
  }, [shown, search]);

  if (error) {
    return (
      <main
        id="main-content"
        dir="rtl"
        style={{
          minHeight: '100dvh',
          display: 'grid',
          placeItems: 'center',
          padding: '24px',
          textAlign: 'center',
          background: 'var(--background, #121216)',
          color: 'var(--foreground, #e2e8f0)',
        }}
      >
        <p>تعذّر فتح هذه الصفحة.</p>
      </main>
    );
  }

  if (!shown) return null;
  const params = shown.pattern === match?.route.pattern ? (match?.params ?? {}) : shown.params;
  const Component = shown.Component;
  return <Component key={`${shown.pattern}:${shown.pathname}`} params={params} />;
}
