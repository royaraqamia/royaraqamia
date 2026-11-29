/**
 * The one gated-read state machine for a signed-in list (#1882).
 *
 * `idle` is the state before the session has said who is asking. It is
 * deliberately not `ready`: a page may not claim that the list is empty until
 * the read which could have filled it has answered. Only `readSucceeded`
 * reaches `ready`, so the "we do not know the member yet" render can never be
 * mistaken for "the read found nothing".
 */
export type GatedReadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface GatedReadState<T> {
  status: GatedReadStatus;
  /** Null until the first answer; never read by a view before `ready`. */
  data: T | null;
  error: string | null;
}

export type GatedReadAction<T> =
  | { type: 'readStarted' }
  | { type: 'readSucceeded'; data: T }
  | { type: 'readFailed'; error: string }
  /** An action on an already-settled list (a row removed, a switch flipped). */
  | { type: 'dataChanged'; data: T };

export function gatedReadInitialState<T>(): GatedReadState<T> {
  return { status: 'idle', data: null, error: null };
}

export function gatedReadReducer<T>(
  state: GatedReadState<T>,
  action: GatedReadAction<T>
): GatedReadState<T> {
  switch (action.type) {
    case 'readStarted':
      return { status: 'loading', data: null, error: null };

    case 'readSucceeded':
      return { status: 'ready', data: action.data, error: null };

    case 'readFailed':
      return { status: 'error', data: null, error: action.error };

    case 'dataChanged':
      // Only a settled list may be edited in place. An idle or in-flight read
      // has no rows to change, and an error has no list to change.
      return state.status === 'ready' ? { ...state, data: action.data } : state;
  }
}

/** True until the response (or its failure); the view draws its busy skeleton here. */
export function isGatedReadBusy<T>(state: GatedReadState<T>): boolean {
  return state.status !== 'ready' && state.status !== 'error';
}
