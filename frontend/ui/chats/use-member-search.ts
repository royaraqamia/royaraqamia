'use client';

import { useEffect, useReducer, useRef } from 'react';

import { searchChatMembers } from '@/frontend/api/chats';
import type { ChatPeer } from '@/shared/contracts/chat';

import {
  isMemberSearchable,
  MEMBER_SEARCH_DEBOUNCE_MS,
  memberSearchInitialState,
  memberSearchReducer,
} from './member-picker.reducer';

/**
 * One member-directory search, with the debounce and the abort rules the Chats
 * surface already had (#2303) in one place.
 *
 * `enabled` is the caller's decision about whether the directory has anything to
 * add. The member picker has no local rows, so it asks for every searchable
 * term; the new-chat picker already holds the visible roster and asks only when
 * that roster cannot answer the query. Either way the field answers at once, the
 * directory waits {@link MEMBER_SEARCH_DEBOUNCE_MS}, and whatever was in flight
 * for the previous term is aborted before the new term can own one. The answer is
 * dispatched with its term, so a read that resolves under an older word is
 * dropped by the reducer rather than drawn.
 *
 * The rows are only reported while they belong to the term on screen, which is
 * what keeps a previous word's answer from flashing between a keystroke and the
 * effect that starts the next read.
 */
export function useMemberSearch(
  term: string,
  enabled: boolean
): { results: ChatPeer[]; busy: boolean } {
  const [state, dispatch] = useReducer(memberSearchReducer, undefined, memberSearchInitialState);
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => {
    dispatch({ type: 'typed', term });
    inFlight.current?.abort();
    inFlight.current = null;

    if (!enabled || !isMemberSearchable(term)) {
      // A term the directory is no longer asked about has nothing coming for it.
      dispatch({ type: 'searchFinished', term });
      return;
    }

    dispatch({ type: 'searchStarted', term });
    const timer = setTimeout(() => {
      const controller = new AbortController();
      inFlight.current = controller;

      void (async () => {
        try {
          const members = await searchChatMembers(term, { signal: controller.signal });
          if (controller.signal.aborted) return;
          dispatch({ type: 'searchSucceeded', term, results: members });
        } catch {
          // An aborted read is the member's own next keystroke, not a failure.
          if (controller.signal.aborted) return;
          dispatch({ type: 'searchFailed', term });
        } finally {
          if (!controller.signal.aborted) {
            dispatch({ type: 'searchFinished', term });
          }
        }
      })();
    }, MEMBER_SEARCH_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, [term, enabled]);

  const current = state.term === term;
  return {
    results: current ? state.results : [],
    // A term the directory is about to be asked about is already "searching":
    // the effect that starts the debounce has not run in this render, and a
    // miss drawn for one frame before it does reads as a wrong answer.
    busy: enabled && isMemberSearchable(term) && (!current || state.busy),
  };
}
