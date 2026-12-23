import 'fake-indexeddb/auto';
import { Blob as NodeBlob } from 'node:buffer';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, act } from '@testing-library/react';
import { useEffect, useRef } from 'react';
import { IDBFactory } from 'fake-indexeddb';

const api = vi.hoisted(() => ({
  deleteChatMessage: vi.fn(),
  editChatMessage: vi.fn(),
  getChatAttachmentQuota: vi.fn(),
  getChatAttachmentUrl: vi.fn(),
  getChatAttachmentUrls: vi.fn(),
  getChatMessages: vi.fn(),
  getChatThread: vi.fn(),
  inviteChatMembers: vi.fn(),
  markChatRead: vi.fn(),
  requestChatThread: vi.fn(),
  respondToChat: vi.fn(),
  sendChatMessage: vi.fn(),
  subscribeToChatConversation: vi.fn(() => () => {}),
  subscribeToChatRoster: vi.fn(),
  subscribeToChatThread: vi.fn(),
  unblockChatUser: vi.fn(),
  withdrawChatRequest: vi.fn(),
}));

const attachments = vi.hoisted(() => ({
  removeChatAttachmentObjects: vi.fn(),
  uploadChatAttachment: vi.fn(),
}));

const grantsApi = vi.hoisted(() => ({
  getAgentToolGrants: vi.fn(),
  grantAgentTool: vi.fn(),
}));

vi.mock('@/frontend/api/agent-tool-grants', () => ({
  getAgentToolGrants: grantsApi.getAgentToolGrants,
  grantAgentTool: grantsApi.grantAgentTool,
}));

vi.mock('@/frontend/api/chats', () => ({
  deleteChatMessage: api.deleteChatMessage,
  editChatMessage: api.editChatMessage,
  getChatAttachmentQuota: api.getChatAttachmentQuota,
  getChatAttachmentUrl: api.getChatAttachmentUrl,
  getChatAttachmentUrls: api.getChatAttachmentUrls,
  getChatMessages: api.getChatMessages,
  getChatThread: api.getChatThread,
  inviteChatMembers: api.inviteChatMembers,
  markChatRead: api.markChatRead,
  requestChatThread: api.requestChatThread,
  respondToChat: api.respondToChat,
  sendChatMessage: api.sendChatMessage,
  subscribeToChatConversation: api.subscribeToChatConversation,
  subscribeToChatRoster: api.subscribeToChatRoster,
  subscribeToChatThread: api.subscribeToChatThread,
  unblockChatUser: api.unblockChatUser,
  withdrawChatRequest: api.withdrawChatRequest,
}));

vi.mock('@/frontend/transport/supabase/chat-attachments', () => ({
  removeChatAttachmentObjects: attachments.removeChatAttachmentObjects,
  uploadChatAttachment: attachments.uploadChatAttachment,
}));

vi.mock('@/frontend/state/use-local-identity', () => ({
  useLocalIdentity: () => ({
    identity: 'user:u-1',
    sessionUserId: 'u-1',
    isLoading: false,
    isUnconfirmed: false,
  }),
}));

import {
  CHAT_THREAD_SNAPSHOT_ROUTE,
  useChatThread,
  type ChatThreadSnapshot,
  type ChatThreadState,
} from '@/frontend/state/chats/use-chat-thread';
import { ChatsLocalStore } from '@/frontend/api/chats/local-store';
import { generatedMediaKey } from '@/frontend/api/chats/media-cache';
import { attachmentMediaSession } from '@/frontend/api/chats/attachment-media-session';
import { writeSnapshot } from '@/frontend/shared/local-store/snapshot';
import { ApiError } from '@/frontend/transport/http';
import type { ChatMessage, ChatThread } from '@/shared/contracts/chat';

// A fresh factory per test: the store registry is keyed by it, so one test's
// cached thread cannot paint in the next (#1033).
beforeEach(() => {
  attachmentMediaSession('user:u-1').clear();
  Object.defineProperty(globalThis, 'indexedDB', {
    value: new IDBFactory(),
    configurable: true,
    writable: true,
  });
  grantsApi.getAgentToolGrants.mockReset().mockResolvedValue({
    success: true,
    grants: [],
    grantable: [],
  });
  grantsApi.grantAgentTool.mockReset();
});

let captured: ChatThreadState | null = null;

function Harness() {
  const state = useChatThread('c-1');
  useEffect(() => {
    captured = state;
  });
  return null;
}

async function renderThread() {
  render(<Harness />);
  await waitFor(() => expect(captured?.isLoading).toBe(false));
  return captured!;
}

/**
 * The first frame (#1033): the last thread an identity painted is read from
 * `localStorage` during render. Both the store's own read and the network are
 * made to hang below, so a painted thread can only have come from the snapshot.
 */
