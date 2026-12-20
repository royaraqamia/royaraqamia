import { describe, expect, it } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import type { MeResponse } from '@/shared/contracts/users';
import {
  sessionInitialState,
  sessionReducer,
  type SessionState,
} from '@/frontend/state/session-provider.reducer';

function session(userId: string): Session {
  return {
    access_token: 'token',
    refresh_token: 'refresh',
    expires_in: 3600,
    token_type: 'bearer',
    user: { id: userId, email: `${userId}@example.com` },
  } as unknown as Session;
}

function profile(patch: Partial<MeResponse> = {}): MeResponse {
  return {
    isAdmin: false,
    name: null,
    email: null,
    avatarUrl: null,
    username: null,
    bio: null,
    gender: null,
    dateCalendar: 'hijri',
    chatUnread: null,
    notificationsUnread: null,
    ...patch,
  };
}

function stateOf(patch: Partial<SessionState> = {}): SessionState {
  return { ...sessionInitialState(), ...patch };
}

describe('sessionInitialState', () => {
  it('starts loading with nobody signed in', () => {
    expect(sessionInitialState()).toEqual({
      session: null,
      user: null,
      isLoading: true,
      isAdmin: false,
      profileFor: null,
      profileName: null,
      profileAvatarUrl: null,
      profileUsername: null,
      profileBio: null,
      profileGender: null,
      dateCalendar: 'hijri',
      chatUnreadFor: null,
      chatUnread: null,
      notificationsUnreadFor: null,
      notificationsUnread: null,
      assistantName: null,
      assistantVoice: 'feminine',
      assistantAvatarUrl: null,
    });
  });
});

describe('resolving the boot', () => {
  it('carries the session and the user in one transition', () => {
    const resolved = sessionReducer(stateOf(), { type: 'resolved', session: session('u-1') });

    expect(resolved.session?.user.id).toBe('u-1');
    expect(resolved.user?.id).toBe('u-1');
    expect(resolved.isLoading).toBe(false);
  });

  it('clears the user when the session is gone', () => {
    const previous = stateOf({
      session: session('u-1'),
      user: session('u-1').user,
      isLoading: true,
    });

    expect(sessionReducer(previous, { type: 'resolved', session: null })).toMatchObject({
      session: null,
      user: null,
      isLoading: false,
    });
  });

  it('stops waiting when no cookie was ever held', () => {
    expect(sessionReducer(stateOf(), { type: 'sessionAbsent' })).toMatchObject({
      isLoading: false,
      session: null,
    });
  });

  it('stops waiting without inventing a sign-out when the check failed', () => {
    const previous = stateOf({ session: session('u-2'), isLoading: true });

    expect(sessionReducer(previous, { type: 'loadFailed' })).toMatchObject({
      isLoading: false,
      session: session('u-2'),
    });
  });
});

