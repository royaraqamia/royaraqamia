/**
 * The blocked page's one local state: which row's unblock is in flight and why
 * the last one failed. The list, its busy state and its read failure live in the
 * shared gated read (#1882).
 *
 * `loadSkipped` used to live here and settled the list on the session-unknown
 * render — it encoded "no member yet" as "the read found nothing", which is the
 * bug. There is no load state to skip any more: the read only starts once a
 * member is known, and only its answer can settle the list.
 */
export interface BlockedMembersActionState {
  /** Why the last unblock failed, shown beside a list that is still readable. */
  actionError: string | null;
  /** The row whose unblock is in flight, so only its button waits. */
  lifting: string | null;
}

export type BlockedMembersAction =
  | { type: 'unblockStarted'; id: string }
  | { type: 'unblockSucceeded' }
  | { type: 'unblockFailed'; error: string };

export function blockedMembersInitialState(): BlockedMembersActionState {
  return { actionError: null, lifting: null };
}

export function blockedMembersReducer(
  state: BlockedMembersActionState,
  action: BlockedMembersAction
): BlockedMembersActionState {
  switch (action.type) {
    case 'unblockStarted':
      return { ...state, lifting: action.id };

    // The row leaves only once the server accepted the unblock; the failure is
    // cleared here because the list now reflects the server's answer.
    case 'unblockSucceeded':
      return { ...state, actionError: null, lifting: null };

    case 'unblockFailed':
      return { ...state, actionError: action.error, lifting: null };
  }
}
