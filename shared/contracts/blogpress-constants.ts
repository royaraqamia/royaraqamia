/** The blogpress contract's values, apart from its schemas. */

import type { CommentPresenceEvent } from './blogpress';

/** The Realtime topic and payload of a post's comment field (ADR 0250). */
export const COMMENT_PRESENCE_TOPIC_PREFIX = 'comment-presence:';

export const COMMENT_PRESENCE_EVENT = 'presence';

export function commentPresenceTopic(postId: string): string {
  return `${COMMENT_PRESENCE_TOPIC_PREFIX}${postId}`;
}

/** Drop the caller's own and malformed signals before they reach the indicator. */
export function commentPresenceEventOf(
  payload: Record<string, unknown>,
  selfId: string
): CommentPresenceEvent | null {
  const { postId, userId, state } = payload;
  if (
    typeof postId !== 'string' ||
    typeof userId !== 'string' ||
    userId === selfId ||
    (state !== 'typing' && state !== 'stop')
  ) {
    return null;
  }
  return { postId, userId, state };
}

/** A keystroke is announced at once, then at most once per window. */
export const COMMENT_TYPING_THROTTLE_MS = 4_000;

/** A tab that closes mid-sentence cannot leave an indicator pinned on screen. */
export const COMMENT_TYPING_TIMEOUT_MS = 5_000;
