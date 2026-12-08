'use client';

import { useSyncExternalStore } from 'react';

/**
 * Whether the assistant's sheet is on screen.
 *
 * The sheet carries its own copy of the floating player above its composer, so
 * the page-level one must step aside: two transports over one dialog is one too
 * many. The panel lives in a lazy chunk, but this tiny store is what the shell's
 * float reads, so the fact travels without importing the panel.
 */

let open = false;
const listeners = new Set<() => void>();

/** The panel tells the shell it is open, and tells it again when it closes. */
export function setAssistantPanelOpen(next: boolean): void {
  if (open === next) return;
  open = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAssistantPanelOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => open,
    () => false
  );
}

/** Tests only: a fresh module can start closed without leaking another case. */
export function resetAssistantPanelPresence(): void {
  open = false;
  listeners.clear();
}
