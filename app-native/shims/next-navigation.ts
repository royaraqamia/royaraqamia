/**
 * `next/navigation` for the app target (#2504, #2505).
 *
 * The bundled document is not under Next's router: it is one HTML document the
 * WebView loaded from `https://localhost`, and Vite compiles the same React tree
 * with no App Router around it. The hooks below answer from the document itself,
 * so a component that reads `usePathname()` keeps working — NewsBoard's filters,
 * the Quran reader's page steps and the strip all do.
 *
 * Navigation is two decisions:
 *
 * - a write to the **same path** is a view of the document (ADR-0156), so it
 *   rewrites the query with the History API and keeps the entry — a filter that
 *   crossed origins would put a paywall link's page in place of the app;
 * - a different path is a **crossing**. An owned route opens its bundled document
 *   (`route-table.ts` names it); a remote route opens the live origin, which is
 *   the page the shell has always drawn. The shell's `webUrlFor` makes the same
 *   split for external links, and Back returns to the bundled route (#2508).
 *
 * `useSyncExternalStore` is what makes a query write re-render the components
 * that read it: `pushState` fires no event of its own.
 */

import { useCallback, useMemo, useSyncExternalStore } from 'react';

import { isBundledOrigin } from '@/shared/contracts/app-native';

import { bundleUrlFor } from '../route-table';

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

  // In the bundle, an owned route opens the document that draws it (#2505). On
  // the site the shim is not used, so this branch is never a second opinion
  // about a path the live origin already answers.
  if (isBundledOrigin(here.origin)) {
    const bundled = bundleUrlFor(target.pathname, here.origin, target.search);
    if (bundled !== null) return { kind: 'cross', url: bundled };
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

function announce(): void {
  window.dispatchEvent(new Event(LOCATION_EVENT));
}

/**
 * Resolves `href` and decides where it goes. Same path: rewrite the query and
 * announce it. Anything else: hand the whole navigation to the document.
 */
function navigate(href: string, replace: boolean): void {
  const target = targetOf(href, window.location);

  if (target.kind === 'cross') {
    window.location.assign(target.url);
    return;
  }

  if (replace) window.history.replaceState(window.history.state, '', target.url);
  else window.history.pushState(window.history.state, '', target.url);
  announce();
}

export interface NativeRouter {
  push: (href: string, options?: { scroll?: boolean }) => void;
  replace: (href: string, options?: { scroll?: boolean }) => void;
  back: () => void;
  forward: () => void;
  refresh: () => void;
  prefetch: () => void;
}

export function useRouter(): NativeRouter {
  const push = useCallback((href: string) => navigate(href, false), []);
  const replace = useCallback((href: string) => navigate(href, true), []);
  const back = useCallback(() => window.history.back(), []);
  const forward = useCallback(() => window.history.forward(), []);
  const refresh = useCallback(() => {
    // The document is already the truth: the reads behind it own their state.
  }, []);
  const prefetch = useCallback(() => {}, []);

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

/** The door draws no dynamic segment: every tab is a query, not a path. */
export function useParams(): Record<string, string | string[]> {
  return {};
}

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
