'use client';

import {
  useCachedRead,
  type CachedReadOptions,
  type CachedReadState,
} from '@/frontend/state/cached-read';
import { useSession } from '@/frontend/state/session-provider';
import { accountGate, accountScreen, type AccountGate } from './account-screen';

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

/**
 * A cached answer whose rows are one field of its shape (memory's facts,
 * preferences' catalogue, a private-sources summary). The answer is cached as
 * one object, and the screen still counts the rows the view draws.
 */
export interface AccountCachedReadOptions<TData, TRow> extends Omit<
  CachedReadOptions<TData>,
  'enabled'
> {
  /** Which rows this answer carries, for the empty and rows faces. */
  rows: (data: TData) => readonly TRow[];
}

export interface AccountCachedRead<TData, TRow> {
  list: AccountListState<TRow>;
  read: CachedReadState<TData>;
}

/** A store- or snapshot-backed read, reported in the seam's own shape. */
export interface AccountRead<T> {
  /**
   * The rows the reader holds, or null before any copy can paint. An empty
   * array is only the empty sentence when `answered` is true; with rows present
   * a device copy paints even while the network read is still out.
   */
  data: readonly T[] | null;
  /** The read itself settled, even when its answer was zero rows. */
  answered: boolean;
  /** The last read failed and there is nothing to paint. */
  failed: boolean;
  error?: Error | null;
}

export function useAccountList<T>(options: AccountListOptions<T>): AccountList<T> {
  const { list, read } = useAccountCachedRead<T[], T>({
    ...options,
    rows: (data) => data,
  });
  return { list, read };
}

export function useAccountCachedRead<TData, TRow>(
  options: AccountCachedReadOptions<TData, TRow>
): AccountCachedRead<TData, TRow> {
  const { user, isLoading } = useSession();
  const { rows, ...readOptions } = options;
  const read = useCachedRead<TData>({
    ...readOptions,
    enabled: !isLoading && user !== null,
  });
  const selected = read.data === null ? null : rows(read.data);
  const screen = accountScreen({
    session: { isLoading, userId: user?.id ?? null },
    read: { data: selected, answered: read.data !== null, failed: read.failed },
  });

  return { list: toList<TRow>(screen, selected, read.error), read };
}

/**
 * The same five faces for a reader that owns its own state (a reducer, a Local
 * Store, a snapshot): it reports what it holds, and this hook puts that through
 * `accountScreen` so the view never re-derives the session gate (ADR-0280
 * decision 5).
 */
export function useAccountScreen<T>(read: AccountRead<T>): AccountListState<T> {
  const { user, isLoading } = useSession();
  const screen = accountScreen({
    session: { isLoading, userId: user?.id ?? null },
    read: { data: read.data, answered: read.answered, failed: read.failed },
  });

  return toList(screen, read.data, read.error ?? null);
}

/** The session's answer alone, for controls that are not a list. */
export function useAccountGate(): AccountGate {
  const { user, isLoading } = useSession();
  return accountGate({ isLoading, userId: user?.id ?? null });
}

function toList<TRow>(
  screen: ReturnType<typeof accountScreen>,
  selected: readonly TRow[] | null,
  error: Error | null
): AccountListState<TRow> {
  switch (screen) {
    case 'rows':
      // The screen is `rows` only when an answer (or its copy) exists.
      return { screen: 'rows', rows: selected ? [...selected] : [] };
    case 'empty':
      return { screen: 'empty' };
    case 'failed':
      return { screen: 'failed', error };
    case 'guest':
      return { screen: 'guest' };
    default:
      return { screen: 'loading' };
  }
}
