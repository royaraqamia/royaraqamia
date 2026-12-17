import {
  commentPresenceEventOf,
  commentPresenceTopic,
  COMMENT_PRESENCE_EVENT,
} from '@/shared/contracts/blogpress-constants';
import {
  joinBroadcastChannel,
  type BroadcastChannelHandle,
} from '@/frontend/transport/supabase/realtime';
import type { CommentPresenceEvent, CommentPresenceSignal } from '@/shared/contracts/blogpress';

export interface CommentPresenceChannel {
  announce: (state: CommentPresenceSignal) => void;
  leave: () => void;
}

/**
 * One post's comment field, read and written on the same topic (ADR 0250).
 * Realtime admits only signed-in members to `comment-presence:<post id>`, so a
 * guest neither broadcasts nor hears a typing line. Nothing is stored: the
 * payload carries a member id and a state, never a draft.
 */
export function joinCommentPresenceChannel(
  postId: string,
  selfId: string,
  onEvent: (event: CommentPresenceEvent) => void
): CommentPresenceChannel {
  const channel: BroadcastChannelHandle = joinBroadcastChannel({
    topic: commentPresenceTopic(postId),
    handlers: {
      [COMMENT_PRESENCE_EVENT]: (payload) => {
        const event = commentPresenceEventOf(payload, selfId);
        if (event && event.postId === postId) onEvent(event);
      },
    },
  });

  return {
    announce: (state) => channel.send(COMMENT_PRESENCE_EVENT, { postId, userId: selfId, state }),
    leave: channel.leave,
  };
}
