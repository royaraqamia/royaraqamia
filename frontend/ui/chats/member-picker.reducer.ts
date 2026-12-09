import type { ChatPeer } from '@/shared/contracts/chat';

/** Two characters is the shortest search the directory answers. */
export const MEMBER_SEARCH_MIN_LENGTH = 2;

/**
 * How long a term has to sit still before the directory is asked (#2303). A
 * keystroke inside this window replaces the pending term instead of spending a
 * request on a word nobody finished typing.
 */
export const MEMBER_SEARCH_DEBOUNCE_MS = 250;

/** Whether the term is long enough to ask the directory about. */
export function isMemberSearchable(term: string): boolean {
  return term.trim().length >= MEMBER_SEARCH_MIN_LENGTH;
}

/**
 * One member search: the term as typed, the rows the directory answered with,
 * and whether an answer is still coming.
 *
 * The three move together inside a single `search` — the term always, the rows
 * on both the answer and the short-query clear, the flag around the request — so
 * they are one state here.
 */
export interface MemberSearchData {
  term: string;
  results: ChatPeer[];
  busy: boolean;
}

/**
 * Every request action names the term it belongs to. The reducer ignores one
 * whose term is no longer the field's, so an answer that lands after the member
 * has typed past it can never replace the rows for the current word (#2303).
 */
export type MemberSearchAction =
  /**
   * The term changed. A query too short to ask about drops the previous rows
   * and the flag: the picker aborts the read for the term it replaced, so
   * nothing is left running to clear it later.
   */
  | { type: 'typed'; term: string }
  | { type: 'searchStarted'; term: string }
  | { type: 'searchSucceeded'; term: string; results: ChatPeer[] }
  | { type: 'searchFailed'; term: string }
  | { type: 'searchFinished'; term: string };

export function memberSearchInitialState(): MemberSearchData {
  return { term: '', results: [], busy: false };
}

export function memberSearchReducer(
  state: MemberSearchData,
  action: MemberSearchAction
): MemberSearchData {
  switch (action.type) {
    case 'typed':
      return {
        ...state,
        term: action.term,
        results: isMemberSearchable(action.term) ? state.results : [],
        busy: isMemberSearchable(action.term) ? state.busy : false,
      };

    case 'searchStarted':
      return action.term === state.term ? { ...state, busy: true } : state;

    case 'searchSucceeded':
      return action.term === state.term ? { ...state, results: action.results } : state;

    case 'searchFailed':
      return action.term === state.term ? { ...state, results: [] } : state;

    case 'searchFinished':
      return action.term === state.term ? { ...state, busy: false } : state;
  }
}
