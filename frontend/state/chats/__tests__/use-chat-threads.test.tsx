import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, act } from '@testing-library/react';
import { useEffect } from 'react';
import { IDBFactory } from 'fake-indexeddb';

const api = vi.hoisted(() => ({
  getChatThreads: vi.fn(),
  respondToChat: vi.fn(),
  startDirectChat: vi.fn(),
  subscribeToChatConversationList: vi.fn(() => () => {}),
  subscribeToChatList: vi.fn(
    (_userId: string, _ids: readonly string[], _onChange: () => void) => () => {}
  ),
}));

vi.mock('@/frontend/api/chats', () => ({
  getChatThreads: api.getChatThreads,
  respondToChat: api.respondToChat,
  startDirectChat: api.startDirectChat,
  subscribeToChatConversationList: api.subscribeToChatConversationList,
  subscribeToChatList: api.subscribeToChatList,
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ user: { id: 'u-1' } }),
}));

import { useChatThreads, type ChatThreadsState } from '@/frontend/state/chats/use-chat-threads';
import { publishChatBadge, useChatBadgeFromList } from '@/frontend/state/chats/unread-badge';
import { ChatsLocalStore } from '@/frontend/api/chats/local-store';
import type { ChatConversationSummary } from '@/shared/contracts/chat';

const IDENTITY = 'user:u-1' as const;

function thread(id: string, lastMessageAt: string): ChatConversationSummary {
  return {
    id,
    kind: 'direct',
    status: 'active',
    title: id,
    counterpart: null,
    myStatus: 'active',
    lastMessage: { body: id, senderKind: 'user', createdAt: lastMessageAt, hasAttachments: false },
    unreadCount: 0,
    openActions: 0,
    lastMessageAt,
    createdAt: lastMessageAt,
  };
}

let captured: ChatThreadsState | null = null;
let badge: number | null = null;

function Harness() {
  const state = useChatThreads(true, IDENTITY);
  badge = useChatBadgeFromList('u-1');
  useEffect(() => {
    captured = state;
  });
  return null;
}

async function renderHook() {
  render(<Harness />);
  await waitFor(() => expect(captured).not.toBeNull());
  return captured!;
}

/**
 * A refused write is a sentence on this surface, not an unhandled rejection: the
 * picker's row calls `void onPick(peer)`, so a throw is a click that does
 * nothing at all (the chats #811 regression that made a 500 look like a dead
 * button).
 */
describe('useChatThreads writes', () => {
  beforeEach(() => {
    captured = null;
    // A fresh factory per test: the store registry is keyed by it, so one test's
    // cached list cannot paint in the next (#1033).
    Object.defineProperty(globalThis, 'indexedDB', {
      value: new IDBFactory(),
      configurable: true,
      writable: true,
    });
    api.getChatThreads.mockReset().mockResolvedValue({ threads: [], nextCursor: null });
    api.respondToChat.mockReset();
    api.startDirectChat.mockReset();
    api.subscribeToChatList.mockReset().mockReturnValue(() => {});
  });

  it('opens a thread', async () => {
    api.startDirectChat.mockResolvedValue({ success: true, conversationId: 'c-1' });
    const state = await renderHook();

    await act(async () => {
      await expect(state.start('peer-1')).resolves.toBe('c-1');
    });
  });

  it('answers a failed start with null instead of rejecting', async () => {
    api.startDirectChat.mockRejectedValue(
      new Error('حدث خطأ غير متوقع. الرجاء المحاولة مرة أخرى.')
    );
    const state = await renderHook();

    await act(async () => {
      await expect(state.start('peer-1')).resolves.toBeNull();
    });
  });

  it('accepts a request', async () => {
    api.respondToChat.mockResolvedValue({ success: true });
    const state = await renderHook();

    await act(async () => {
      await expect(state.respond('c-1', 'accept')).resolves.toBeNull();
    });
  });

  it('returns the refusal the call carried', async () => {
    api.respondToChat.mockRejectedValue(new Error('تم تجاوز الحد: بدء المحادثات محدود'));
    const state = await renderHook();

    await act(async () => {
      await expect(state.respond('c-1', 'accept')).resolves.toBe(
        'تم تجاوز الحد: بدء المحادثات محدود'
      );
    });
  });
});

/**
 * The list reads from the device first (#1033): a read is written down before it
 * is painted, so a cold entry, or a phone with no signal, shows the conversations
 * it already knew instead of an empty tab.
 */
