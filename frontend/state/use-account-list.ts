'use client';

import {
  useCachedRead,
  type CachedReadOptions,
  type CachedReadState,
} from '@/frontend/state/cached-read';
import { useSession } from '@/frontend/state/session-provider';
import { accountScreen } from './account-screen';

/** The five faces an account-scoped list can draw; `rows` alone carries data. */
export type AccountListState<T> =
  | { screen: 'loading' }
  | { screen: 'guest' }
  | { screen: 'failed'; error: Error | null }
  | { screen: 'empty' }
  | { screen: 'rows'; rows: T[] };

/**
 * A cached list that belongs to the session, read through one gate.
 *
 * The read options are `useCachedRead`'s without its `enabled`: the session is
 * the gate, not each view's, so a read cannot start before the account that
 * authorises it is known and no view has to re-derive "not yet" from
 * `session.isLoading` and the read's own flag (#2139, #2399).
 *
 * `list` is a closed state: `rows` exists only in the branch that has them,
 * which is what keeps the empty sentence from being reachable while the read is
 * still out. A surface that needs its writes or a retry uses `read` beside it.
 */
export interface AccountList<T> {
  list: AccountListState<T>;
  read: CachedReadState<T[]>;
}

export type AccountListOptions<T> = Omit<CachedReadOptions<T[]>, 'enabled'>;

export function useAccountList<T>(options: AccountListOptions<T>): AccountList<T> {
  const { user, isLoading: isSessionLoading } = useSession();
  const read = useCachedRead<T[]>({
    ...options,
    enabled: !isSessionLoading && user !== null,
  });

  const screen = accountScreen({
    session: { isLoading: isSessionLoading, userId: user?.id ?? null },
    read: { data: read.data, failed: read.failed },
  });

  return { list: toList<T>(screen, read), read };
}

function toList<T>(
  screen: ReturnType<typeof accountScreen>,
  read: CachedReadState<T[]>
): AccountListState<T> {
  switch (screen) {
    case 'rows':
      // The screen is `rows` only when an answer (or its copy) exists.
      return { screen: 'rows', rows: read.data ?? [] };
    case 'empty':
      return { screen: 'empty' };
    case 'failed':
      return { screen: 'failed', error: read.error };
    case 'guest':
      return { screen: 'guest' };
    default:
      return { screen: 'loading' };
  }
}
