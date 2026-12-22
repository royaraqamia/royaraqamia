import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import type { ChatMessage, ChatThread } from '@/shared/contracts/chat';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));

// The sign-in CTA and the panel's own links dismiss the overlay before they
// navigate; the router is what that dismissal releases.
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

// The history entry an open dialogue pushes is how the back button closes it.
// A unit test has no real traversal, so the wait resolves immediately and the
// navigation the link would have made is what gets asserted.
vi.mock('@/frontend/ui/primitives/overlay-back', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/frontend/ui/primitives/overlay-back')>();
  return { ...actual, whenGuardDropped: () => Promise.resolve() };
});

const session = vi.hoisted(() => ({
  user: { id: 'u-1' } as { id: string } | null,
  loading: false,
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ user: session.user, isLoading: session.loading }),
}));

const assistant = vi.hoisted(() => ({
  available: true,
  ask: vi.fn(),
  allowance: {
    plan: 'pro',
    member: { used: 1, cap: 40 },
    project: { used: 10, limit: 900 },
    resetsAt: '2026-11-10T00:00:00.000Z',
    apps: { used: 0, cap: 0, connected: 0 },
    coding: { used: 0, cap: 0, runnerMinutes: 15, connected: false },
  },
}));

vi.mock('@/frontend/state/chats/use-chat-assistant', () => ({
  useChatAssistant: () => ({
    available: assistant.available,
    allowance: assistant.allowance,
    isStreaming: false,
    phase: null,
    streamingText: '',
    interrupted: '',
    toolsUsed: [],
    pending: null,
    pendingUrl: vi.fn().mockResolvedValue(null),
    retryPending: vi.fn(),
    dismissPending: vi.fn(),
    error: null,
    ask: assistant.ask,
    refresh: vi.fn(),
  }),
}));

// The conversation itself is `useChatThread`'s (#1562): the panel owns only the
// bootstrap and the frame, so the rows and their writes are stubbed here and
// exercised in `use-chat-thread.test.tsx` and `chat-message-list.test.tsx`.
const conversation = vi.hoisted(() => ({
  conversationId: '',
  thread: null as unknown,
  messages: [] as unknown[],
  actions: [] as unknown[],
  isLoading: false,
  readFailed: false,
  hasOlder: false,
  pending: {} as Record<string, string>,
  loadOlder: vi.fn(),
  retrySend: vi.fn(),
  attachmentUrl: vi.fn().mockResolvedValue(null),
  edit: vi.fn().mockResolvedValue(true),
  remove: vi.fn().mockResolvedValue(null),
  resolveAction: vi.fn().mockResolvedValue(null),
  grantableTools: new Set<string>(),
  grantedTools: new Set<string>(),
  grantTool: vi.fn().mockResolvedValue(null),
  quota: null as unknown,
  loadQuota: vi.fn(),
  refresh: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/frontend/state/chats/use-chat-thread', () => ({
  useChatThread: (conversationId: string) => {
    conversation.conversationId = conversationId;
    return conversation;
  },
}));

// A handle is a link only when there is a profile behind it (ADR-0192), and the
// read is one batched call; this test only needs the answer.
vi.mock('@/frontend/api/usernames', () => ({
  resolveMentionHandles: vi.fn(async (handles: string[]) => handles),
}));

