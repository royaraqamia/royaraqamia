import { describe, expect, it } from 'vitest';

import {
  COMMENT_TYPING_THROTTLE_MS,
  COMMENT_TYPING_TIMEOUT_MS,
  commentPresenceEventOf,
  commentPresenceTopic,
} from '@/shared/contracts/blogpress';

const POST = '11111111-1111-4111-8111-111111111111';
const MEMBER = '22222222-2222-4222-8222-222222222222';

describe('comment presence', () => {
  it('names the topic after the post, never after the page view', () => {
    expect(commentPresenceTopic(POST)).toBe(`comment-presence:${POST}`);
  });

  it('drops the caller’s own signal and anything malformed', () => {
    expect(
      commentPresenceEventOf({ postId: POST, userId: MEMBER, state: 'typing' }, MEMBER)
    ).toBeNull();
    expect(
      commentPresenceEventOf({ postId: POST, userId: MEMBER, state: 'idle' }, 'other')
    ).toBeNull();
    expect(
      commentPresenceEventOf({ postId: POST, userId: 7, state: 'typing' }, 'other')
    ).toBeNull();
  });

  it('keeps another member’s typing and stop signals', () => {
    expect(
      commentPresenceEventOf({ postId: POST, userId: MEMBER, state: 'typing' }, 'other')
    ).toEqual({
      postId: POST,
      userId: MEMBER,
      state: 'typing',
    });
    expect(
      commentPresenceEventOf({ postId: POST, userId: MEMBER, state: 'stop' }, 'other')
    ).toEqual({
      postId: POST,
      userId: MEMBER,
      state: 'stop',
    });
  });

  it('expires a keystroke faster than it is throttled twice (ADR 0250)', () => {
    expect(COMMENT_TYPING_TIMEOUT_MS).toBeGreaterThan(COMMENT_TYPING_THROTTLE_MS);
  });
});
