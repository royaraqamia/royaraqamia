'use client';

import { useCallback, useEffect, useReducer } from 'react';
import type { User } from '@supabase/supabase-js';

import { gatedReadInitialState, gatedReadReducer, isGatedReadBusy } from './gated-read.reducer';

export interface UseGatedReadOptions<T> {
  user: User | null;
  isSessionLoading: boolean;
  /** The page's own read; a stable callback so it cannot re-arm the read. */
  read: () => Promise<T>;
  fallbackError: string;
}

/**
 * One read, gated on the session that authorises it. The hook never settles
 * while the session is unknown or the member is absent: it waits for a user,
 * starts the read then, and reaches `ready` only from the response. A view
 * using it can draw its empty copy only in `ready` and its busy skeleton
 * everywhere before that (#1882).
 */
export function useGatedRead<T>({
  user,
  isSessionLoading,
  read,
  fallbackError,
}: UseGatedReadOptions<T>) {
  const [state, dispatch] = useReducer(gatedReadReducer, undefined, gatedReadInitialState<T>);

  const load = useCallback(async () => {
    dispatch({ type: 'readStarted' });
    try {
      dispatch({ type: 'readSucceeded', data: await read() });
    } catch (cause) {
      dispatch({
        type: 'readFailed',
        error: cause instanceof Error && cause.message ? cause.message : fallbackError,
      });
    }
  }, [read, fallbackError]);

  const userId = user?.id ?? null;
  useEffect(() => {
    if (isSessionLoading || !userId) return;
    void load();
  }, [isSessionLoading, userId, load]);

  /** Apply an action's result to a list that has already settled. */
  const setData = useCallback(
    (update: (current: T) => T) => {
      if (state.data === null) return;
      dispatch({ type: 'dataChanged', data: update(state.data) });
    },
    [state.data]
  );

  return {
    status: state.status,
    data: state.data,
    error: state.error,
    isBusy: isGatedReadBusy(state),
    reload: load,
    setData,
  };
}
