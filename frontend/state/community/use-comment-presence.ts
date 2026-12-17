'use client';

import {
  COMMENT_TYPING_TIMEOUT_MS,
  COMMENT_TYPING_THROTTLE_MS,
} from '@/shared/contracts/blogpress-constants';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface CommentPresenceHook {
  /** Another signed-in member has text in the comment field right now. */
  typing: boolean;
  noteTyping: () => void;
  stopTyping: () => void;
}

/**
 * Who is writing a comment on one post (ADR 0250).
 *
 * The topic belongs to the post, not the page, so two views of the same post are
 * one conversation. Nothing is persisted: every reader forgets each member on a
 * short window, so a closed tab cannot pin a line on screen for everybody else.
 */
export function useCommentPresence(postId: string, selfId: string | null): CommentPresenceHook {
  const [writers, setWriters] = useState<ReadonlySet<string>>(() => new Set());
  const channelRef = useRef<{
    announce: (state: 'typing' | 'stop') => void;
    leave: () => void;
  } | null>(null);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const lastSentRef = useRef(0);

  useEffect(() => {
    if (!postId || !selfId) return;

    const timers = timersRef.current;
    const forget = (id: string) => {
      const timer = timers.get(id);
      if (timer) clearTimeout(timer);
      timers.delete(id);
    };

    let cancelled = false;
    let handle: { announce: (state: 'typing' | 'stop') => void; leave: () => void } | null = null;

    // The channel and the Realtime transport load only for a signed-in reader
    // on a post: neither belongs in the warmed idle-route chunk.
    void import('@/frontend/api/comment-presence').then(({ joinCommentPresenceChannel }) => {
      if (cancelled) return;
      handle = joinCommentPresenceChannel(postId, selfId, (event) => {
        forget(event.userId);
        if (event.state === 'stop') {
          setWriters((current) => {
            const next = new Set(current);
            next.delete(event.userId);
            return next;
          });
          return;
        }

        setWriters((current) => new Set(current).add(event.userId));
        timers.set(
          event.userId,
          setTimeout(() => {
            timers.delete(event.userId);
            setWriters((current) => {
              const next = new Set(current);
              next.delete(event.userId);
              return next;
            });
          }, COMMENT_TYPING_TIMEOUT_MS)
        );
      });
      channelRef.current = handle;
    });

    setWriters(new Set());

    return () => {
      cancelled = true;
      handle?.leave();
      channelRef.current = null;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      setWriters(new Set());
    };
  }, [postId, selfId]);

  const noteTyping = useCallback(() => {
    const now = Date.now();
    if (now - lastSentRef.current < COMMENT_TYPING_THROTTLE_MS) return;
    lastSentRef.current = now;
    channelRef.current?.announce('typing');
  }, []);

  const stopTyping = useCallback(() => {
    lastSentRef.current = 0;
    channelRef.current?.announce('stop');
  }, []);

  return { typing: writers.size > 0, noteTyping, stopTyping };
}