describe('useChatThread first frame', () => {
  const thread = {
    id: 'c-1',
    kind: 'agent',
    status: 'active',
    title: 'نور',
    counterpart: null,
    myStatus: 'active',
    lastMessage: null,
    unreadCount: 0,
    openActions: 0,
    lastMessageAt: null,
    createdAt: '2026-11-01T09:00:00.000Z',
    participants: [],
    me: null,
    blockedByMe: false,
    canWrite: true,
    attachmentQuota: {
      fileBytes: 1_000,
      today: { usedBytes: 0, limitBytes: 10_000 },
      total: { usedBytes: 0, limitBytes: 100_000 },
      project: { usedBytes: 0, limitBytes: 500_000 },
    },
  } as unknown as ChatThread;
  const message = {
    id: 'm-1',
    conversationId: 'c-1',
    senderId: null,
    senderKind: 'agent',
    body: 'أهلاً',
    replyToId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-11-01T10:00:00.000Z',
    clientId: null,
    attachments: [],
  } as unknown as ChatMessage;
  const snapshot: ChatThreadSnapshot = {
    conversationId: 'c-1',
    thread,
    messages: [message],
    actions: [],
    cursor: null,
  };

  function SnapshotHarness({ id }: { id: string }) {
    const state = useChatThread(id);
    useEffect(() => {
      captured = state;
    });
    return null;
  }

  beforeEach(() => {
    captured = null;
    Object.defineProperty(globalThis, 'indexedDB', {
      value: new IDBFactory(),
      configurable: true,
      writable: true,
    });
    api.getChatThread.mockReset().mockReturnValue(new Promise(() => {}));
    api.getChatMessages.mockReset().mockReturnValue(new Promise(() => {}));
    api.subscribeToChatThread.mockReset().mockReturnValue(() => {});
    api.subscribeToChatRoster.mockReset().mockReturnValue(() => {});
    api.markChatRead.mockReset().mockResolvedValue(undefined);
    writeSnapshot('user:u-1', CHAT_THREAD_SNAPSHOT_ROUTE, snapshot);
  });

  it('paints the last thread before the store or the network answers', async () => {
    render(<SnapshotHarness id="c-1" />);
    await waitFor(() => expect(captured).not.toBeNull());

    expect(captured!.isLoading).toBe(false);
    expect(captured!.thread?.id).toBe('c-1');
    expect(captured!.messages.map((row) => row.id)).toEqual(['m-1']);
  });

  it('never paints one conversation for another', async () => {
    render(<SnapshotHarness id="c-2" />);
    await waitFor(() => expect(captured).not.toBeNull());

    expect(captured!.thread).toBeNull();
    expect(captured!.isLoading).toBe(true);
  });

  it('lets a real "gone" answer win over the remembered thread', async () => {
    api.getChatThread.mockReset().mockResolvedValue(null);
    api.getChatMessages.mockReset().mockResolvedValue({ messages: [], nextCursor: null });

    render(<SnapshotHarness id="c-1" />);
    // The snapshot paints first, so `isLoading` is already false; wait for the
    // read's own answer to replace it.
    await waitFor(() => expect(captured?.thread).toBeNull());

    expect(captured!.messages).toHaveLength(0);
  });
});

/**
 * `request` throws for every non-2xx, so a write helper that awaits it without a
 * catch is an unhandled rejection with nothing on screen (#844). The three
 * writes the composer and the message row call answer `false`/a sentence, and
 * the caller decides what to keep — the draft, the editor, the dialog.
 */
describe('useChatThread refused writes', () => {
  beforeEach(() => {
    captured = null;
    api.deleteChatMessage.mockReset();
    api.editChatMessage.mockReset();
    api.getChatMessages.mockReset().mockResolvedValue({ messages: [], nextCursor: null });
    api.getChatThread.mockReset().mockResolvedValue(null);
    api.inviteChatMembers.mockReset();
    api.markChatRead.mockReset().mockResolvedValue(undefined);
    api.requestChatThread.mockReset();
    api.respondToChat.mockReset();
    api.sendChatMessage.mockReset();
    api.subscribeToChatRoster.mockReset().mockReturnValue(() => {});
    api.subscribeToChatThread.mockReset().mockReturnValue(() => {});
    api.unblockChatUser.mockReset();
    api.withdrawChatRequest.mockReset();
    attachments.removeChatAttachmentObjects.mockReset().mockResolvedValue(undefined);
    attachments.uploadChatAttachment.mockReset();
  });

  it('queues a line instead of rejecting it, and lets the outbox carry the refusal', async () => {
    // A member who writes while the server refuses keeps the line: the queue
    // owns the failure from here (#1033), and the bubble says which state it is
    // in. Nothing is thrown back at the composer.
    api.sendChatMessage.mockRejectedValue(new Error('حظرك هذا العضو، لا يمكن إرسال رسائل بينكما'));
    const state = await renderThread();

    let queued = false;
    await act(async () => {
      queued = await state.send('مرحبا');
    });

    expect(queued).toBe(true);
    expect(captured!.messages.some((message) => message.body === 'مرحبا')).toBe(true);
    expect(captured!.error).toBeNull();
  });

  it('answers a rejected edit with the sentence and false', async () => {
    api.editChatMessage.mockRejectedValue(new Error('انتهت مدة التعديل'));
    const state = await renderThread();

    await act(async () => {
      await expect(state.edit('m-1', 'نص')).resolves.toBe(false);
    });

    expect(captured!.error).toBe('انتهت مدة التعديل');
  });

  it('answers a rejected delete with the sentence', async () => {
    api.deleteChatMessage.mockRejectedValue(new Error('تعذّر حذف الرسالة'));
    const state = await renderThread();

    await act(async () => {
      await expect(state.remove('m-1')).resolves.toBe('تعذّر حذف الرسالة');
    });
  });

  it('falls back to an Arabic sentence when the rejection carries none', async () => {
    api.editChatMessage.mockRejectedValue(new Error(''));
    const state = await renderThread();

    await act(async () => {
      await expect(state.edit('m-1', 'نص')).resolves.toBe(false);
    });

    expect(captured!.error).toBe('تعذّر تعديل الرسالة');
  });
});

/**
 * The watermark is what the reader has seen, not what the tab fetched (#816): a
 * hidden tab stamps nothing, and coming back to it is what stamps what arrived
 * while it was away.
 */