// The composer's field is TipTap (ADR-0193): a contenteditable whose editing is
// exercised in `chat-field.test.tsx`. The panel's own tests are about what the
// surface does around the field, so here it arrives as a plain textarea with
// the same contract — the same seam the thread's test draws.
vi.mock('@/frontend/ui/chats/chat-field', () => ({
  CHAT_FIELD_MAX: 4000,
  ChatField: ({
    value,
    onChange,
    ariaLabel,
    disabled,
  }: {
    value: string;
    onChange: (value: string) => void;
    ariaLabel: string;
    disabled?: boolean;
  }) => (
    <textarea
      aria-label={ariaLabel}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

const QUOTA = {
  fileBytes: 10 * 1024 * 1024,
  today: { usedBytes: 0, limitBytes: 50 * 1024 * 1024 },
  total: { usedBytes: 0, limitBytes: 100 * 1024 * 1024 },
  project: { usedBytes: 0, limitBytes: 500 * 1024 * 1024 },
};

const THREAD = {
  id: 'a-1',
  kind: 'agent',
  status: 'active',
  title: 'نور',
  counterpart: null,
  myStatus: 'active',
  lastMessage: null,
  unreadCount: 0,
  lastMessageAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  participants: [],
  me: null,
  blockedByMe: false,
  canWrite: true,
  attachmentQuota: QUOTA,
} as unknown as ChatThread;

const api = vi.hoisted(() => ({
  startAssistantChat: vi.fn(),
  getChatThread: vi.fn(),
  getChatMessages: vi.fn(),
  markChatRead: vi.fn(),
  getChatAssistant: vi.fn(),
}));

vi.mock('@/frontend/api/chats', () => ({
  startAssistantChat: api.startAssistantChat,
  getChatAssistant: api.getChatAssistant,
  getChatThread: api.getChatThread,
  getChatMessages: api.getChatMessages,
  markChatRead: api.markChatRead,
  getChatAttachmentUrl: vi.fn(),
  confirmChatAgentAction: vi.fn(),
  rejectChatAgentAction: vi.fn(),
  pendingTurnFor: vi.fn(() => null),
  resumePendingChatAgentTurn: vi.fn(async () => false),
  stopChatAgentTurn: vi.fn(async () => undefined),
}));

// The draft's file staging is the panel's own job (#2421): the transport puts
// the bytes in the bucket, and the draft seam is where they become the other
// device's copy.
const transport = vi.hoisted(() => ({
  uploadChatAttachment: vi.fn(),
  removeChatAttachmentObjects: vi.fn(),
}));

vi.mock('@/frontend/transport/supabase/chat-attachments', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/frontend/transport/supabase/chat-attachments')>();
  return {
    ...actual,
    uploadChatAttachment: transport.uploadChatAttachment,
    removeChatAttachmentObjects: transport.removeChatAttachmentObjects,
  };
});

const drafts = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  clear: vi.fn(),
}));
vi.mock('@/frontend/api/chats/drafts', () => ({ CHAT_DRAFT_REMOTE: drafts }));

import { AssistantPanel } from '@/frontend/ui/assistant/assistant-panel';

const UPLOADED = {
  storagePath: 'c-new/1/note.txt',
  fileName: 'note.txt',
  mimeType: 'text/plain',
  byteSize: 3,
};

/**
 * The assistant's short conversation (ADR-0143). The states are the server's
 * answers, so each one is pinned here: a guest sees the invitation, a plan with
 * no turn sees the upgrade, a deployment without a key says so, and a ready
 * thread opens on the first screen and the composer.
 */
