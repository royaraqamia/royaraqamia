import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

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

  it('keeps a store-backed empty value as the wait until its read answers', () => {
    expect(
      accountScreen({
        session: signedIn,
        read: { data: [], answered: false, failed: false },
      })
    ).toBe('loading');
    expect(
      accountScreen({
        session: signedIn,
        read: { data: [], answered: true, failed: false },
      })
    ).toBe('empty');
  });

  it('paints a device copy with rows before that read answers', () => {
    expect(
      accountScreen({
        session: signedIn,
        read: { data: rows, answered: false, failed: false },
      })
    ).toBe('rows');
  });
});

/** Comments must not count as a branch in the structural check below. */
function maskComments(source: string): string {
  let out = '';
  let index = 0;
  let quote: string | null = null;

  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];

    if (quote) {
      out += char;
      if (char === '\\') {
        out += next ?? '';
        index += 2;
        continue;
      }
      if (char === quote) quote = null;
      index += 1;
      continue;
    }

    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      out += char;
      index += 1;
      continue;
    }

    if (char === '/' && next === '*') {
      const end = source.indexOf('*/', index + 2);
      const stop = end === -1 ? source.length : end + 2;
      out += source.slice(index, stop).replace(/[^\n]/g, ' ');
      index = stop;
      continue;
    }

    if (char === '/' && next === '/' && source[index - 1] !== ':') {
      const end = source.indexOf('\n', index);
      const stop = end === -1 ? source.length : end;
      out += ' '.repeat(stop - index);
      index = stop;
      continue;
    }

    out += char;
    index += 1;
  }

  return out;
}

const RAW_SESSION_BRANCHES: readonly RegExp[] = [
  /\bsession\.isLoading\b/,
  /\bisSessionLoading\b/,
  /\bsessionLoading\b/,
  /!\s*(?:session\.)?user\b/,
  /\b(?:session\.)?user\s*\?(?!\.)/,
  /\b(?:session\.)?user\s*&&/,
];

function rawSessionGateOffenders(source: string): string[] {
  const code = maskComments(source);
  return RAW_SESSION_BRANCHES.filter((pattern) => pattern.test(code)).map((pattern) => {
    const match = code.match(pattern);
    return match?.[0] ?? String(pattern);
  });
}

describe('the /account list seam is structural (#2619)', () => {
  it('rejects a list that branches on raw session flags outside the seam', () => {
    expect(
      rawSessionGateOffenders(
        'const { user, isLoading } = useSession();\nif (!user && !isLoading) return null;'
      )
    ).toEqual(expect.arrayContaining(['!user']));
    expect(
      rawSessionGateOffenders('const session = useSession();\nsession.isLoading ? null')
    ).toEqual(['session.isLoading']);
  });

  it('keeps every account component on the shared gate', () => {
    const dir = resolve(process.cwd(), 'frontend/ui/account');
    const files = readdirSync(dir).filter((name) => /\.[jt]sx?$/.test(name));
    const offenders = files.flatMap((name) => {
      const code = maskComments(readFileSync(join(dir, name), 'utf8'));
      const hits = rawSessionGateOffenders(code);
      if (/\buseSession\b/.test(code) && /\bisLoading\b/.test(code)) hits.push('isLoading');
      return hits.map((hit) => `${name}: ${hit}`);
    });

    expect(offenders).toEqual([]);
  });
});
