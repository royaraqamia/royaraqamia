import { describe, expect, it } from 'vitest';

import type { ChatPeer } from '@/shared/contracts/chat';
import {
  isMemberSearchable,
  memberSearchInitialState,
  memberSearchReducer,
  type MemberSearchData,
} from '@/frontend/ui/chats/member-picker.reducer';

const PEER = { id: 'u-1', username: 'member' } as unknown as ChatPeer;
const OTHER = { id: 'u-2', username: 'someone' } as unknown as ChatPeer;

function stateOf(patch: Partial<MemberSearchData> = {}): MemberSearchData {
  return { ...memberSearchInitialState(), ...patch };
}

describe('isMemberSearchable', () => {
  it('asks the directory from two characters, ignoring the padding', () => {
    expect(isMemberSearchable('a')).toBe(false);
    expect(isMemberSearchable(' ab ')).toBe(true);
  });
});

describe('typing', () => {
  it('keeps the answer a longer term already had', () => {
    const state = memberSearchReducer(stateOf({ term: 'sa', results: [PEER] }), {
      type: 'typed',
      term: 'sal',
    });

    expect(state.term).toBe('sal');
    expect(state.results).toEqual([PEER]);
  });

  it('drops the rows once the term is too short to ask about', () => {
    const state = memberSearchReducer(stateOf({ term: 'sal', results: [PEER] }), {
      type: 'typed',
      term: 's',
    });

    expect(state.term).toBe('s');
    expect(state.results).toEqual([]);
  });

  /**
   * The picker aborts the read for the term it replaced, so nothing is left to
   * clear the flag later: a searchable term keeps it, a short one drops it with
   * the rows (#2303).
   */
  it('keeps the flag while the new term is searchable', () => {
    const state = memberSearchReducer(stateOf({ busy: true }), { type: 'typed', term: 'sal' });

    expect(state.busy).toBe(true);
  });

  it('drops the flag with the rows when the new term is too short', () => {
    const state = memberSearchReducer(stateOf({ busy: true }), { type: 'typed', term: 's' });

    expect(state.busy).toBe(false);
  });
});

describe('searching', () => {
  it('raises the flag, lands the rows and drops the flag', () => {
    const started = memberSearchReducer(stateOf({ term: 'sal' }), {
      type: 'searchStarted',
      term: 'sal',
    });
    expect(started.busy).toBe(true);

    const answered = memberSearchReducer(started, {
      type: 'searchSucceeded',
      term: 'sal',
      results: [PEER],
    });
    expect(answered.results).toEqual([PEER]);

    const finished = memberSearchReducer(answered, { type: 'searchFinished', term: 'sal' });
    expect(finished).toEqual({ term: 'sal', results: [PEER], busy: false });
  });

  it('clears the rows on a failed read rather than leaving the last answer', () => {
    const state = memberSearchReducer(stateOf({ term: 'sal', results: [PEER], busy: true }), {
      type: 'searchFailed',
      term: 'sal',
    });

    expect(state.results).toEqual([]);
    expect(state.busy).toBe(true);

    expect(memberSearchReducer(state, { type: 'searchFinished', term: 'sal' }).busy).toBe(false);
  });
});

/**
 * #2303: a keystroke replaces the request, but a response that already resolved
 * cannot be recalled — the term it answers is the only thing that decides
 * whether it may be drawn.
 */
describe('a late answer', () => {
  it('never replaces the rows of a newer term', () => {
    const newer = memberSearchReducer(
      memberSearchReducer(stateOf({ term: 'sara' }), { type: 'searchStarted', term: 'sara' }),
      { type: 'searchSucceeded', term: 'sara', results: [PEER] }
    );

    const late = memberSearchReducer(newer, {
      type: 'searchSucceeded',
      term: 'sal',
      results: [OTHER],
    });

    expect(late.results).toEqual([PEER]);
    expect(late.term).toBe('sara');
  });

  it('cannot raise or drop the flag the current term owns', () => {
    const current = stateOf({ term: 'sara', busy: true });

    expect(memberSearchReducer(current, { type: 'searchFinished', term: 'sal' })).toBe(current);
    expect(memberSearchReducer(current, { type: 'searchStarted', term: 'sal' })).toBe(current);
    expect(memberSearchReducer(current, { type: 'searchFailed', term: 'sal' })).toBe(current);
  });
});
