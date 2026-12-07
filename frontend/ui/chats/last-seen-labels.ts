import type { AssistantVoice } from '@/shared/contracts/assistant-identity';
import type { MemberGender } from '@/shared/contracts/users';
import { CHAT_THREAD_COPY } from './chat-thread-copy';

/**
 * The header's words, passed to the line rather than read by it, so the site's
 * reference component remains the one that renders every key its copy source
 * declares (checked by `npm run check:parity`). One sentence, one file.
 */
export interface LastSeenLabels {
  onlineNow: string;
  onlineNowMasculine: string;
  onlineNowFeminine: string;
  assistantOnline: string;
  lastSeenToday: string;
  lastSeenYesterday: string;
  lastSeenOn: string;
}

export const LAST_SEEN_LABELS: LastSeenLabels = {
  onlineNow: CHAT_THREAD_COPY.onlineNow,
  onlineNowMasculine: CHAT_THREAD_COPY.onlineNowMasculine,
  onlineNowFeminine: CHAT_THREAD_COPY.onlineNowFeminine,
  assistantOnline: CHAT_THREAD_COPY.assistantOnline,
  lastSeenToday: CHAT_THREAD_COPY.lastSeenToday,
  lastSeenYesterday: CHAT_THREAD_COPY.lastSeenYesterday,
  lastSeenOn: CHAT_THREAD_COPY.lastSeenOn,
};

/**
 * The same labels with the assistant line agreeing with its voice (ADR-0229).
 * «متصلة الآن» is a fact about the assistant, so a masculine copy reads «متصل
 * الآن»; every other line is about a member and is untouched.
 */
export function assistantOnlineLabels(voice: AssistantVoice): LastSeenLabels {
  if (voice !== 'masculine') return LAST_SEEN_LABELS;
  return { ...LAST_SEEN_LABELS, assistantOnline: CHAT_THREAD_COPY.assistantOnlineMasculine };
}

/**
 * A member's own line picks the wording they chose for themselves. A member
 * who has not chosen one keeps the neutral sentence every surface already had.
 */
export function onlineNowFor(labels: LastSeenLabels, gender?: MemberGender | null): string {
  if (gender === 'feminine') return labels.onlineNowFeminine;
  if (gender === 'masculine') return labels.onlineNowMasculine;
  return labels.onlineNow;
}
