import { beforeEach, describe, expect, it } from 'vitest';

import {
  clearCachedProfile,
  parseCachedProfile,
  readCachedProfile,
  readCachedProfileRaw,
  writeCachedProfile,
  type CachedProfile,
} from '@/frontend/shared/session-profile-local';

const PROFILE: CachedProfile = {
  name: 'أحمد',
  email: 'ahmad@example.com',
  avatarUrl: 'https://example.com/a.png',
  username: 'ahmad',
  bio: 'كاتب',
  gender: 'masculine',
  dateCalendar: 'gregorian',
};

/** The account's last profile, on this device, before the session answers (#2399). */
describe('the cached session profile', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('round-trips one account’s profile and keeps another account out', () => {
    expect(writeCachedProfile('u-1', PROFILE)).toBe(true);

    expect(readCachedProfile('u-1')).toEqual(PROFILE);
    expect(readCachedProfile('u-2')).toBeNull();
  });

  it('gives useSyncExternalStore a stable raw value', () => {
    writeCachedProfile('u-1', PROFILE);
    const raw = readCachedProfileRaw('u-1');

    expect(raw).not.toBeNull();
    expect(readCachedProfileRaw('u-1')).toBe(raw);
    expect(parseCachedProfile(raw)).toEqual(PROFILE);
  });

  it('falls back to the safe empty fields for a shape it does not know', () => {
    window.localStorage.setItem(
      'royaraqamia:session-profile:v1:u-1',
      JSON.stringify({ name: 42, gender: 'other', dateCalendar: 'lunar' })
    );

    expect(readCachedProfile('u-1')).toEqual({
      name: null,
      email: null,
      avatarUrl: null,
      username: null,
      bio: null,
      gender: null,
      dateCalendar: 'hijri',
    });
  });

  it('answers null for malformed storage', () => {
    window.localStorage.setItem('royaraqamia:session-profile:v1:u-1', '{not json');
    expect(readCachedProfile('u-1')).toBeNull();
    expect(parseCachedProfile('{not json')).toBeNull();
  });

  it('purges one account on sign-out and leaves the other alone', () => {
    writeCachedProfile('u-1', PROFILE);
    writeCachedProfile('u-2', { ...PROFILE, name: 'سارة' });

    clearCachedProfile('u-1');

    expect(readCachedProfile('u-1')).toBeNull();
    expect(readCachedProfile('u-2')?.name).toBe('سارة');
  });

  it('accepts a missing account id, so the sign-out path needs no guard', () => {
    expect(() => clearCachedProfile(null)).not.toThrow();
  });
});
