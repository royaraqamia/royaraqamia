import { beforeEach, describe, expect, it } from 'vitest';

import {
  clearCachedProfile,
  parseCachedProfile,
  patchCachedProfile,
  readCachedProfileRaw,
  toCachedProfile,
  writeCachedAssistantIdentity,
  writeCachedProfile,
  type CachedProfile,
} from '@/frontend/shared/session-profile-local';

const PROFILE: CachedProfile = {
  name: 'أحمد',
  avatarUrl: 'https://example.com/a.png',
  bio: 'كاتب',
  email: 'ahmad@example.com',
  username: 'ahmad',
  gender: 'masculine',
  dateCalendar: 'gregorian',
  isAdmin: true,
  assistantName: 'حكيم',
  assistantVoice: 'masculine',
  assistantAvatarUrl: null,
};

/** The card this device last painted, before the session answers (#2399). */
describe('the cached session profile', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('round-trips one account’s profile and keeps another account out', () => {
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

  it('keeps every field of the /api/me answer and the cached assistant identity', () => {
    const previous = PROFILE;
    const answer = {
      name: 'أحمد',
      avatarUrl: null,
      bio: 'كاتب',
      email: 'ahmad@example.com',
      username: 'ahmad2',
      gender: 'masculine' as const,
      dateCalendar: 'gregorian' as const,
      isAdmin: true,
    };

    expect(toCachedProfile(answer, previous)).toEqual({
      ...PROFILE,
      username: 'ahmad2',
      avatarUrl: null,
    });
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
      email: null,
      username: null,
      gender: null,
      dateCalendar: 'hijri',
      isAdmin: false,
      assistantName: null,
      assistantVoice: 'feminine',
      assistantAvatarUrl: null,
    });
  });

  it('answers null for malformed storage', () => {
    window.localStorage.setItem('royaraqamia:session-profile:v1:u-1', '{not json');
    expect(parseCachedProfile(readCachedProfileRaw('u-1'))).toBeNull();
    expect(parseCachedProfile('{not json')).toBeNull();
  });

  it('updates the assistant identity inside the entry without dropping the profile', () => {
    writeCachedProfile('u-1', PROFILE);

    writeCachedAssistantIdentity('u-1', {
      name: 'نور',
      voice: 'feminine',
      avatarUrl: 'https://example.com/n.png',
    });

    expect(parseCachedProfile(readCachedProfileRaw('u-1'))).toEqual({
      ...PROFILE,
      assistantName: 'نور',
      assistantVoice: 'feminine',
      assistantAvatarUrl: 'https://example.com/n.png',
    });
  });

  it('patches one accepted field without rewriting the rest', () => {
    writeCachedProfile('u-1', PROFILE);

    patchCachedProfile('u-1', { dateCalendar: 'hijri' });

    expect(parseCachedProfile(readCachedProfileRaw('u-1'))?.dateCalendar).toBe('hijri');
    expect(parseCachedProfile(readCachedProfileRaw('u-1'))?.email).toBe('ahmad@example.com');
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
