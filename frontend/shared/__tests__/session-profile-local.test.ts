import { beforeEach, describe, expect, it } from 'vitest';

import {
  clearCachedProfile,
  parseCachedProfile,
  readCachedProfileRaw,
  toCachedProfile,
  writeCachedProfile,
  type CachedProfile,
} from '@/frontend/shared/session-profile-local';

const PROFILE: CachedProfile = {
  name: 'أحمد',
  avatarUrl: 'https://example.com/a.png',
  bio: 'كاتب',
};

/** The card this device last painted, before the session answers (#2399). */
describe('the cached session profile', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('round-trips one account’s card and keeps another account out', () => {
    expect(writeCachedProfile('u-1', PROFILE)).toBe(true);

    expect(readCachedProfileRaw('u-1')).not.toBeNull();
    expect(parseCachedProfile(readCachedProfileRaw('u-1'))).toEqual(PROFILE);
    expect(readCachedProfileRaw('u-2')).toBeNull();
  });

  it('gives useSyncExternalStore a stable raw value', () => {
    writeCachedProfile('u-1', PROFILE);
    const raw = readCachedProfileRaw('u-1');

    expect(readCachedProfileRaw('u-1')).toBe(raw);
  });

  it('drops the fields the card does not draw', () => {
    expect(parseCachedProfile(JSON.stringify({ ...PROFILE, isAdmin: true }))).toEqual(PROFILE);

    const answer = { ...PROFILE, email: 'x@example.com', isAdmin: true };
    expect(toCachedProfile(answer)).toEqual(PROFILE);
  });

  it('falls back to the safe empty fields for a shape it does not know', () => {
    window.localStorage.setItem(
      'royaraqamia:session-profile:v1:u-1',
      JSON.stringify({ name: 42, avatarUrl: null })
    );

    expect(parseCachedProfile(readCachedProfileRaw('u-1'))).toEqual({
      name: null,
      avatarUrl: null,
      bio: null,
    });
  });

  it('answers null for malformed storage', () => {
    window.localStorage.setItem('royaraqamia:session-profile:v1:u-1', '{not json');
    expect(parseCachedProfile(readCachedProfileRaw('u-1'))).toBeNull();
    expect(parseCachedProfile('{not json')).toBeNull();
  });

  it('purges one account on sign-out and leaves the other alone', () => {
    writeCachedProfile('u-1', PROFILE);
    writeCachedProfile('u-2', { ...PROFILE, name: 'سارة' });

    clearCachedProfile('u-1');

    expect(readCachedProfileRaw('u-1')).toBeNull();
    expect(parseCachedProfile(readCachedProfileRaw('u-2'))?.name).toBe('سارة');
  });

  it('accepts a missing account id, so the sign-out path needs no guard', () => {
    expect(() => clearCachedProfile(null)).not.toThrow();
  });
});
