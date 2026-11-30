'use client';

import { useCallback, useEffect, useState } from 'react';

import {
  APPEARANCE_DEFAULT,
  APPEARANCE_STORAGE_KEY,
  applyAppearance,
  readAppearance,
  resolveAppearance,
  systemPrefersDark,
  type Appearance,
} from './appearance';

/**
 * The control's view of the appearance the bootstrap already painted. The first
 * render uses the same default as the server so hydration agrees; the effect
 * then reads what the pre-paint script stored on the document.
 */
export function useAppearance() {
  const [appearance, setAppearanceState] = useState<Appearance>(APPEARANCE_DEFAULT);

  useEffect(() => {
    const sync = () => setAppearanceState(readAppearance(window.localStorage));
    const followSystem = () => {
      if (readAppearance(window.localStorage) === 'system') {
        applyAppearance(resolveAppearance('system', systemPrefersDark()));
      }
    };
    sync();
    const media =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    window.addEventListener('storage', sync);
    media?.addEventListener('change', followSystem);
    return () => {
      window.removeEventListener('storage', sync);
      media?.removeEventListener('change', followSystem);
    };
  }, []);

  const setAppearance = useCallback((next: Appearance) => {
    try {
      window.localStorage.setItem(APPEARANCE_STORAGE_KEY, next);
    } catch {
      // A private window can refuse storage; the choice still applies now.
    }
    applyAppearance(resolveAppearance(next, systemPrefersDark()));
    setAppearanceState(next);
  }, []);

  return { appearance, setAppearance } as const;
}