describe('useChatThread read watermark', () => {
  const first = { id: 'm-1', createdAt: '2026-11-01T10:00:00.000Z' };
  const second = { id: 'm-2', createdAt: '2026-11-01T10:01:00.000Z' };
  let onChange: (() => void) | null = null;

  function setVisibility(state: 'visible' | 'hidden') {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => state,
    });
  }

  function setMessages(messages: unknown[]) {
    api.getChatMessages.mockResolvedValue({ messages, nextCursor: null });
  }

  beforeEach(() => {
    captured = null;
    onChange = null;
    api.markChatRead.mockReset().mockResolvedValue(undefined);
    api.getChatThread.mockReset().mockResolvedValue({ id: 'c-1' });
    api.subscribeToChatRoster.mockReset().mockReturnValue(() => {});
    api.subscribeToChatThread.mockReset().mockImplementation((_id, change) => {
      onChange = change;
      return () => {};
    });
    setVisibility('visible');
  });

  afterEach(() => {
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('stamps the newest line on open, and does not stamp the same line twice', async () => {
    setMessages([first]);
    await renderThread();
    expect(api.markChatRead).toHaveBeenCalledTimes(1);
    expect(api.markChatRead).toHaveBeenCalledWith('c-1');

    // A roster or thread hint that brings no new line is not a second read.
    await act(async () => {
      onChange?.();
    });
    expect(api.markChatRead).toHaveBeenCalledTimes(1);
  });

  it('stamps nothing from a hidden tab, and stamps on return', async () => {
    setVisibility('hidden');
    setMessages([first]);

    await renderThread();
    expect(api.markChatRead).not.toHaveBeenCalled();

    setVisibility('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(api.markChatRead).toHaveBeenCalledWith('c-1');
  });

  it('holds back a line that arrives while the tab is away, then stamps it on focus', async () => {
    setMessages([first]);
    await renderThread();
    expect(api.markChatRead).toHaveBeenCalledTimes(1);

    setVisibility('hidden');
    setMessages([first, second]);
    await act(async () => {
      onChange?.();
    });
    // The read paints the new line before the return; the watermark follows the
    // paint, not the fetch.
    await waitFor(() => expect(captured?.messages).toHaveLength(2));
    expect(api.markChatRead).toHaveBeenCalledTimes(1);

    setVisibility('visible');
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(api.markChatRead).toHaveBeenCalledTimes(2);
  });
});

/**
 * An invite is a roster write: a group that refused it must say so, and one that
 * accepted it must redraw the roster — the screen derives from the thread.
 */
describe('useChatThread invite', () => {
  beforeEach(() => {
    captured = null;
    api.getChatMessages.mockReset().mockResolvedValue({ messages: [], nextCursor: null });
    api.getChatThread.mockReset().mockResolvedValue(null);
    api.markChatRead.mockReset().mockResolvedValue(undefined);
    api.subscribeToChatRoster.mockReset().mockReturnValue(() => {});
    api.subscribeToChatThread.mockReset().mockReturnValue(() => {});
    api.inviteChatMembers.mockReset();
  });

  it('answers a full group with its sentence', async () => {
    api.inviteChatMembers.mockResolvedValue({
      success: false,
      error: 'بلغت المجموعة الحد الأقصى: 32 عضواً',
    });
    const state = await renderThread();
    const before = api.getChatThread.mock.calls.length;

    await act(async () => {
      await expect(state.invite(['peer-2'])).resolves.toBe('بلغت المجموعة الحد الأقصى: 32 عضواً');
    });

    expect(api.inviteChatMembers).toHaveBeenCalledWith('c-1', ['peer-2']);
    expect(api.getChatThread.mock.calls.length).toBe(before + 1);
  });

  it('answers a rejected invite with the fallback sentence', async () => {
    api.inviteChatMembers.mockRejectedValue(new Error(''));
    const state = await renderThread();

    await act(async () => {
      await expect(state.invite(['peer-2'])).resolves.toBe('تعذّرت دعوة الأعضاء');
    });
  });
});

/**
 * The thread reads from the device first (#1033): its header and the newest
 * lines are drawn from `chats__<identity>` before the network answers, which is
 * what makes a reload with no signal show the conversation instead of a spinner.
 */
describe('useChatThread cache', () => {
  // The store sweeps anything older than thirty days when the hook opens it, so
  // a planted fixture is dated from now: a fixed date is a test that expires.
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  const quota = {
    fileBytes: 1_000,
    today: { usedBytes: 0, limitBytes: 10_000 },
    total: { usedBytes: 0, limitBytes: 100_000 },
    project: { usedBytes: 0, limitBytes: 500_000 },
  };

  const cachedThread: ChatThread = {
    id: 'c-1',
    kind: 'direct',
    status: 'active',
    title: 'سارة',
    counterpart: null,
    myStatus: 'active',
    lastMessage: null,
    unreadCount: 0,
    openActions: 0,
    lastMessageAt: minutesAgo(5),
    createdAt: minutesAgo(65),
    participants: [],
    me: null,
    blockedByMe: false,
    canWrite: true,
    attachmentQuota: quota,
  };

  const cachedMessage: ChatMessage = {
    id: 'm-1',
    conversationId: 'c-1',
    senderId: 'u-2',
    senderKind: 'user',
    body: 'السلام عليكم',
    replyToId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: minutesAgo(5),
    attachments: [],
    replyTo: null,
  };

  beforeEach(() => {
    captured = null;
    api.markChatRead.mockReset().mockResolvedValue(undefined);
    api.subscribeToChatRoster.mockReset().mockReturnValue(() => {});
    api.subscribeToChatThread.mockReset().mockReturnValue(() => {});
  });

  it('paints the cached header and lines when the read fails', async () => {
    const store = await ChatsLocalStore.open('user:u-1');
    await store.saveThread(cachedThread);
    await store.saveMessages('c-1', [cachedMessage], { replace: true });
    store.close();

    api.getChatThread.mockReset().mockRejectedValue(new Error('تعذّر الاتصال بالخادم'));
    api.getChatMessages.mockReset().mockRejectedValue(new Error('تعذّر الاتصال بالخادم'));

    const state = await renderThread();

    expect(state.thread?.id).toBe('c-1');
    expect(state.messages.map((message) => message.id)).toEqual(['m-1']);
  });

  it('writes the answered page down for the next entry', async () => {
    api.getChatThread.mockReset().mockResolvedValue(cachedThread);
    api.getChatMessages
      .mockReset()
      .mockResolvedValue({ messages: [cachedMessage], nextCursor: null });

    await renderThread();

    const store = await ChatsLocalStore.open('user:u-1');
    const [thread, messages] = await Promise.all([
      store.getThread('c-1'),
      store.getMessages('c-1'),
    ]);
    store.close();

    expect(thread?.title).toBe('سارة');
    expect(messages.map((message) => message.id)).toEqual(['m-1']);
  });
});

/**
 * The outbound queue (#1033): a line is written to the device and replayed, so
 * the composer keeps it even when the server cannot take it yet — and the bubble
 * says what the queue is doing with it.
 */
describe('useChatThread queue', () => {
  beforeEach(() => {
    captured = null;
    api.getChatThread.mockReset().mockResolvedValue(null);
    api.getChatMessages.mockReset().mockResolvedValue({ messages: [], nextCursor: null });
    api.markChatRead.mockReset().mockResolvedValue(undefined);
    api.subscribeToChatRoster.mockReset().mockReturnValue(() => {});
    api.subscribeToChatThread.mockReset().mockReturnValue(() => {});
  });

  it('keeps a line the network cannot take, marked as queued', async () => {
    api.sendChatMessage.mockReset().mockRejectedValue(new TypeError('offline'));
    const state = await renderThread();

    let queued = false;
    await act(async () => {
      queued = await state.send('مرحبا');
    });
    expect(queued).toBe(true);

    const line = captured!.messages.find((message) => message.body === 'مرحبا');
    expect(line).toBeDefined();
    await waitFor(() =>
      expect(captured!.pending[line!.clientId!]).toMatchObject({ status: 'queued' })
    );
  });

  it('keeps a file with the line the network cannot take', async () => {
    api.sendChatMessage.mockReset().mockRejectedValue(new TypeError('offline'));
    const state = await renderThread();

    let queued = false;
    await act(async () => {
      queued = await state.send('', [new File(['abc'], 'a.pdf', { type: 'application/pdf' })]);
    });
    expect(queued).toBe(true);

    const line = captured!.messages.find((message) => message.attachments.length > 0);
    expect(line?.attachments[0]).toMatchObject({
      fileName: 'a.pdf',
      mimeType: 'application/pdf',
      byteSize: 3,
    });
    expect(line?.attachments[0]?.id.startsWith('local:')).toBe(true);
    await waitFor(() =>
      expect(captured!.pending[line!.clientId!]).toMatchObject({ status: 'queued' })
    );
  });

  it('queues a pre-uploaded draft file with its local preview and no second upload', async () => {
    api.sendChatMessage.mockReset().mockRejectedValue(new TypeError('offline'));
    attachments.uploadChatAttachment.mockReset();
    const state = await renderThread();
    const file = new File(['abc'], 'photo.png', { type: 'image/png' });
    const uploaded = {
      storagePath: 'c-1/uuid/file.png',
      fileName: 'photo.png',
      mimeType: 'image/png',
      byteSize: 3,
    };

    let queued = false;
    await act(async () => {
      queued = await state.send('', [file], [], new Map([[file, uploaded]]));
    });
    expect(queued).toBe(true);

    const line = captured!.messages.find((message) => message.attachments.length > 0);
    expect(line?.attachments[0]).toMatchObject({
      fileName: 'photo.png',
      mimeType: 'image/png',
      byteSize: 3,
    });
    await waitFor(() => expect(api.sendChatMessage).toHaveBeenCalled());
    expect(api.sendChatMessage.mock.calls[0]?.[1]).toMatchObject({
      clientId: line?.clientId,
      attachments: [uploaded],
    });
    expect(attachments.uploadChatAttachment).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(captured!.pending[line!.clientId!]).toMatchObject({ status: 'queued' })
    );
  });

  it('paints a shared point at once and keeps a failed pin for retry', async () => {
    api.sendChatMessage.mockReset().mockRejectedValueOnce(new TypeError('offline'));
    const state = await renderThread();

    let sent = false;
    await act(async () => {
      sent = await state.sendLocation({ latitude: 33.5, longitude: 36.2, accuracy: 12 });
    });
    expect(sent).toBe(true);

    const local = () => captured!.messages.find((message) => message.location?.latitude === 33.5);
    expect(local()?.id.startsWith('pending-location-')).toBe(true);
    await waitFor(() =>
      expect(captured!.pending[local()!.clientId!]).toMatchObject({ status: 'failed' })
    );

    api.sendChatMessage.mockResolvedValueOnce({
      success: true,
      message: {
        id: 'm-location',
        conversationId: 'c-1',
        senderId: 'u-1',
        senderKind: 'user',
        body: null,
        replyToId: null,
        editedAt: null,
        deletedAt: null,
        createdAt: '2026-12-17T10:00:00.000Z',
        attachments: [],
        location: { latitude: 33.5, longitude: 36.2, accuracy: 12, label: 'دمشق' },
        replyTo: null,
      },
    });
    await act(async () => {
      captured!.retrySend();
    });

    await waitFor(() => expect(captured!.messages.some((m) => m.id === 'm-location')).toBe(true));
    expect(captured!.messages.some((m) => m.id.startsWith('pending-location-'))).toBe(false);
    expect(captured!.pending).toEqual({});
  });

  it('marks a refused line as failed, and retries it on demand', async () => {
    api.sendChatMessage
      .mockReset()
      .mockRejectedValue(new ApiError('حظرك هذا العضو، لا يمكن إرسال رسائل بينكما', 403));
    const state = await renderThread();

    await act(async () => {
      await state.send('مرحبا');
    });

    const line = captured!.messages.find((message) => message.body === 'مرحبا');
    expect(line).toBeDefined();
    await waitFor(() =>
      expect(captured!.pending[line!.clientId!]).toMatchObject({ status: 'failed' })
    );

    // The retry re-arms the intent; this time the server answers with its own row.
    api.sendChatMessage.mockReset().mockResolvedValue({
      success: true,
      message: {
        id: 'm-server',
        conversationId: 'c-1',
        senderId: 'u-1',
        senderKind: 'user',
        body: 'مرحبا',
        replyToId: null,
        editedAt: null,
        deletedAt: null,
        createdAt: '2026-11-01T10:05:00.000Z',
        clientId: line!.clientId,
        attachments: [],
        replyTo: null,
      },
    });

    await act(async () => {
      captured!.retrySend();
    });

    await waitFor(() => expect(captured!.pending).toEqual({}));
    await waitFor(() =>
      expect(captured!.messages.filter((message) => message.body === 'مرحبا')).toHaveLength(1)
    );
    expect(captured!.messages.find((message) => message.body === 'مرحبا')?.id).toBe('m-server');
  });
});

