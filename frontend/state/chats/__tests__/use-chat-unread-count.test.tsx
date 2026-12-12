import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, act } from '@testing-library/react';
import { useEffect } from 'react';

const mocks = vi.hoisted(() => ({
  totals: vi.fn(),
  subscribe: vi.fn((_options: unknown) => () => {}),
  onChange: vi.fn(),
  session: {
    value: {
      chatUnread: null as { messages: number; conversations: number } | null,
      chatUnreadFor: null as string | null,
    },
  },
}));

vi.mock('@/frontend/api/chat-badge', () => ({ getChatUnreadTotals: mocks.totals }));
vi.mock('@/frontend/transport/supabase/realtime', () => ({
  subscribeToPostgresChanges: mocks.subscribe,
}));
vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => mocks.session.value,
}));

import {
  resetChatBadgeBoot,
  useChatUnreadConversations,
} from '@/frontend/state/chats/use-chat-unread-count';
import { publishChatBadge } from '@/frontend/state/chats/unread-badge';

let seen = 0;

function Harness({ enabled }: { enabled: boolean }) {
  const count = useChatUnreadConversations(enabled, enabled ? 'u-1' : null);
  useEffect(() => {
    seen = count;
  }, [count]);
  return null;
}

/** The boot read answered for this member, carrying a count (#2393). */
function bootAnswered(conversations = 3) {
  mocks.session.value = {
    chatUnread: { messages: 9, conversations },
    chatUnreadFor: 'u-1',
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  // The published badge is module state: a list a previous test mounted must
  // not be the number this one reads (#2262).
  publishChatBadge(null, null);
  // The boot answer is page state, and every test is a new page (#2393).
  resetChatBadgeBoot();
  seen = 0;
  bootAnswered();
  mocks.totals.mockResolvedValue({ messages: 9, conversations: 3 });
  mocks.subscribe.mockImplementation(() => {
    const handlers = {
      onInsert: mocks.onChange,
      onUpdate: mocks.onChange,
      onDelete: mocks.onChange,
    };
    return () => void handlers;
  });
});

describe('useChatUnreadConversations', () => {
  it('paints the boot read’s count and issues no aggregate of its own', async () => {
    render(<Harness enabled />);
    await waitFor(() => expect(seen).toBe(3));

    expect(mocks.totals).not.toHaveBeenCalled();
    expect(mocks.subscribe).toHaveBeenCalledTimes(2);
  });

  it('badges conversations, not the message sum in the same answer', async () => {
    render(<Harness enabled />);
    await waitFor(() => expect(seen).toBe(3));
    expect(seen).not.toBe(9);
  });

  it('refreshes only when a chat row actually changes', async () => {
    render(<Harness enabled />);
    await waitFor(() => expect(seen).toBe(3));

    const messages = mocks.subscribe.mock.calls[0]![0] as {
      handlers: { onInsert: () => void };
    };
    await act(async () => {
      messages.handlers.onInsert();
    });

    await waitFor(() => expect(mocks.totals).toHaveBeenCalledTimes(1));
  });

  it('reads its own aggregate when the boot carried no count', async () => {
    mocks.session.value = { chatUnread: null, chatUnreadFor: 'u-1' };

    render(<Harness enabled />);
    await waitFor(() => expect(seen).toBe(3));

    expect(mocks.totals).toHaveBeenCalledTimes(1);
  });

  it('keeps a failed aggregate off the badge rather than claiming zero', async () => {
    mocks.session.value = { chatUnread: null, chatUnreadFor: 'u-1' };
    mocks.totals.mockRejectedValueOnce(new Error('offline'));

    render(<Harness enabled />);
    await waitFor(() => expect(mocks.totals).toHaveBeenCalledTimes(1));

    expect(seen).toBe(0);
  });

  it('re-reads on a remount after the page’s first answer (#2393)', async () => {
    const first = render(<Harness enabled />);
    await waitFor(() => expect(seen).toBe(3));
    expect(mocks.totals).not.toHaveBeenCalled();

    first.unmount();
    render(<Harness enabled />);
    await waitFor(() => expect(mocks.totals).toHaveBeenCalledTimes(1));
  });

  it('takes the mounted list’s number and opens no channel of its own (#2262)', async () => {
    act(() => publishChatBadge('u-1', 4));

    render(<Harness enabled />);
    await waitFor(() => expect(seen).toBe(4));

    expect(mocks.totals).not.toHaveBeenCalled();
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });

  it('falls back to its own aggregate when the list unmounts (#2262)', async () => {
    act(() => publishChatBadge('u-1', 4));
    render(<Harness enabled />);
    await waitFor(() => expect(seen).toBe(4));

    act(() => publishChatBadge('u-1', null));
    await waitFor(() => expect(seen).toBe(3));

    expect(mocks.totals).toHaveBeenCalledTimes(1);
    expect(mocks.subscribe).toHaveBeenCalledTimes(2);
  });

  it('does nothing for a guest', async () => {
    render(<Harness enabled={false} />);
    await waitFor(() => expect(seen).toBe(0));

    expect(mocks.totals).not.toHaveBeenCalled();
    expect(mocks.subscribe).not.toHaveBeenCalled();
  });
});
