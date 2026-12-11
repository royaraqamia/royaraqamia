'use client';

import { useSyncExternalStore } from 'react';

/**
 * The reading view a reader picked, remembered on this device.
 *
 * It is presentation, not a record: no sync, no schema, nothing the server needs
 * to know (ADR-0266). The URL stays the source of truth for what a link opens — a
 * shared `/quran/page/12` is a page whatever this says — and the preference only
 * decides which view the reader's own next sura link opens, so the choice never
 * traps the back button in a redirect.
 */

export type QuranView = 'ayah' | 'mushaf';

const KEY = 'royaraqamia:quran:view';
const listeners = new Set<() => void>();

let snapshot: QuranView | null = null;
let loaded = false;

function emit(): void {
  for (const listener of listeners) listener();
}

function read(): QuranView | null {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === 'ayah' || value === 'mushaf' ? value : null;
  } catch {
    return null;
  }
}

/** Remembers the view, and tells the components already on screen. */
export function rememberQuranView(view: QuranView): void {
  try {
    window.localStorage.setItem(KEY, view);
  } catch {
    // A browser that refuses storage still reads: the choice is a convenience.
  }
  snapshot = view;
  loaded = true;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): QuranView | null {
  if (!loaded) {
    loaded = true;
    snapshot = read();
  }
  return snapshot;
}

/** The default render every listener agrees on, including the server's. */
function getServerSnapshot(): QuranView | null {
  return null;
}

/**
 * The remembered view after hydration, or null on the server and until the store
 * is read. Null means "draw the default", so the static HTML and the hydrating
 * render agree.
 */
export function useQuranView(): QuranView | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
