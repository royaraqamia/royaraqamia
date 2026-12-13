import { describe, expect, it } from 'vitest';

import {
  accountGate,
  accountScreen,
  type AccountScreenInput,
} from '@/frontend/state/account-screen';

const signedIn: AccountScreenInput['session'] = { isLoading: false, userId: 'user-1' };
const unresolved: AccountScreenInput['session'] = { isLoading: true, userId: null };
const guest: AccountScreenInput['session'] = { isLoading: false, userId: null };

const rows = ['n-1', 'n-2'];

describe('accountGate', () => {
  it('names the session wait, the visitor and the member apart', () => {
    expect(accountGate(unresolved)).toBe('loading');
    expect(accountGate(guest)).toBe('guest');
    expect(accountGate(signedIn)).toBe('member');
  });
});

/**
 * The issue's measured timeline (#2139), as a table: the panel may not say
 * "sign in" while the session is out, and may not say "nothing here" before the
 * read that could fill it answers.
 */
describe('accountScreen', () => {
  it('waits on a cold open instead of calling a resolving member a guest', () => {
    expect(accountScreen({ session: unresolved, read: { data: null, failed: false } })).toBe(
      'loading'
    );
  });

  it('keeps the wait while the read is out for a resolved member', () => {
    expect(accountScreen({ session: signedIn, read: { data: null, failed: false } })).toBe(
      'loading'
    );
  });

  it('calls nobody a guest until the session has resolved', () => {
    // The member's own row is what a device copy means; the copy is painted.
    expect(accountScreen({ session: unresolved, read: { data: rows, failed: false } })).toBe(
      'rows'
    );
  });

  it('prompts a resolved visitor', () => {
    expect(accountScreen({ session: guest, read: { data: null, failed: false } })).toBe('guest');
  });

  it('does not paint a previous account for a resolved visitor', () => {
    expect(accountScreen({ session: guest, read: { data: rows, failed: false } })).toBe('guest');
  });

  it('says empty only after an answer of zero rows', () => {
    expect(accountScreen({ session: signedIn, read: { data: [], failed: false } })).toBe('empty');
  });

  it('paints the rows an answer carried', () => {
    expect(accountScreen({ session: signedIn, read: { data: rows, failed: false } })).toBe('rows');
  });

  it('draws the failure face only when there is nothing to paint', () => {
    expect(accountScreen({ session: signedIn, read: { data: null, failed: true } })).toBe('failed');
    expect(accountScreen({ session: signedIn, read: { data: rows, failed: true } })).toBe('rows');
  });

  it('never turns a failure into the empty sentence while the session is out', () => {
    expect(accountScreen({ session: unresolved, read: { data: null, failed: true } })).toBe(
      'failed'
    );
  });
});