/**
 * The composer's meters are their own read (#2325): the header no longer
 * carries them, so opening a thread pays nothing and only the screen that
 * stages a file asks — once, and again when the server refuses for allowance.
 */
describe('useChatThread quota', () => {
  const quota = {
    fileBytes: 10 * 1024 * 1024,
    today: { usedBytes: 1_024, limitBytes: 50 * 1024 * 1024 },
    total: { usedBytes: 2_048, limitBytes: 100 * 1024 * 1024 },
    project: { usedBytes: 4_096, limitBytes: 500 * 1024 * 1024 },
  };

  beforeEach(() => {
    captured = null;
    api.getChatMessages.mockReset().mockResolvedValue({ messages: [], nextCursor: null });
    api.getChatThread.mockReset().mockResolvedValue(null);
    api.markChatRead.mockReset().mockResolvedValue(undefined);
    api.subscribeToChatRoster.mockReset().mockReturnValue(() => {});
    api.subscribeToChatThread.mockReset().mockReturnValue(() => {});
    api.getChatAttachmentQuota.mockReset().mockResolvedValue(quota);
    api.sendChatMessage.mockReset();
  });

  it("opens a thread without asking for the composer's meters", async () => {
    const state = await renderThread();

    expect(state.quota).toBeNull();
    expect(api.getChatAttachmentQuota).not.toHaveBeenCalled();
  });

  it('reads the meters when the screen that stages a file asks', async () => {
    const state = await renderThread();

    let read: typeof quota | null = null;
    await act(async () => {
      read = await state.loadQuota();
    });

    expect(api.getChatAttachmentQuota).toHaveBeenCalledWith('c-1');
    expect(read).toEqual(quota);
    await waitFor(() => expect(captured!.quota).toEqual(quota));
  });

  it('refreshes the meters when a queued send is refused for the allowance', async () => {
    api.sendChatMessage
      .mockReset()
      .mockRejectedValue(new ApiError('ضاقت مساحة المرفقات اليوم', 402));
    const state = await renderThread();
    const before = api.getChatAttachmentQuota.mock.calls.length;

    await act(async () => {
      await state.send('مرحبا');
    });

    await waitFor(() => expect(api.getChatAttachmentQuota.mock.calls.length).toBe(before + 1));
    await waitFor(() => expect(captured!.quota).toEqual(quota));
  });
});