describe('the profile read', () => {
  const signedIn = stateOf({ user: session('u-1').user });

  it('lands the admin flag and every profile field together', () => {
    const loaded = sessionReducer(signedIn, {
      type: 'profileLoaded',
      userId: 'u-1',
      profile: profile({
        isAdmin: true,
        name: 'أحمد',
        avatarUrl: 'https://example.com/a.png',
        username: 'ahmad',
        bio: 'كاتب',
      }),
    });

    expect(loaded).toMatchObject({
      profileFor: 'u-1',
      isAdmin: true,
      profileName: 'أحمد',
      profileAvatarUrl: 'https://example.com/a.png',
      profileUsername: 'ahmad',
      profileBio: 'كاتب',
    });
  });

  it('reads the calendar with the profile and publishes a new choice alone', () => {
    const loaded = sessionReducer(signedIn, {
      type: 'profileLoaded',
      userId: 'u-1',
      profile: profile({ dateCalendar: 'gregorian' }),
    });
    expect(loaded.dateCalendar).toBe('gregorian');

    const chosen = sessionReducer(loaded, {
      type: 'dateCalendarChosen',
      dateCalendar: 'hijri',
    });
    expect(chosen.dateCalendar).toBe('hijri');
    expect(chosen.profileName).toBe(loaded.profileName);
  });

  it('carries both chrome badges and marks the boot answer for the account', () => {
    const loaded = sessionReducer(signedIn, {
      type: 'profileLoaded',
      userId: 'u-1',
      profile: profile({
        chatUnread: { messages: 9, conversations: 3 },
        notificationsUnread: 4,
      }),
    });

    expect(loaded).toMatchObject({
      chatUnreadFor: 'u-1',
      chatUnread: { messages: 9, conversations: 3 },
      notificationsUnreadFor: 'u-1',
      notificationsUnread: 4,
    });

    expect(
      sessionReducer(signedIn, {
        type: 'profileLoaded',
        userId: 'u-1',
        profile: profile({ notificationsUnread: null }),
      })
    ).toMatchObject({ notificationsUnreadFor: 'u-1', notificationsUnread: null });
  });

  it('clears the admin flag and the fields when nobody is signed in', () => {
    const previous = stateOf({
      profileFor: 'u-1',
      isAdmin: true,
      profileName: 'أحمد',
      profileAvatarUrl: 'https://example.com/a.png',
      profileUsername: 'ahmad',
      profileBio: 'كاتب',
    });

    expect(sessionReducer(previous, { type: 'profileCleared' })).toMatchObject({
      profileFor: null,
      isAdmin: false,
      profileName: null,
      profileAvatarUrl: null,
      profileUsername: null,
      profileBio: null,
      notificationsUnreadFor: null,
      notificationsUnread: null,
    });
  });

  it('drops the profile when the session resolves to another account', () => {
    const loaded = sessionReducer(signedIn, {
      type: 'profileLoaded',
      userId: 'u-1',
      profile: profile({
        name: 'أحمد',
        chatUnread: { messages: 9, conversations: 3 },
        notificationsUnread: 4,
      }),
    });

    expect(sessionReducer(loaded, { type: 'resolved', session: session('u-2') })).toMatchObject({
      profileFor: null,
      profileName: null,
      chatUnreadFor: null,
      chatUnread: null,
      notificationsUnreadFor: null,
      notificationsUnread: null,
    });
  });

  it('ignores a late answer for an account the session already left', () => {
    const loaded = sessionReducer(signedIn, {
      type: 'profileLoaded',
      userId: 'u-1',
      profile: profile({ name: 'أحمد' }),
    });
    const expired = sessionReducer(loaded, { type: 'resolved', session: null });

    const late = sessionReducer(expired, {
      type: 'profileLoaded',
      userId: 'u-1',
      profile: profile({ name: 'أحمد', isAdmin: true }),
    });

    expect(late).toBe(expired);
  });
});

describe('the assistant identity (ADR-0229)', () => {
  it('writes the resolved name, the voice and the face together', () => {
    const loaded = sessionReducer(stateOf(), {
      type: 'assistantLoaded',
      identity: {
        name: 'حكيم',
        customName: 'حكيم',
        avatarVariant: null,
        avatarUrl: 'https://example.com/assistant.png',
        voice: 'masculine',
        tone: 'default',
        note: null,
        updatedAt: null,
      },
    });

    expect(loaded).toMatchObject({
      assistantName: 'حكيم',
      assistantVoice: 'masculine',
      assistantAvatarUrl: 'https://example.com/assistant.png',
    });
  });

  it('goes back to the deployment defaults when the read answers nothing', () => {
    const previous = stateOf({
      assistantName: 'حكيم',
      assistantVoice: 'masculine',
      assistantAvatarUrl: 'https://example.com/assistant.png',
    });

    expect(sessionReducer(previous, { type: 'assistantCleared' })).toMatchObject({
      assistantName: null,
      assistantVoice: 'feminine',
      assistantAvatarUrl: null,
    });
  });
});
