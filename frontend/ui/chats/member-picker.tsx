'use client';

import { useEffect, useReducer, useRef } from 'react';
import { Search, X } from 'lucide-react';

import { searchChatMembers } from '@/frontend/api/chats';
import { cn } from '@/frontend/shared/cn';
import { MemberAvatar } from '@/frontend/ui/shared/member-avatar';
import type { ChatPeer } from '@/shared/contracts/chat';
import {
  isMemberSearchable,
  MEMBER_SEARCH_DEBOUNCE_MS,
  memberSearchInitialState,
  memberSearchReducer,
} from './member-picker.reducer';

/** The words the search draws, so a port can read them from one copy source. */
export interface MemberPickerCopy {
  searchPlaceholder: string;
  searchLabel: string;
  closeSearch: string;
  searching: string;
  noResults: string;
}

/**
 * The one member search the chats surface offers: verified handles only, two
 * characters minimum. It picks one member and opens their thread.
 *
 * [copy] lets the new-conversation panel pass the words from its own generated
 * source.
 */
export function MemberPicker({
  copy,
  onPick,
  onClose,
}: {
  copy: MemberPickerCopy;
  onPick?: (peer: ChatPeer) => void;
  onClose?: () => void;
}) {
  const [state, dispatch] = useReducer(memberSearchReducer, undefined, memberSearchInitialState);
  const { term, results, busy } = state;
  /** The term still waiting out its debounce, and the read it will replace. */
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  // A picker that closes mid-word leaves neither a timer nor a read behind.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      inFlight.current?.abort();
    },
    []
  );

  /**
   * One keystroke. The field answers at once, the directory waits
   * {@link MEMBER_SEARCH_DEBOUNCE_MS}, and whatever was in flight for the
   * previous term is aborted before the new term can own one (#2303). The
   * result is dispatched with its term, so an answer that already resolved
   * under an older word is dropped by the reducer rather than drawn.
   */
  function searchFor(value: string) {
    dispatch({ type: 'typed', term: value });

    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    inFlight.current?.abort();
    inFlight.current = null;
    if (!isMemberSearchable(value)) return;

    dispatch({ type: 'searchStarted', term: value });
    timer.current = setTimeout(() => {
      timer.current = null;
      const controller = new AbortController();
      inFlight.current = controller;

      void (async () => {
        try {
          const members = await searchChatMembers(value, { signal: controller.signal });
          if (controller.signal.aborted) return;
          dispatch({ type: 'searchSucceeded', term: value, results: members });
        } catch {
          // An aborted read is the member's own next keystroke, not a failure.
          if (controller.signal.aborted) return;
          dispatch({ type: 'searchFailed', term: value });
        } finally {
          if (!controller.signal.aborted) {
            dispatch({ type: 'searchFinished', term: value });
          }
        }
      })();
    }, MEMBER_SEARCH_DEBOUNCE_MS);
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <Search size={16} className="shrink-0 text-muted-foreground/70" />
        <input
          name="chat-member-search"
          value={term}
          onChange={(event) => void searchFor(event.target.value)}
          placeholder={copy.searchPlaceholder}
          aria-label={copy.searchLabel}
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 rounded bg-transparent px-1 text-sm text-foreground outline-none placeholder:text-metadata focus-visible:ring-2 focus-visible:ring-primary/40"
        />
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.closeSearch}
            className="rounded-lg p-1 text-muted-foreground/70 transition-safe hover:bg-accent hover:text-foreground"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {busy && <p className="mt-2 text-xs text-muted-foreground/70">{copy.searching}</p>}

      {!busy && isMemberSearchable(term) && results.length === 0 && (
        <p className="mt-2 text-xs text-muted-foreground/70">{copy.noResults}</p>
      )}

      {results.length > 0 && (
        <ul className="mt-2 divide-y divide-border/40">
          {results.map((peer) => (
            <li key={peer.id}>
              <button
                type="button"
                onClick={() => onPick?.(peer)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-xl px-2 py-2 text-start transition-safe',
                  'hover:bg-accent focus-visible:bg-accent focus-visible:outline-none'
                )}
              >
                <MemberAvatar
                  name={peer.name ?? peer.username}
                  avatarUrl={peer.avatarUrl}
                  size="sm"
                  ring={false}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-foreground">
                    {peer.name ?? peer.username}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground/70">
                    @{peer.username}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