/**
 * Mount is not activity (#1562): the floating panel stays mounted across closes,
 * so the conversation it holds must connect only while it is on screen.
 */
describe('useChatThread activity', () => {
  const thread: ChatThread = {
    id: 'c-1',
    kind: 'agent',
    status: 'active',
    title: 'نور',
    counterpart: null,
    myStatus: 'active',
    lastMessage: null,
    unreadCount: 0,
    openActions: 0,
    lastMessageAt: null,
    createdAt: '2026-11-01T09:00:00.000Z',
    participants: [],
    me: null,
    blockedByMe: false,
    canWrite: true,
    attachmentQuota: {
      fileBytes: 1_000,
      today: { usedBytes: 0, limitBytes: 10_000 },
      total: { usedBytes: 0, limitBytes: 100_000 },
      project: { usedBytes: 0, limitBytes: 500_000 },
    },
  };

  function Activity({ on }: { on: boolean }) {
    const state = useChatThread('c-1', { active: on });
    useEffect(() => {
      captured = state;
    });
    return null;
  }

  it('reads nothing until it is on screen, then reads once', async () => {
    captured = null;
    api.getChatThread.mockReset().mockResolvedValue(thread);
    api.getChatMessages.mockReset().mockResolvedValue({ messages: [], nextCursor: null });
    api.subscribeToChatThread.mockReset().mockReturnValue(() => {});
    api.subscribeToChatRoster.mockReset().mockReturnValue(() => {});
    api.markChatRead.mockReset().mockResolvedValue(undefined);

    const { rerender } = render(<Activity on={false} />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(api.getChatMessages).not.toHaveBeenCalled();

    rerender(<Activity on />);
    await waitFor(() => expect(api.getChatMessages).toHaveBeenCalled());
    await waitFor(() => expect(captured?.thread?.id).toBe('c-1'));
  });

  it('drops the connection when it leaves the screen', async () => {
    captured = null;
    const unsubscribe = vi.fn();
    api.getChatThread.mockReset().mockResolvedValue(thread);
    api.getChatMessages.mockReset().mockResolvedValue({ messages: [], nextCursor: null });
    api.subscribeToChatThread.mockReset().mockReturnValue(unsubscribe);
    api.subscribeToChatRoster.mockReset().mockReturnValue(() => {});

    const { rerender } = render(<Activity on />);
    await waitFor(() => expect(api.subscribeToChatThread).toHaveBeenCalled());

    rerender(<Activity on={false} />);
    expect(unsubscribe).toHaveBeenCalled();
  });
});

/**
 * The grant is born in the conversation, but the tier is the server's to name
 * (ADR-0180, decision 2): the thread reads the two lists and moves a tool from
 * grantable to granted when its own card asks.
 */
describe('assistant tool grants born in the conversation', () => {
  const thread = {
    id: 'c-1',
    kind: 'agent',
    status: 'active',
    title: 'نور',
    counterpart: null,
    myStatus: 'active',
    lastMessage: null,
    unreadCount: 0,
    openActions: 0,
    lastMessageAt: null,
    createdAt: '2026-11-01T09:00:00.000Z',
    participants: [],
    me: null,
    blockedByMe: false,
    canWrite: true,
    attachmentQuota: {
      fileBytes: 1_000,
      today: { usedBytes: 0, limitBytes: 10_000 },
      total: { usedBytes: 0, limitBytes: 100_000 },
      project: { usedBytes: 0, limitBytes: 500_000 },
    },
  } as unknown as ChatThread;

  beforeEach(() => {
    captured = null;
    api.getChatThread.mockReset().mockResolvedValue(thread);
    api.getChatMessages
      .mockReset()
      .mockResolvedValue({ messages: [], nextCursor: null, actions: [] });
    api.subscribeToChatThread.mockReset().mockReturnValue(() => {});
    api.subscribeToChatRoster.mockReset().mockReturnValue(() => {});
    api.markChatRead.mockReset().mockResolvedValue(undefined);
  });

  it('reads the tier-1 lists for an assistant thread', async () => {
    grantsApi.getAgentToolGrants.mockResolvedValue({
      success: true,
      grantable: [{ toolId: 'record_expense', label: 'تسجيل مصروف' }],
      grants: [],
    });

    await renderThread();

    await waitFor(() => expect(captured?.grantableTools.has('record_expense')).toBe(true));
  });

  it('grants from the card and moves the tool to the granted list', async () => {
    grantsApi.getAgentToolGrants.mockResolvedValue({
      success: true,
      grantable: [{ toolId: 'record_expense', label: 'تسجيل مصروف' }],
      grants: [],
    });
    grantsApi.grantAgentTool.mockResolvedValue({
      success: true,
      grant: {
        id: 'g-1',
        toolId: 'record_expense',
        label: 'تسجيل مصروف',
        grantedAt: '2026-11-01T10:00:00.000Z',
        lastUsedAt: null,
      },
    });

    await renderThread();
    await waitFor(() => expect(captured?.grantableTools.has('record_expense')).toBe(true));

    let refusal: string | null = 'pending';
    await act(async () => {
      refusal = await captured!.grantTool('record_expense');
    });

    expect(grantsApi.grantAgentTool).toHaveBeenCalledWith('record_expense');
    expect(refusal).toBeNull();
    await waitFor(() => expect(captured?.grantedTools.has('record_expense')).toBe(true));
    expect(captured?.grantableTools.has('record_expense')).toBe(false);
  });

  it('keeps the server refusal as the boundary when a tier-2 tool is posted directly', async () => {
    grantsApi.grantAgentTool.mockResolvedValue({
      success: false,
      error: 'هذه الأداة لا يمكن منحها: لا بدّ من تأكيدها في كل مرة.',
    });

    await renderThread();

    let refusal: string | null = null;
    await act(async () => {
      refusal = await captured!.grantTool('publish_post_draft');
    });

    expect(refusal).toBe('هذه الأداة لا يمكن منحها: لا بدّ من تأكيدها في كل مرة.');
    expect(captured?.grantedTools.has('publish_post_draft')).toBe(false);
  });
});

/**
 * What a live hint costs (#2262): a burst is one read, an insert is a delta
 * rather than the page, a receipt is the header rather than the page, and a
 * reader pinned to the newest line sees its first hint at once.
 */
describe('useChatThread realtime reads (#2262)', () => {
  const first = {
    id: 'm-1',
    conversationId: 'c-1',
    senderId: 'peer-1',
    senderKind: 'user',
    body: 'قبل',
    replyToId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-11-01T10:00:00.000Z',
    clientId: null,
    attachments: [],
  } as unknown as ChatMessage;

  const second = {
    ...first,
    id: 'm-2',
    body: 'بعد',
    createdAt: '2026-11-01T10:01:00.000Z',
  } as unknown as ChatMessage;

  let onThreadChange: ((change: 'insert' | 'update' | 'delete') => void) | null = null;
  let onRosterChange: (() => void) | null = null;

  function LiveHarness({ pinned = false }: { pinned?: boolean }) {
    const pinnedRef = useRef(pinned);
    const state = useChatThread('c-1', { pinned: pinnedRef });
    useEffect(() => {
      captured = state;
    });
    return null;
  }

  async function renderLive(pinned = false) {
    render(<LiveHarness pinned={pinned} />);
    await waitFor(() => expect(captured?.isLoading).toBe(false));
    return captured!;
  }

  beforeEach(() => {
    captured = null;
    onThreadChange = null;
    onRosterChange = null;
    Object.defineProperty(globalThis, 'indexedDB', {
      value: new IDBFactory(),
      configurable: true,
      writable: true,
    });
    api.markChatRead.mockReset().mockResolvedValue(undefined);
    api.getChatThread.mockReset().mockResolvedValue(null);
    api.getChatMessages.mockReset().mockResolvedValue({ messages: [first], nextCursor: null });
    api.subscribeToChatThread.mockReset().mockImplementation((_id, change) => {
      onThreadChange = change;
      return () => {};
    });
    api.subscribeToChatRoster.mockReset().mockImplementation((_id, change) => {
      onRosterChange = change;
      return () => {};
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads one delta for a burst of ten inserts', async () => {
    await renderLive();
    const readsBefore = api.getChatMessages.mock.calls.length;
    const threadsBefore = api.getChatThread.mock.calls.length;

    vi.useFakeTimers();
    act(() => {
      for (let hint = 0; hint < 10; hint += 1) onThreadChange?.('insert');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(api.getChatMessages.mock.calls.length).toBe(readsBefore + 1);
    expect(api.getChatMessages).toHaveBeenLastCalledWith('c-1', {
      after: first.createdAt,
    });
    // The header did not move, so it is not read again.
    expect(api.getChatThread.mock.calls.length).toBe(threadsBefore);
  });

  it('merges the delta into the thread it already holds', async () => {
    await renderLive();
    api.getChatMessages.mockResolvedValue({ messages: [second], nextCursor: null });

    vi.useFakeTimers();
    act(() => onThreadChange?.('insert'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(captured!.messages.map((message) => message.id)).toEqual(['m-1', 'm-2']);
  });

  it('reads the page once for a burst of edits', async () => {
    await renderLive();
    const readsBefore = api.getChatMessages.mock.calls.length;

    vi.useFakeTimers();
    act(() => {
      for (let hint = 0; hint < 5; hint += 1) onThreadChange?.('update');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(api.getChatMessages.mock.calls.length).toBe(readsBefore + 1);
    expect(api.getChatMessages).toHaveBeenLastCalledWith('c-1', { withThread: true });
  });

  it('reads the header, not the page, for a receipt', async () => {
    await renderLive();
    const pagesBefore = api.getChatMessages.mock.calls.length;
    const threadsBefore = api.getChatThread.mock.calls.length;

    vi.useFakeTimers();
    act(() => {
      onRosterChange?.();
      onRosterChange?.();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(api.getChatThread.mock.calls.length).toBe(threadsBefore + 1);
    expect(api.getChatMessages.mock.calls.length).toBe(pagesBefore);
  });

  it('reads the first insert at once when the reader is pinned to the bottom', async () => {
    await renderLive(true);
    const readsBefore = api.getChatMessages.mock.calls.length;

    vi.useFakeTimers();
    act(() => onThreadChange?.('insert'));

    // Already read, before the window has elapsed.
    expect(api.getChatMessages.mock.calls.length).toBe(readsBefore + 1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    // The lone hint is the leading read; the window closes with nothing to do.
    expect(api.getChatMessages.mock.calls.length).toBe(readsBefore + 1);
  });

  it('reads the page when a delta fills a whole page', async () => {
    await renderLive();
    const page = Array.from({ length: 30 }, (_, index) => ({
      ...second,
      id: `m-new-${index}`,
      createdAt: `2026-11-01T11:00:${String(index).padStart(2, '0')}.000Z`,
    }));
    api.getChatMessages.mockResolvedValueOnce({ messages: page, nextCursor: null });
    api.getChatMessages.mockResolvedValue({ messages: [], nextCursor: null });
    const readsBefore = api.getChatMessages.mock.calls.length;

    vi.useFakeTimers();
    act(() => onThreadChange?.('insert'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    // The delta, then the page it could not be trusted to complete.
    expect(api.getChatMessages.mock.calls.length).toBe(readsBefore + 2);
    expect(api.getChatMessages).toHaveBeenLastCalledWith('c-1', { withThread: true });
  });
});

/**
 * #2302: a thread's pictures are signed by the page, not by the picture. One
 * request covers the page, and a row that mounts later draws from that answer
 * rather than asking again.
 */
describe('useChatThread attachments', () => {
  const image = { id: 'a-1', fileName: 'one.png', mimeType: 'image/png', byteSize: 2048 };
  const second = { id: 'a-2', fileName: 'two.jpg', mimeType: 'image/jpeg', byteSize: 2048 };
  const line: ChatMessage = {
    id: 'm-1',
    conversationId: 'c-1',
    senderId: 'u-2',
    senderKind: 'user',
    body: 'صورتان',
    replyToId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-11-01T10:00:00.000Z',
    attachments: [image, second],
    replyTo: null,
  };

  beforeEach(() => {
    captured = null;
    api.markChatRead.mockReset().mockResolvedValue(undefined);
    api.subscribeToChatRoster.mockReset().mockReturnValue(() => {});
    api.subscribeToChatThread.mockReset().mockReturnValue(() => {});
    api.getChatThread.mockReset().mockResolvedValue({ id: 'c-1' });
    api.getChatMessages.mockReset().mockResolvedValue({ messages: [line], nextCursor: null });
    api.getChatAttachmentUrl.mockReset().mockResolvedValue({
      url: 'https://signed/single',
      fileName: 'one.png',
      inline: true,
    });
    api.getChatAttachmentUrls.mockReset().mockResolvedValue([
      {
        id: 'a-1',
        url: 'https://signed/one',
        fileName: 'one.png',
        mimeType: 'image/png',
        inline: true,
      },
      {
        id: 'a-2',
        url: 'https://signed/two',
        fileName: 'two.jpg',
        mimeType: 'image/jpeg',
        inline: true,
      },
    ]);
    // The device cache is not what this test is about, and a signed URL is a
    // host the test must not actually reach.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, blob: async () => new Blob() }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('signs the page in one request, and the rows draw from it', async () => {
    const state = await renderThread();

    expect(api.getChatAttachmentUrls).toHaveBeenCalledTimes(1);
    expect(api.getChatAttachmentUrls).toHaveBeenCalledWith('c-1', ['a-1', 'a-2']);

    let drawn: string | null = null;
    await act(async () => {
      drawn = await state.attachmentUrl(image);
    });

    expect(drawn).toBe('https://signed/one');
    expect(api.getChatAttachmentUrl).not.toHaveBeenCalled();
  });

  it('asks the single route only for a file the page did not sign', async () => {
    const state = await renderThread();

    await act(async () => {
      await state.attachmentUrl({ ...image, id: 'a-late' });
    });

    expect(api.getChatAttachmentUrl).toHaveBeenCalledWith('c-1', 'a-late');
  });

  it('reuses one session-owned URL for a generated media file', async () => {
    const mediaUrl = '/api/chats/media?conversationId=c-1&path=generated.png';
    const store = await ChatsLocalStore.open('user:u-1', globalThis.indexedDB);
    await store.saveMedia({
      key: generatedMediaKey(mediaUrl),
      clientId: null,
      conversationId: 'c-1',
      fileName: 'generated.png',
      mimeType: 'image/png',
      bytes: 1,
      blob: new NodeBlob(['x']) as unknown as Blob,
      kind: 'attachment',
      storedAt: Date.now(),
      lastUsedAt: Date.now(),
    });
    store.close();
    const state = await renderThread();

    const original = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const create = vi.fn(() => 'blob:generated');
    Object.defineProperty(URL, 'createObjectURL', {
      value: create,
      configurable: true,
      writable: true,
    });
    try {
      const media = {
        kind: 'image' as const,
        url: mediaUrl,
        mimeType: 'image/png',
        fileName: 'generated.png',
      };
      let first: string | null = null;
      let second: string | null = null;
      await act(async () => {
        first = await state.mediaUrl(media);
        second = await state.mediaUrl(media);
      });
      expect(first).toBe('blob:generated');
      expect(second).toBe('blob:generated');
      expect(create).toHaveBeenCalledTimes(1);
    } finally {
      if (original) Object.defineProperty(URL, 'createObjectURL', original);
      else delete (URL as { createObjectURL?: unknown }).createObjectURL;
    }
  });

  it('signs cached rows together before the network answers', async () => {
    const store = await ChatsLocalStore.open('user:u-1', globalThis.indexedDB);
    await store.saveMessages('c-1', [line]);
    store.close();
    // The network never answers: only the device's rows can have asked.
    api.getChatMessages.mockReturnValue(new Promise(() => {}));
    api.getChatAttachmentUrls.mockReset().mockResolvedValue([
      {
        id: 'a-1',
        url: 'https://signed/one',
        fileName: 'one.png',
        mimeType: 'image/png',
        inline: true,
      },
      {
        id: 'a-2',
        url: 'https://signed/two',
        fileName: 'two.jpg',
        mimeType: 'image/jpeg',
        inline: true,
      },
    ]);

    await renderThread();

    await waitFor(() =>
      expect(api.getChatAttachmentUrls).toHaveBeenCalledWith('c-1', ['a-1', 'a-2'])
    );
    expect(api.getChatAttachmentUrl).not.toHaveBeenCalled();
  });
});

/**
 * #2264: the header rides the page. A cold open used to cost two requests and
 * two membership checks; the page's answer now carries the header, so the
 * separate route is not read at all.
 */
describe('useChatThread round trip', () => {
  beforeEach(() => {
    captured = null;
    api.markChatRead.mockReset().mockResolvedValue(undefined);
    api.subscribeToChatRoster.mockReset().mockReturnValue(() => {});
    api.subscribeToChatThread.mockReset().mockReturnValue(() => {});
    api.getChatThread.mockReset().mockResolvedValue(null);
    api.getChatMessages.mockReset().mockResolvedValue({
      messages: [],
      nextCursor: null,
      thread: { id: 'c-1', title: 'سارة' },
    });
  });

  it('draws the header the page carries, without a second read', async () => {
    const state = await renderThread();

    expect(api.getChatMessages).toHaveBeenCalledTimes(1);
    expect(api.getChatMessages).toHaveBeenCalledWith('c-1', { withThread: true });
    expect(state.thread?.title).toBe('سارة');
    expect(api.getChatThread).not.toHaveBeenCalled();
  });

  it('asks the header route only when the page carries no header field', async () => {
    api.getChatMessages.mockReset().mockResolvedValue({ messages: [], nextCursor: null });
    api.getChatThread.mockReset().mockResolvedValue({ id: 'c-1', title: 'سارة' });

    const state = await renderThread();

    expect(api.getChatThread).toHaveBeenCalledWith('c-1');
    expect(state.thread?.title).toBe('سارة');
  });
});
