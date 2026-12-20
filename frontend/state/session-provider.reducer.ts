import type { Session, User } from '@supabase/supabase-js';
import type { MeResponse } from '@/shared/contracts/users';
import type { AssistantIdentity, AssistantVoice } from '@/shared/contracts/assistant-identity';
import { DEFAULT_DATE_CALENDAR, type DateCalendar } from '@/shared/date-calendar';

/**
 * The session, the profile it resolves, and the assistant's identity (ADR-0229).
 *
 * The boot wrote the session, the user and the loading flag together; the
 * profile read wrote the admin flag and four profile fields together; the
 * assistant read wrote its name, face and voice together; and clearing wrote the
 * same groups back. The provider only ever renders these values, so each group
 * is one transition.
 */
export interface SessionState {
  session: Session | null;
  user: User | null;
  isLoading: boolean;
  isAdmin: boolean;
  /**
   * The account these profile fields describe, or `null` when they describe
   * nobody. The provider only exposes them where this id is the identity it is
   * painting, so a late answer for the account that just left cannot render.
   */
  profileFor: string | null;
  profileName: string | null;
  profileAvatarUrl: string | null;
  profileUsername: string | null;
  profileBio: string | null;
  /** The member's own presence wording; null until they choose one. */
  profileGender: 'masculine' | 'feminine' | null;
  /** The calendar every surface reads; the shipped default until `/api/me` answers. */
  dateCalendar: DateCalendar;
  /**
   * The account the boot read answered for, or `null` before it answers. The
   * Chats badge waits for this rather than issuing its own mount read (#2393).
   */
  chatUnreadFor: string | null;
  /** The Chats badge from that same boot read; `null` when it carried none. */
  chatUnread: { messages: number; conversations: number } | null;
  /**
   * The account the boot read answered for, or `null` before it answers. The
   * bell's alerts badge waits for this rather than issuing its own mount read
   * (#2627).
   */
  notificationsUnreadFor: string | null;
  /** The bell's alerts badge from that same boot read; `null` when it carried none. */
  notificationsUnread: number | null;
  /** The member's name for their assistant, or null before the read answers. */
  assistantName: string | null;
  /** How the assistant is addressed; the shipped default until the read answers. */
  assistantVoice: AssistantVoice;
  assistantAvatarUrl: string | null;
}

export type SessionAction =
  | { type: 'sessionAbsent' }
  | { type: 'resolved'; session: Session | null }
  | { type: 'loadFailed' }
  | { type: 'profileLoaded'; userId: string; profile: MeResponse }
  | { type: 'profileCleared' }
  | { type: 'dateCalendarChosen'; dateCalendar: DateCalendar }
  | { type: 'assistantLoaded'; identity: AssistantIdentity }
  | { type: 'assistantCleared' };

export function sessionInitialState(): SessionState {
  return {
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
    dateCalendar: DEFAULT_DATE_CALENDAR,
    chatUnreadFor: null,
    chatUnread: null,
    notificationsUnreadFor: null,
    notificationsUnread: null,
    assistantName: null,
    assistantVoice: 'feminine',
    assistantAvatarUrl: null,
  };
}

/** The profile group with nobody behind it, shared by every clear. */
const NO_PROFILE = {
  profileFor: null,
  profileName: null,
  profileAvatarUrl: null,
  profileUsername: null,
  profileBio: null,
  profileGender: null,
} as const;

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  switch (action.type) {
    // No cookie: there is nothing to check, so the boot identity is the answer.
    case 'sessionAbsent':
      return { ...state, isLoading: false };

    case 'resolved': {
      const nextUserId = action.session?.user?.id ?? null;
      // A different account's profile must not wait for the next read to go:
      // the entry the device painted belongs to the identity that just left.
      const accountChanged = state.profileFor !== null && state.profileFor !== nextUserId;
      return {
        ...state,
        session: action.session,
        user: action.session?.user ?? null,
        isLoading: false,
        ...(accountChanged
          ? {
              ...NO_PROFILE,
              isAdmin: false,
              chatUnreadFor: null,
              chatUnread: null,
              notificationsUnreadFor: null,
              notificationsUnread: null,
            }
          : {}),
      };
    }

    // A check that could not answer is not a sign-out, and must stop reporting
    // "still loading"; the session values stay as they were.
    case 'loadFailed':
      return { ...state, isLoading: false };

    // The server's answer, which supersedes the device's last copy.
    case 'profileLoaded':
      // A late answer for an account the session has already left must not
      // repopulate the state or the device copy (#2399, expiry and switches).
      if (state.user?.id !== action.userId) return state;
      return {
        ...state,
        profileFor: action.userId,
        isAdmin: action.profile.isAdmin,
        profileName: action.profile.name ?? null,
        profileAvatarUrl: action.profile.avatarUrl ?? null,
        profileUsername: action.profile.username ?? null,
        profileBio: action.profile.bio ?? null,
        profileGender: action.profile.gender ?? null,
        dateCalendar: action.profile.dateCalendar ?? DEFAULT_DATE_CALENDAR,
        // The badges ride the same answer, so each is marked answered even when
        // the count itself is null — that is what makes the chrome fall back.
        chatUnreadFor: action.userId,
        chatUnread: action.profile.chatUnread ?? null,
        notificationsUnreadFor: action.userId,
        notificationsUnread: action.profile.notificationsUnread ?? null,
      };

    case 'profileCleared':
      return {
        ...state,
        ...NO_PROFILE,
        isAdmin: false,
        dateCalendar: DEFAULT_DATE_CALENDAR,
        chatUnreadFor: null,
        chatUnread: null,
        notificationsUnreadFor: null,
        notificationsUnread: null,
      };

    case 'dateCalendarChosen':
      return { ...state, dateCalendar: action.dateCalendar };

    // The resolved name, not the custom one: every surface paints a string and
    // never branches on whether the member renamed their copy.
    case 'assistantLoaded':
      return {
        ...state,
        assistantName: action.identity.name,
        assistantVoice: action.identity.voice,
        assistantAvatarUrl: action.identity.avatarUrl,
      };

    case 'assistantCleared':
      return {
        ...state,
        assistantName: null,
        assistantVoice: 'feminine',
        assistantAvatarUrl: null,
      };
  }
}
