'use client';

import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { usePWA, type PWAState } from '../shared/use-pwa';
import { IS_DEVELOPMENT } from '@/frontend/shared/constants';
import { isBundledOrigin } from '@/shared/contracts/app-native';

const SW_PATH = '/sw.js';

interface PWAContextValue extends PWAState {
  promptInstall: () => Promise<boolean | undefined>;
}

const PWAContext = createContext<PWAContextValue | null>(null);

export function usePWAContext() {
  const ctx = useContext(PWAContext);
  if (!ctx) {
    throw new Error('usePWAContext must be used within a PWAProvider');
  }
  return ctx;
}

interface PWAProviderProps {
  children: ReactNode;
}

export function PWAProvider({ children }: PWAProviderProps) {
  const registered = useRef(false);

  const pwa = usePWA();

  // The snapshot store is this device's other copy of the pages the worker
  // caches, so a schema change is dropped from both in the same boot: the
  // worker clears its caches in `activate` when `CACHE_SCHEMA` moves (#488), and
  // this drops every snapshot an older shape wrote (#555). Readers ignore a
  // stale version anyway; this is what stops the old bytes outliving it.
  //
  // It is housekeeping, so it stays out of the first frame: the module arrives
  // after hydration in an idle window rather than joining the root chunk, and
  // the walk happens then. Every route's paint is budgeted (`perf/paint-budget.json`)
  // and a prune no reader can see is not worth a millisecond of it — the same
  // reason the recitation player is fetched after hydration (#614).
  useEffect(() => {
    const prune = () => {
      void import('@/frontend/shared/local-store/snapshot').then(({ pruneSnapshots }) =>
        pruneSnapshots()
      );
      void import('@/frontend/state/cached-read/boot-prune').then(({ pruneReadCacheOnBoot }) =>
        pruneReadCacheOnBoot()
      );
    };

    const idle = (
      window as Window & {
        requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
      }
    ).requestIdleCallback;

    if (typeof idle === 'function') {
      const handle = idle(prune, { timeout: 5_000 });
      return () => window.cancelIdleCallback?.(handle);
    }

    const handle = window.setTimeout(prune, 1_200);
    return () => window.clearTimeout(handle);
  }, []);

  useEffect(() => {
    if (registered.current) return;
    if (IS_DEVELOPMENT) return;
    if (!('serviceWorker' in navigator)) return;
    // The bundle's origin is not the site's worker scope: the APK has no /sw.js
    // yet, and the bundle channel is phase 9's. Registering here would only
    // fetch a 404 on every bundled launch (#2507).
    if (location.origin && isBundledOrigin(location.origin)) return;

    registered.current = true;

    // Register only after the page is fully loaded and the main thread is
    // idle: SW install/bytecode parsing otherwise competes with hydration
    // and first render for CPU/network on low-end devices.
    const register = () => {
      navigator.serviceWorker
        .register(SW_PATH, {
          scope: '/',
          // Never satisfy the worker script or its imports (`sw-version.js`,
          // `sw-push-config.js`, `sw-outbox.js`) from the HTTP cache: a stale
          // version script would pin the asset version and hand back the
          // previous icons, and a stale drain would replay the Outbox with old
          // endpoints.
          updateViaCache: 'none',
        })
        .then((registration) => registration.update())
        .catch(() => {
          // silent
        });
    };

    const registerWhenIdle = () => {
      const idleWindow = window as Window & {
        requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
      };
      if (typeof idleWindow.requestIdleCallback === 'function') {
        idleWindow.requestIdleCallback(register, { timeout: 5000 });
      } else {
        window.setTimeout(register, 2000);
      }
    };

    if (document.readyState === 'complete') {
      registerWhenIdle();
      return;
    }

    window.addEventListener('load', registerWhenIdle, { once: true });
    return () => window.removeEventListener('load', registerWhenIdle);
  }, []);

  return <PWAContext.Provider value={pwa}>{children}</PWAContext.Provider>;
}
