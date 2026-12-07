import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  channel: { announce: vi.fn(), leave: vi.fn() },
  onEvent: null as
    null | ((event: { postId: string; userId: string; state: 'typing' | 'stop' }) => void),
}));

vi.mock('@/frontend/api/comment-presence', () => ({
  joinCommentPresenceChannel: (_postId: string, _selfId: string, onEvent: typeof mocks.onEvent) => {
    mocks.onEvent = onEvent;
    return mocks.channel;
  },
}));

import { useCommentPresence } from '@/frontend/state/community/use-comment-presence';

const POST = 'post-1';
const SELF = 'me';
const PEER = 'peer';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.onEvent = null;
});

describe('useCommentPresence', () => {
  it('announces typing once per keystroke window and reports another member', async () => {
    const { result } = renderHook(() => useCommentPresence(POST, SELF));
    await waitFor(() => expect(mocks.onEvent).not.toBeNull());

    act(() => result.current.noteTyping());
    act(() => result.current.noteTyping());
    expect(mocks.channel.announce).toHaveBeenCalledTimes(1);
    expect(mocks.channel.announce).toHaveBeenCalledWith('typing');

    act(() => mocks.onEvent?.({ postId: POST, userId: PEER, state: 'typing' }));
    expect(result.current.typing).toBe(true);

    act(() => mocks.onEvent?.({ postId: POST, userId: PEER, state: 'stop' }));
    expect(result.current.typing).toBe(false);
  });

  it('drops the channel when the field unmounts', async () => {
    const { unmount } = renderHook(() => useCommentPresence(POST, SELF));
    await waitFor(() => expect(mocks.onEvent).not.toBeNull());
    unmount();
    expect(mocks.channel.leave).toHaveBeenCalledTimes(1);
  });
});
