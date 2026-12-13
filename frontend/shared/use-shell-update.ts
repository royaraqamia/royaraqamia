'use client';

import { useCallback, useSyncExternalStore } from 'react';

import {
  checkShellUpdate,
  getShellUpdateState,
  SHELL_UPDATE_IDLE,
  subscribeShellUpdate,
  type ShellUpdateSnapshot,
} from './shell-update';

export interface ShellUpdateView {
  state: ShellUpdateSnapshot;
  /** A gesture: read now, and report a shell that cannot name its version. */
  check: () => Promise<ShellUpdateSnapshot>;
  /** A mount or a returning document: reads at most once per five minutes. */
  revalidate: () => Promise<ShellUpdateSnapshot>;
}

/**
 * The update channel, as a React view (ADR-0280).
 *
 * The store lives in `shell-update.ts` beside the decision that fills it, so the
 * account row, the load's web take and any later surface read one answer instead
 * of each keeping its own copy. The two callbacks are stable because the row
 * attaches its visibility listener once, and a new identity each render would
 * re-attach it on every state change.
 */
export function useShellUpdate(): ShellUpdateView {
  const state = useSyncExternalStore(subscribeShellUpdate, getShellUpdateState, getServerSnapshot);

  const check = useCallback(() => checkShellUpdate({ force: true }), []);
  const revalidate = useCallback(() => checkShellUpdate(), []);

  return { state, check, revalidate };
}

/** The server has not read anything, and a document is the only place that can. */
function getServerSnapshot(): ShellUpdateSnapshot {
  return SHELL_UPDATE_IDLE;
}