describe('useChatThreads cache', () => {
  // The store sweeps anything older than thirty days when the hook opens it, so
  // a planted fixture is dated from now: a fixed date is a test that expires.
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  beforeEach(() => {
    captured = null;
    Object.defineProperty(globalThis, 'indexedDB', {
      value: new IDBFactory(),
      configurable: true,
      writable: true,
    });
    api.respondToChat.mockReset();
    api.startDirectChat.mockReset();
    api.subscribeToChatList.mockReset().mockReturnValue(() => {});
    window.localStorage.clear();
  });

  it('paints the cached list when the read fails', async () => {
    api.getChatThreads.mockReset().mockResolvedValue({
      threads: [thread('c-1', minutesAgo(5))],
      nextCursor: null,
    });
    const first = render(<Harness />);
    await waitFor(() => expect(captured?.threads).toHaveLength(1));
    first.unmount();

    // The snapshot is the first frame's copy; the store is the durable one, so
    // this test drops the first and proves the second.
    window.localStorage.clear();
    captured = null;
    api.getChatThreads.mockRejectedValue(new Error('تعذّر الاتصال بالخادم'));

    const second = render(<Harness />);
    await waitFor(() => expect(captured?.threads).toHaveLength(1));

    expect(captured!.threads[0]?.id).toBe('c-1');
    expect(captured!.painted).toBe(true);
    expect(captured!.answered).toBe(true);
    expect(captured!.error).toBeTruthy();
    second.unmount();
  });

  it('falls back to the network read when the Local Store cannot open', async () => {
    api.getChatThreads.mockReset().mockResolvedValue({
      threads: [thread('c-1', minutesAgo(5))],
      nextCursor: null,
    });
    const open = vi.spyOn(ChatsLocalStore, 'open').mockRejectedValue(new Error('blocked'));
    try {
      render(<Harness />);
      await waitFor(() => expect(captured?.threads).toHaveLength(1));
      expect(captured?.answered).toBe(true);
      expect(api.getChatThreads).toHaveBeenCalled();
    } finally {
      open.mockRestore();
    }
  });

  it('keeps the list in the device store, newest first', async () => {
    const older = thread('c-old', '2026-10-01T10:00:00.000Z');
    const newer = thread('c-new', '2026-11-01T10:00:00.000Z');
    api.getChatThreads.mockReset().mockResolvedValue({ threads: [older, newer], nextCursor: null });

    render(<Harness />);
    await waitFor(() => expect(captured?.threads).toHaveLength(2));

    const store = await ChatsLocalStore.open(IDENTITY);
    const cached = await store.getThreads();
    store.close();

    expect(cached.map((row) => row.id)).toEqual(['c-new', 'c-old']);
  });
});

/**
 * The list's own subscription (#2262): it names the conversations it holds, it
 * reads once per burst, and it is the bar's badge while it is on screen.
 */
describe('useChatThreads realtime (#2262)', () => {
  beforeEach(() => {
    captured = null;
    badge = null;
    publishChatBadge(null, null);
    Object.defineProperty(globalThis, 'indexedDB', {
      value: new IDBFactory(),
      configurable: true,
      writable: true,
    });
    api.getChatThreads.mockReset().mockResolvedValue({ threads: [], nextCursor: null });
    api.subscribeToChatList.mockReset().mockReturnValue(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * The mount's own read belongs to the baseline, not to the delta (#2476).
   * Waiting on the subscription alone returns while the store's answer is still
   * in flight: on a loaded runner that read lands after the snapshot, so the
   * event's read is counted as two.
   */
  async function settledRead() {
    await waitFor(() => expect(api.getChatThreads).toHaveBeenCalled());
    // Painted means `refresh` finished: the read is written to the store before
    // it is dispatched, so a row on screen is the whole chain's end.
    await waitFor(() => expect(captured?.threads.length).toBeGreaterThan(0));
    return api.getChatThreads.mock.calls.length;
  }

  it('names the conversations the list holds, sorted, in one binding', async () => {
    api.getChatThreads.mockResolvedValue({
      threads: [
        thread('c-2', '2026-12-08T10:00:00.000Z'),
        thread('c-1', '2026-12-08T09:00:00.000Z'),
      ],
      nextCursor: null,
    });

    await renderHook();
    await waitFor(() => expect(api.getChatThreads).toHaveBeenCalled());
    await waitFor(() =>
      expect(api.subscribeToChatList).toHaveBeenCalledWith(
        'u-1',
        ['c-1', 'c-2'],
        expect.any(Function)
      )
    );
  });

  it('reads once for a burst of ten inserts', async () => {
    api.getChatThreads.mockResolvedValue({
      threads: [thread('c-1', '2026-12-08T10:00:00.000Z')],
      nextCursor: null,
    });

    await renderHook();
    await waitFor(() => expect(api.subscribeToChatList).toHaveBeenCalled());
    const before = await settledRead();

    const onChange = api.subscribeToChatList.mock.calls.at(-1)![2] as () => void;

    vi.useFakeTimers();
    act(() => {
      for (let hint = 0; hint < 10; hint += 1) onChange();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(api.getChatThreads.mock.calls.length).toBe(before + 1);
  });

  it('reads once more when the tab comes back, which bounds the filtered binding', async () => {
    api.getChatThreads.mockResolvedValue({
      threads: [thread('c-1', '2026-12-08T10:00:00.000Z')],
      nextCursor: null,
    });

    await renderHook();
    // The store opens asynchronously and its own first read lands after the
    // subscription exists: wait for the row it paints, or that read is counted
    // as the focus's and this test answers two (#2404 CI flake).
    await waitFor(() => expect(captured?.threads).toHaveLength(1));
    await waitFor(() => expect(api.subscribeToChatList).toHaveBeenCalled());
    const readsBefore = await settledRead();

    vi.useFakeTimers();
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(api.getChatThreads.mock.calls.length).toBe(readsBefore + 1);
  });

  it('publishes the conversations that need the member for the bar', async () => {
    api.getChatThreads.mockResolvedValue({
      threads: [
        { ...thread('c-1', '2026-12-08T10:00:00.000Z'), unreadCount: 3 },
        thread('c-2', '2026-12-08T09:00:00.000Z'),
        { ...thread('c-3', '2026-12-08T08:00:00.000Z'), unreadCount: 1 },
      ],
      nextCursor: null,
    });

    await renderHook();

    // Two conversations with unread, not the four messages they hold.
    await waitFor(() => expect(badge).toBe(2));
  });
});