describe('AssistantPanel', () => {
  afterEach(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  });

  beforeEach(() => {
    // A fresh device store per case, so one test's draft is not the next one's.
    Object.defineProperty(globalThis, 'indexedDB', {
      value: new IDBFactory(),
      configurable: true,
      writable: true,
    });
    window.localStorage.clear();
    router.push.mockReset();
    assistant.ask.mockReset().mockResolvedValue(true);
    transport.uploadChatAttachment.mockReset().mockResolvedValue(UPLOADED);
    transport.removeChatAttachmentObjects.mockReset().mockResolvedValue(undefined);
    drafts.read.mockReset().mockResolvedValue(null);
    drafts.clear.mockReset().mockResolvedValue(undefined);
    drafts.save
      .mockReset()
      .mockImplementation(
        async (
          _key: string,
          body: string | undefined,
          attachments: (typeof UPLOADED)[] | undefined,
          conversationId: string | undefined
        ) => ({
          body: body ?? '',
          attachments: attachments ?? [],
          updatedAt: '2026-12-12T10:00:00.000Z',
          conversationId: conversationId ?? null,
        })
      );
    session.user = { id: 'u-1' };
    session.loading = false;
    assistant.available = true;
    assistant.allowance = {
      plan: 'pro',
      member: { used: 1, cap: 40 },
      project: { used: 10, limit: 900 },
      resetsAt: '2026-11-10T00:00:00.000Z',
      apps: { used: 0, cap: 0, connected: 0 },
      coding: { used: 0, cap: 0, runnerMinutes: 15, connected: false },
    };
    api.startAssistantChat.mockReset().mockResolvedValue({ success: true, conversationId: 'a-1' });
    api.getChatAssistant.mockReset().mockImplementation(async () => ({
      available: assistant.available,
      allowance: assistant.allowance,
      opening: {
        lead: null,
      },
    }));
    api.getChatThread.mockReset().mockResolvedValue(THREAD);
    api.getChatMessages
      .mockReset()
      .mockResolvedValue({ messages: [], nextCursor: null, actions: [] });
    api.markChatRead.mockReset().mockResolvedValue({ success: true });
    conversation.conversationId = '';
    conversation.thread = THREAD;
    conversation.messages = [];
    conversation.readFailed = false;
    conversation.isLoading = false;
    conversation.remove.mockClear();
  });

  it('invites a guest to sign in instead of drawing a composer', async () => {
    session.user = null;
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    expect(await screen.findByText('تحدَّث مع نور')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /تسجيل الدُّخول/ })).toBeInTheDocument();
    expect(api.startAssistantChat).not.toHaveBeenCalled();
  });

  it('gives a Free member the composer, from the plan gate’s own numbers', async () => {
    assistant.allowance = {
      plan: 'free',
      member: { used: 9, cap: 10 },
      project: { used: 0, limit: 900 },
      resetsAt: '2026-11-10T00:00:00.000Z',
      apps: { used: 0, cap: 0, connected: 0 },
      coding: { used: 0, cap: 0, runnerMinutes: 15, connected: false },
    };
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    expect(await screen.findByRole('textbox', { name: 'اكتب سؤالك...' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'ترقية الخطة' })).toBeNull();
  });

  it('says the assistant is unavailable when no provider key is configured', async () => {
    assistant.available = false;
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    expect(await screen.findByText('المحادثة غير متاحة حالياً.')).toBeInTheDocument();
  });

  it('opens blank without an intro, leaving the composer as the first message surface', async () => {
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    expect(await screen.findByRole('textbox', { name: 'اكتب سؤالك...' })).toBeInTheDocument();
    expect(document.querySelector('[data-assistant-first-screen]')).toBeNull();
    expect(document.querySelector('[data-assistant-suggestion]')).toBeNull();
    expect(screen.queryByText(/أهلاً، أنا/)).toBeNull();
  });

  it('holds the empty pre-conversation state until the first message is sent', async () => {
    conversation.thread = null;
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });
    expect(document.querySelector('[data-assistant-first-screen]')).toBeNull();
    // An abandoned open leaves no row: the thread is minted by the first send.
    expect(api.startAssistantChat).not.toHaveBeenCalled();
  });

  it('recovers the existing assistant thread from the server when no snapshot exists', async () => {
    conversation.thread = null;
    api.getChatAssistant.mockImplementation(async () => ({
      available: assistant.available,
      allowance: assistant.allowance,
      opening: { lead: null },
      threadId: 'a-1',
    }));
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    await waitFor(() => expect(conversation.conversationId).toBe('a-1'));
    await waitFor(() =>
      expect(
        JSON.parse(window.localStorage.getItem('royaraqamia:assistant:user:u-1') ?? '{}')
      ).toMatchObject({ threadId: 'a-1' })
    );
    expect(api.startAssistantChat).not.toHaveBeenCalled();
  });

  it('reopening the panel never creates a conversation on its own', async () => {
    const { rerender } = render(<AssistantPanel open onDismiss={vi.fn()} />);
    await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });

    rerender(<AssistantPanel open={false} onDismiss={vi.fn()} />);
    rerender(<AssistantPanel open onDismiss={vi.fn()} />);

    await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });
    expect(api.startAssistantChat).not.toHaveBeenCalled();
  });

  /**
   * A file picked before the first message has no thread to upload into, and
   * the panel is not the route that can navigate to one. So the pick itself
   * mints the hidden thread, uploads into it and names it on the draft, and the
   * panel keeps drawing the first screen (#2420, #2421).
   */
  it('paints the first message while its hidden thread is still being created', async () => {
    conversation.thread = null;
    let openChat!: (value: { success: boolean; conversationId: string }) => void;
    api.startAssistantChat.mockReturnValue(
      new Promise((resolve) => {
        openChat = resolve;
      })
    );
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    const box = await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });
    fireEvent.change(box, { target: { value: 'كيف حالك؟' } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال السؤال' }));

    expect(await screen.findByText('كيف حالك؟')).toBeInTheDocument();
    expect(assistant.ask).not.toHaveBeenCalled();

    await act(async () => {
      openChat({ success: true, conversationId: 'c-new' });
    });
    await waitFor(() =>
      expect(assistant.ask).toHaveBeenCalledWith('كيف حالك؟', [], {
        conversationId: 'c-new',
        attachments: [],
        onPending: expect.any(Function),
      })
    );
  });

  it('mints the hidden thread for a pick and stages the file on the draft', async () => {
    conversation.thread = null;
    api.startAssistantChat.mockResolvedValue({ success: true, conversationId: 'c-new' });
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['abc'], 'note.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(transport.uploadChatAttachment).toHaveBeenCalledWith('c-new', file));
    await waitFor(() =>
      expect(drafts.save).toHaveBeenCalledWith('assistant:new', undefined, [UPLOADED], 'c-new')
    );
    // The pick is not a message: nothing was asked and no row is visible.
    expect(assistant.ask).not.toHaveBeenCalled();
  });

  it('sends the staged file with the turn instead of uploading it again', async () => {
    conversation.thread = null;
    api.startAssistantChat.mockResolvedValue({ success: true, conversationId: 'c-new' });
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['abc'], 'note.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(drafts.save).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'إرسال السؤال' }));

    await waitFor(() =>
      expect(assistant.ask).toHaveBeenCalledWith('', [], {
        conversationId: 'c-new',
        attachments: [UPLOADED],
        onPending: expect.any(Function),
      })
    );
    expect(transport.uploadChatAttachment).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(drafts.clear).toHaveBeenCalledWith('assistant:new'));
  });

  it('removes a staged file from the draft and the bucket', async () => {
    conversation.thread = null;
    api.startAssistantChat.mockResolvedValue({ success: true, conversationId: 'c-new' });
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['abc'], 'note.txt', { type: 'text/plain' })] },
    });
    await waitFor(() => expect(drafts.save).toHaveBeenCalled());

    fireEvent.click(await screen.findByRole('button', { name: 'إزالة note.txt' }));

    await waitFor(() =>
      expect(transport.removeChatAttachmentObjects).toHaveBeenCalledWith([UPLOADED.storagePath])
    );
    expect(drafts.save).toHaveBeenLastCalledWith('assistant:new', undefined, []);
  });

  it('restores another device’s staged files and reuses their hidden thread', async () => {
    conversation.thread = null;
    drafts.read.mockResolvedValue({
      body: 'سؤال',
      attachments: [UPLOADED],
      updatedAt: '2026-12-12T10:00:00.000Z',
      conversationId: 'c-restored',
    });
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    expect(await screen.findByTitle('note.txt')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'إرسال السؤال' }));

    await waitFor(() =>
      expect(assistant.ask).toHaveBeenCalledWith('سؤال', [], {
        conversationId: 'c-restored',
        attachments: [UPLOADED],
        onPending: expect.any(Function),
      })
    );
    expect(api.startAssistantChat).not.toHaveBeenCalled();
    expect(transport.uploadChatAttachment).not.toHaveBeenCalled();
  });

  it('keeps a failed upload on this device so the send can still try', async () => {
    conversation.thread = null;
    api.startAssistantChat.mockResolvedValue({ success: true, conversationId: 'c-new' });
    transport.uploadChatAttachment.mockRejectedValue(new Error('تعذّر رفع الملف'));
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['abc'], 'note.txt', { type: 'text/plain' })] },
    });
    expect(await screen.findByText('تعذّر رفع الملف')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'إرسال السؤال' }));

    await waitFor(() => expect(assistant.ask).toHaveBeenCalled());
    const [, files, options] = assistant.ask.mock.calls[0]!;
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe('note.txt');
    expect(options).toEqual({
      conversationId: 'c-new',
      attachments: [],
      onPending: expect.any(Function),
    });
  });

  it('draws the thread when the conversation answers', async () => {
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    expect(await screen.findAllByText('نور')).not.toHaveLength(0);
  });

  it('opens blank offline with the normal composer instead of an error', async () => {
    conversation.thread = null;
    conversation.messages = [];
    conversation.isLoading = false;
    conversation.readFailed = false;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    api.getChatAssistant.mockRejectedValue(new Error('offline'));

    render(<AssistantPanel open onDismiss={vi.fn()} />);

    expect(await screen.findByRole('textbox', { name: 'اكتب سؤالك...' })).toBeEnabled();
    expect(screen.queryByText('يتطلَّب الاتصال بالإنترنت')).toBeNull();
    expect(screen.queryByText('تعذّر فتح المحادثة. حاول مرة أخرى.')).toBeNull();
  });

  it('paints a cached conversation read-only offline', async () => {
    conversation.thread = THREAD;
    conversation.messages = [
      {
        id: 'm-1',
        conversationId: 'a-1',
        senderId: 'u-1',
        senderKind: 'user',
        body: 'رسالة محفوظة',
        replyToId: null,
        editedAt: null,
        deletedAt: null,
        createdAt: new Date().toISOString(),
        clientId: null,
        attachments: [],
        replyTo: null,
      } as unknown as ChatMessage,
    ];
    conversation.readFailed = true;
    conversation.isLoading = false;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    api.getChatAssistant.mockRejectedValue(new Error('offline'));

    render(<AssistantPanel open onDismiss={vi.fn()} />);

    expect(await screen.findByText('رسالة محفوظة')).toBeInTheDocument();
    expect(screen.queryByText('تعذّر فتح المحادثة. حاول مرة أخرى.')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'اكتب سؤالك...' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'تعديل الرسالة' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'حذف الرسالة' })).toBeNull();
  });

  /**
   * The header is the door to the assistant's page (ADR-0224). It dismisses and
   * pushes rather than letting the anchor navigate: the dialog unmounts the
   * pressed link as it closes, so the default action never runs. The push waits
   * for the overlay's history entry to drop first (ADR-0095), or the traversal
   * that drops it cancels the navigation and the page never changes.
   */
  it('opens /assistant from the header and dismisses the panel first', async () => {
    const onDismiss = vi.fn();
    render(<AssistantPanel open onDismiss={onDismiss} />);

    const door = screen.getByRole('link', { name: 'افتح صفحة الفريق' });
    // The name and its line are one column inside the door, so the line starts
    // under the name rather than under the orb.
    expect(within(door).getByText('نور')).toBeInTheDocument();
    expect(within(door).getByText('متَّصلة الآن')).toBeInTheDocument();

    fireEvent.click(door);

    expect(onDismiss).toHaveBeenCalled();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/assistant'));
  });

  /**
   * A handle in an answer is the member's own line, not the panel's: it opens
   * `/u/<handle>` in this tab, so the sheet has to close first or it stays open
   * over the profile it just pushed. The header's door sets the pattern; this is
   * the same dismissal inside a message (ADR-0095, ADR-0150).
   */
  it('closes the panel before a handle in an answer opens its profile', async () => {
    conversation.messages = [
      {
        id: 'm-1',
        conversationId: 'a-1',
        senderId: null,
        senderKind: 'agent',
        body: 'سارة موجودة، اكتب لها @sara',
        replyToId: null,
        editedAt: null,
        deletedAt: null,
        createdAt: '2026-11-01T00:01:00.000Z',
        clientId: null,
        attachments: [],
        replyTo: null,
      } as unknown as ChatMessage,
    ];

    const onDismiss = vi.fn();
    render(<AssistantPanel open onDismiss={onDismiss} />);

    fireEvent.click(await screen.findByRole('link', { name: '@sara' }));

    expect(onDismiss).toHaveBeenCalled();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/u/sara'));
  });

  /**
   * A save ends the edit the way Cancel does, minus the discard (ADR-0248,
   * decision 3): the row takes the new body and the field is the composer's
   * again, not a copy of the line that was just saved.
   */
  it('puts the composer back to the unsent draft after saving an edit', async () => {
    conversation.messages = [
      {
        id: 'm-1',
        conversationId: 'a-1',
        senderId: 'u-1',
        senderKind: 'user',
        body: 'سؤالي الأول',
        replyToId: null,
        editedAt: null,
        deletedAt: null,
        // Inside the 24-hour edit window (ADR-0248), so the pencil is drawn.
        createdAt: new Date().toISOString(),
        clientId: null,
        attachments: [],
        replyTo: null,
      } as unknown as ChatMessage,
    ];
    render(<AssistantPanel open onDismiss={vi.fn()} />);

    const composer = await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });
    fireEvent.change(composer, { target: { value: 'مسودة لم تُرسل' } });
    fireEvent.click(screen.getByRole('button', { name: 'تعديل الرسالة' }));
    expect(composer).toHaveValue('سؤالي الأول');
    fireEvent.change(composer, { target: { value: 'سؤال معدّل' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    await waitFor(() => expect(conversation.edit).toHaveBeenCalledWith('m-1', 'سؤال معدّل'));
    expect(composer).toHaveValue('مسودة لم تُرسل');
  });
});
