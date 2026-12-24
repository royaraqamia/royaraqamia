import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';

import type { ChatAttachment, ChatMessage, ChatPeer, ChatThread } from '@/shared/contracts/chat';
import type { ChatAgentAction } from '@/shared/contracts/chat-agent-actions';

/** The composer's low-allowance line is a toast; these record what it said. */
const toastSpies = vi.hoisted(() => ({
  info: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: toastSpies }));

// The header is under test, not Next's optimizer or the member's picture.
vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({
    user: { id: 'peer-1' },
    assistantName: null,
    assistantVoice: 'feminine',
    refreshAssistantIdentity: vi.fn(async () => undefined),
  }),
}));

/** A specialist's own row, when the test needs one; null is the cache's miss. */
const ident = vi.hoisted(() => ({
  current: null as { voice: 'feminine' | 'masculine'; avatarUrl: string | null } | null,
}));

vi.mock('@/frontend/state/assistant-identity-cache', () => ({
  useAssistantIdentity: () => ident.current,
  useAssistantIdentities: () => ({}),
}));

vi.mock('@/frontend/api/assistant-identity', () => ({
  getAssistantIdentity: vi.fn(async () => ({ success: false })),
  listAssistantIdentities: vi.fn(async () => ({})),
  saveAssistantIdentity: vi.fn(),
  uploadAssistantAvatar: vi.fn(),
  removeAssistantAvatar: vi.fn(),
}));

/**
 * The message field is a rich editor (ADR-0193); this file tests the thread
 * around it, so the field arrives as a plain input with the same contract.
 */
vi.mock('@/frontend/ui/chats/chat-field', () => ({
  CHAT_FIELD_MAX: 4000,
  ChatField: ({
    value,
    onChange,
    ariaLabel,
  }: {
    value: string;
    onChange: (value: string) => void;
    ariaLabel: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

/** The thread's own back control runs the app's shared back decision; the seam
 *  records what it asked the router to do. */
const nav = vi.hoisted(() => ({
  back: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => nav,
  usePathname: () => '/chats/c-1',
  useSearchParams: () => new URLSearchParams(),
}));

const api = vi.hoisted(() => ({
  blockChatUser: vi.fn(),
  getChatAttachmentUrl: vi.fn(),
  leaveChat: vi.fn(),
  reportChat: vi.fn(),
  searchChatMembers: vi.fn(),
  getChatAssistant: vi.fn(async () => ({
    available: true,
    allowance: {
      plan: 'pro',
      member: { used: 0, cap: 40 },
      project: { used: 0, limit: 200 },
      resetsAt: '2026-11-10T00:00:00.000Z',
      apps: { used: 0, cap: 5, connected: 0 },
      coding: { used: 0, cap: 0, runnerMinutes: 15, connected: false },
    },
  })),
  streamChatAgentTurn: vi.fn(),
  startAssistantChat: vi.fn(),
  pendingTurnFor: vi.fn(() => null),
  resumePendingChatAgentTurn: vi.fn(async () => false),
  stopChatAgentTurn: vi.fn(async () => undefined),
}));

vi.mock('@/frontend/api/chats', () => api);

const downloadSeam = vi.hoisted(() => ({
  saveDownload: vi.fn(async () => undefined),
}));

vi.mock('@/frontend/shared/download', () => downloadSeam);

/** A video's first frame is browser media work; this file tests the viewer door. */
vi.mock('@/frontend/ui/chats/video-first-frame', () => ({
  cachedVideoPreview: () => null,
  decodeVideoFirstFrame: vi.fn(async () => ({ frame: null, durationMs: 0 })),
  revokePreviewUrl: () => undefined,
  VIDEO_FRAME_TIMEOUT_MS: 4_000,
}));

const transport = vi.hoisted(() => ({
  uploadChatAttachment: vi.fn(),
  removeChatAttachmentObjects: vi.fn(),
}));

vi.mock('@/frontend/transport/supabase/chat-attachments', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/frontend/transport/supabase/chat-attachments')>();
  return {
    ...actual,
    isChatAttachmentTooLarge: () => false,
    uploadChatAttachment: transport.uploadChatAttachment,
    removeChatAttachmentObjects: transport.removeChatAttachmentObjects,
  };
});

/**
 * The draft's server seam (#2419, #2421). The device store is not opened in
 * this file, so a case restores or asserts the server half without a browser.
 */
const drafts = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  clear: vi.fn(),
}));
vi.mock('@/frontend/api/chats/drafts', () => ({ CHAT_DRAFT_REMOTE: drafts }));

/** Presence is a broadcast under test elsewhere; here it is a seam. */
const presence = vi.hoisted(() => ({
  peer: null as 'typing' | 'recording' | null,
  /** What the view asked the hook to join, in the order it asked (#1332). */
  calls: [] as Array<[string, string | null]>,
}));

vi.mock('@/frontend/state/chats/use-chat-presence', () => ({
  useChatPresence: (conversationId: string, selfId: string | null) => {
    presence.calls.push([conversationId, selfId]);
    return {
      peer: presence.peer,
      noteTyping: vi.fn(),
      noteRecording: vi.fn(),
      stopTyping: vi.fn(),
    };
  },
}));

const thread = vi.hoisted(() => ({ current: null as ChatThread | null }));

/** The hook is under test elsewhere; here its writes are the seams. */
const hook = vi.hoisted(() => ({
  messages: { current: [] as ChatMessage[] },
  actions: { current: [] as ChatAgentAction[] },
  /** The thread's read, still in flight when a test says so (#1332). */
  loading: { current: false },
  send: vi.fn(),
  edit: vi.fn(),
  remove: vi.fn(),
  invite: vi.fn(),
  resolveAction: vi.fn(),
  attachmentUrl: vi.fn(),
}));

beforeEach(() => {
  hook.attachmentUrl.mockReset();
  hook.attachmentUrl.mockImplementation(async (attachment: ChatAttachment) => {
    const signed = await api.getChatAttachmentUrl('c-1', attachment.id);
    return signed?.url ?? null;
  });
});

vi.mock('@/frontend/state/chats/use-chat-thread', () => ({
  useChatThread: () => ({
    thread: thread.current,
    messages: hook.messages.current,
    actions: hook.actions.current,
    isLoading: hook.loading.current,
    isSending: false,
    error: null,
    hasOlder: false,
    refresh: vi.fn(),
    loadOlder: vi.fn(),
    send: hook.send,
    edit: hook.edit,
    remove: hook.remove,
    respond: vi.fn(),
    withdraw: vi.fn(),
    request: vi.fn(),
    unblock: vi.fn(),
    invoke: hook.invite,
    resolveAction: hook.resolveAction,
    attachmentUrl: hook.attachmentUrl,
    grantableTools: new Set<string>(),
    grantedTools: new Set<string>(),
    grantTool: vi.fn(),
    quota: {
      fileBytes: 10 * 1024 * 1024,
      today: { usedBytes: 0, limitBytes: 50 * 1024 * 1024 },
      total: { usedBytes: 0, limitBytes: 100 * 1024 * 1024 },
      project: { usedBytes: 0, limitBytes: 500 * 1024 * 1024 },
    },
    loadQuota: vi.fn(),
  }),
}));

import { ChatThreadView } from '@/frontend/ui/chats/chat-thread-view';
import {
  noteNavigation,
  recordPathname,
  resetInAppNavigation,
} from '@/frontend/ui/navbar/nav-history';

const PEER: ChatPeer = {
  id: 'peer-1',
  username: 'sara',
  name: 'سارة',
  avatarUrl: null,
  verified: true,
};

function makeThread(kind: ChatThread['kind']): ChatThread {
  return {
    id: 'c-1',
    kind,
    status: 'active',
    title: kind === 'direct' ? PEER.name! : 'المجموعة',
    counterpart: kind === 'direct' ? PEER : null,
    myStatus: 'active',
    lastMessage: null,
    unreadCount: 0,
    openActions: 0,
    lastMessageAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    participants: [
      {
        userId: PEER.id,
        role: 'owner',
        status: 'active',
        lastReadAt: null,
        joinedAt: null,
        peer: null,
      },
      {
        userId: 'peer-2',
        role: 'member',
        status: 'active',
        lastReadAt: null,
        joinedAt: null,
        peer: kind === 'direct' ? PEER : null,
      },
    ],
    me: {
      userId: PEER.id,
      role: 'owner',
      status: 'active',
      lastReadAt: null,
      joinedAt: null,
      peer: null,
    },
    blockedByMe: false,
    canWrite: true,
    attachmentQuota: {
      fileBytes: 10 * 1024 * 1024,
      today: { usedBytes: 0, limitBytes: 50 * 1024 * 1024 },
      total: { usedBytes: 0, limitBytes: 100 * 1024 * 1024 },
      project: { usedBytes: 0, limitBytes: 500 * 1024 * 1024 },
    },
  };
}

function openMenu() {
  render(<ChatThreadView conversationId="c-1" />);
  // Radix opens on `pointerdown`; a bare click leaves the menu shut.
  fireEvent.pointerDown(screen.getByRole('button', { name: 'خيارات المحادثة' }), {
    button: 0,
    pointerType: 'mouse',
  });
}

/**
 * A direct thread is the pair, not a room: leaving it one-sided left the peer
 * writing into a thread nobody could read, and the leaver with one they could
 * not reopen. The exits are decline, withdraw or block, so the menu offers no
 * leave on a direct thread (#842).
 */
describe('ChatThreadView menu', () => {
  it('offers no leave and no group affordance', () => {
    thread.current = makeThread('direct');
    openMenu();

    expect(screen.queryByRole('menuitem', { name: 'مغادرة المحادثة' })).not.toBeInTheDocument();
  });

  /**
   * The blocked list is an account page, not a menu entry, and the screen is
   * reached from the chats list — so the menu carries no back link either.
   */
  it('offers neither the blocked list nor a back link', () => {
    thread.current = makeThread('direct');
    openMenu();

    const menu = screen.getByRole('menu');
    expect(within(menu).queryByText('الأعضاء المحظورون')).toBeNull();
    expect(within(menu).queryByRole('menuitem', { name: 'العودة إلى المحادثات' })).toBeNull();
  });

  /**
   * The assistant thread has no counterpart to block and nothing to report, and
   * its one former verb — forgetting what it remembered of the conversation —
   * left the menu with the panel's redesign. An empty menu is not a menu:
   * the trigger itself goes.
   */
  it('draws no menu on the assistant thread', async () => {
    thread.current = { ...makeThread('agent'), counterpart: null };
    render(<ChatThreadView conversationId="c-1" />);

    expect(screen.queryByRole('button', { name: 'خيارات المحادثة' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  /**
   * The reported bug this menu exists to fix: it used to stay open until the ⋮
   * was pressed again, because only `onClick` on the trigger ever wrote the
   * state. The panel is a Radix menu now, so outside and Escape dismiss it.
   */
  it('closes on Escape', async () => {
    thread.current = makeThread('direct');
    openMenu();
    expect(await screen.findByRole('menu')).toBeInTheDocument();

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('closes when the press lands outside it', async () => {
    thread.current = makeThread('direct');
    openMenu();
    expect(await screen.findByRole('menu')).toBeInTheDocument();

    fireEvent.pointerDown(document.body, { button: 0, pointerType: 'mouse' });

    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });
});

/**
 * The title names who the thread is with, and that name is the way to their
 * profile: WhatsApp and Telegram open the contact from the header, and the
 * site's own answer is `/u/[username]` — whose gate is `verified`, so a member
 * without a public page keeps a plain title instead of a dead link.
 */
describe('ChatThreadView header profile link', () => {
  it('links a direct thread header to the member profile', () => {
    thread.current = makeThread('direct');
    render(<ChatThreadView conversationId="c-1" />);

    expect(screen.getByRole('link', { name: 'سارة @sara' })).toHaveAttribute('href', '/u/sara');
  });

  it('keeps a plain title when the member has no public profile', () => {
    const base = makeThread('direct');
    thread.current = {
      ...base,
      counterpart: { ...PEER, verified: false },
      // The header reads the counterpart out of the participants, so the flag
      // has to travel with the row it actually reads.
      participants: base.participants.map((participant) =>
        participant.peer
          ? { ...participant, peer: { ...participant.peer, verified: false } }
          : participant
      ),
    };
    render(<ChatThreadView conversationId="c-1" />);

    expect(screen.queryByRole('link', { name: 'سارة @sara' })).toBeNull();
  });

  /**
   * The assistant's thread has a page of its own (ADR-0224), and its header is
   * the door to it — the full page draws the same door as the floating panel
   *.
   */
  it('links the assistant thread header to /assistant', () => {
    thread.current = { ...makeThread('agent'), counterpart: null };
    render(<ChatThreadView conversationId="c-1" />);

    expect(screen.getByRole('link', { name: 'افتح صفحة الفريق' })).toHaveAttribute(
      'href',
      '/assistant'
    );
  });

  it('links a specialist header to the hub with that specialist pinned', () => {
    thread.current = {
      ...makeThread('agent'),
      counterpart: null,
      title: 'طبيب أسنان 1',
      specialistKey: 'dentist',
      specialistName: 'طبيب أسنان',
      specialistMarkVariant: 3,
    };
    render(<ChatThreadView conversationId="c-1" />);

    expect(screen.getByRole('link', { name: 'افتح صفحة طبيب أسنان 1' })).toHaveAttribute(
      'href',
      '/assistant?specialist=dentist'
    );
  });

  it('follows the specialist’s own voice in its thread header', () => {
    ident.current = { voice: 'masculine', avatarUrl: null };
    thread.current = {
      ...makeThread('agent'),
      counterpart: null,
      title: 'طبيب أسنان',
      specialistKey: 'dentist',
      specialistName: 'طبيب أسنان',
      specialistMarkVariant: 3,
    };
    render(<ChatThreadView conversationId="c-1" />);

    // The session's general assistant is feminine; the line is about the
    // specialist whose row holds the masculine voice (ADR-0228 decision 5).
    expect(screen.getByText('متَّصل الآن')).toBeInTheDocument();
    expect(screen.queryByText('متَّصلة الآن')).toBeNull();
    ident.current = null;
  });

  it('treats a group thread as not found, because the group UI is hidden', () => {
    thread.current = makeThread('group');
    render(<ChatThreadView conversationId="c-1" />);

    expect(screen.getByText('المحادثة غير موجودة')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'أعضاء المجموعة' })).toBeNull();
  });
});

/**
 * The live line is drawn under the name, in the handle's slot, and gives the
 * handle back when the peer stops (ADR-0165).
 */
describe('ChatThreadView presence', () => {
  beforeEach(() => {
    thread.current = makeThread('direct');
    presence.peer = null;
    presence.calls.length = 0;
    hook.loading.current = false;
  });

  afterEach(() => {
    presence.peer = null;
    hook.loading.current = false;
  });

  /**
   * The topic is joined from the route and the session, not from the read: a
   * keystroke that lands while the read is still in flight would otherwise
   * queue behind the join and reach the peer seconds late (#1332).
   */
  it('asks for presence before the thread’s read answers', () => {
    thread.current = null;
    hook.loading.current = true;

    render(<ChatThreadView conversationId="c-1" />);

    expect(presence.calls.at(-1)).toEqual(['c-1', 'peer-1']);
  });

  it('stops asking once the read says the member cannot write in it', () => {
    thread.current = { ...makeThread('direct'), status: 'archived' };

    render(<ChatThreadView conversationId="c-1" />);

    // The join is speculative only while the read is unknown; a closed thread
    // releases it rather than holding a topic the policy refuses (ADR-0167).
    expect(presence.calls.at(-1)).toEqual(['c-1', null]);
  });

  it('releases the join on a thread that is not a direct one', () => {
    thread.current = { ...makeThread('agent'), counterpart: null };

    render(<ChatThreadView conversationId="c-1" />);

    // The topic is the pair's: the assistant's thread has no peer on it, so the
    // read's answer is what stops the speculative join.
    expect(presence.calls.at(-1)).toEqual(['c-1', null]);
  });

  it('takes the handle’s place while the peer writes', () => {
    presence.peer = 'typing';
    render(<ChatThreadView conversationId="c-1" />);

    // One line in the header and one in the log, both above the composer.
    expect(screen.getAllByText('يكتب الآن')).toHaveLength(2);
    expect(screen.queryByText('@sara')).toBeNull();
  });

  it('names a recording, and gives the handle back when it ends', () => {
    presence.peer = 'recording';
    const view = render(<ChatThreadView conversationId="c-1" />);
    expect(screen.getAllByText('يُسجِّل رسالة صوتيَّة')).toHaveLength(2);

    presence.peer = null;
    view.rerender(<ChatThreadView conversationId="c-1" />);
    expect(screen.queryAllByText('يُسجِّل رسالة صوتيَّة')).toHaveLength(0);
    expect(screen.getByText('@sara')).toBeInTheDocument();
  });
});

function mineMessage(): ChatMessage {
  return {
    id: 'm-1',
    conversationId: 'c-1',
    senderId: PEER.id,
    senderKind: 'user',
    body: 'الرسالة الأصلية',
    replyToId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: new Date().toISOString(),
    attachments: [],
    replyTo: null,
  };
}

/**
 * A voice note is one control in both threads and one player in the bubble
 * (ADR-0127): the same paperclip-then-microphone row, and a clip that plays
 * where it sits instead of a download chip.
 */
describe('ChatThreadView voice notes', () => {
  beforeEach(() => {
    hook.messages.current = [];
    thread.current = makeThread('direct');
  });

  it('keeps the paperclip inside the field and swaps the end slot between mic and send', () => {
    render(<ChatThreadView conversationId="c-1" />);

    // The attachment control lives in the field itself, so it is there whether or
    // not there is something to send.
    expect(screen.getByRole('button', { name: 'إرفاق ملف' })).toBeInTheDocument();
    // An empty field offers the microphone, never a send button nobody can press.
    expect(screen.getByRole('button', { name: 'تسجيل رسالة صوتيَّة' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'إرسال' })).toBeNull();

    fireEvent.change(screen.getByRole('textbox', { name: 'نص الرسالة' }), {
      target: { value: 'سلام' },
    });

    // Typing turns the same slot into send, and the microphone stands down.
    expect(screen.getByRole('button', { name: 'إرسال' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'تسجيل رسالة صوتيَّة' })).toBeNull();
  });

  it('plays an audio attachment and leaves other files a chip', () => {
    hook.messages.current = [
      {
        ...mineMessage(),
        body: null,
        attachments: [
          {
            id: 'a-1',
            fileName: 'voice-note.wav',
            mimeType: 'audio/wav',
            byteSize: 48_000,
          },
          {
            id: 'a-2',
            fileName: 'تقرير.pdf',
            mimeType: 'application/pdf',
            byteSize: 4_000,
          },
        ],
      },
    ];

    render(<ChatThreadView conversationId="c-1" />);

    expect(screen.getByRole('button', { name: 'تشغيل الرسالة الصوتية' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'فتح تقرير.pdf' })).toBeInTheDocument();
  });

  it('keeps a voice note’s transcript stored but out of its bubble', () => {
    hook.messages.current = [
      {
        ...mineMessage(),
        body: 'نص التفريغ الآلي',
        attachments: [
          {
            id: 'a-1',
            fileName: 'voice-note.wav',
            mimeType: 'audio/wav',
            byteSize: 48_000,
          },
        ],
      },
    ];

    render(<ChatThreadView conversationId="c-1" />);

    expect(screen.getByRole('slider', { name: 'رسالة صوتيَّة' })).toBeInTheDocument();
    expect(screen.queryByText('نص التفريغ الآلي')).toBeNull();
  });

  it('saves a legacy placeholder voice note under a dated WAV name and confirms it', async () => {
    hook.messages.current = [
      {
        ...mineMessage(),
        body: null,
        attachments: [
          {
            id: 'a-1',
            fileName: 'voice-note.wav',
            mimeType: 'audio/wav',
            byteSize: 48_000,
          },
        ],
      },
    ];
    hook.attachmentUrl.mockResolvedValueOnce('blob:voice');
    downloadSeam.saveDownload.mockClear();
    toastSpies.success.mockClear();

    render(<ChatThreadView conversationId="c-1" />);
    const trigger = screen.getByRole('button', { name: 'إجراءات الملف رسالة صوتيَّة' });
    fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' });
    const menu = await screen.findByRole('menu', { name: 'إجراءات الملف رسالة صوتيَّة' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'حفظ' }));

    await waitFor(() =>
      expect(downloadSeam.saveDownload).toHaveBeenCalledWith({
        url: 'blob:voice',
        fileName: expect.stringMatching(/^voice-note-\d{4}-\d{2}-\d{2}-\d{6}\.wav$/),
        mimeType: 'audio/wav',
      })
    );
    expect(toastSpies.success).toHaveBeenCalledWith('تمَّ حفظ الملف في التَّنزيلات', {
      id: 'chat-download',
    });
  });
});

/**
 * A picture is drawn where it sits (ADR-0139): the member attached it to ask
 * about it, so the bubble shows the picture rather than a file name they would
 * have to open to recognise. Every other file stays the chip it always was.
 */
async function openViewerActions(viewer: HTMLElement): Promise<HTMLElement> {
  const trigger = within(viewer).getByRole('button', { name: 'إجراءات الملف' });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.pointerUp(trigger, { button: 0 });
  return await screen.findByRole('menu');
}

describe('ChatThreadView pictures', () => {
  beforeEach(() => {
    hook.messages.current = [];
    thread.current = makeThread('direct');
  });

  it('draws an image inline and leaves a document a chip', async () => {
    api.getChatAttachmentUrl.mockResolvedValueOnce({ url: 'blob:shot' });
    hook.messages.current = [
      {
        ...mineMessage(),
        body: null,
        attachments: [
          {
            id: 'a-1',
            fileName: 'shot.webp',
            mimeType: 'image/webp',
            byteSize: 2_048,
          },
          {
            id: 'a-2',
            fileName: 'تقرير.pdf',
            mimeType: 'application/pdf',
            byteSize: 4_000,
          },
        ],
      },
    ];

    render(<ChatThreadView conversationId="c-1" />);

    const picture = await screen.findByRole('img', { name: 'shot.webp' });
    expect(picture).toHaveAttribute('src', 'blob:shot');
    expect(screen.getByRole('button', { name: 'فتح تقرير.pdf' })).toBeInTheDocument();
  });

  it('keeps the chip when the bytes cannot be read', async () => {
    api.getChatAttachmentUrl.mockResolvedValueOnce(null);
    hook.messages.current = [
      {
        ...mineMessage(),
        body: null,
        attachments: [
          {
            id: 'a-1',
            fileName: 'shot.webp',
            mimeType: 'image/webp',
            byteSize: 2_048,
          },
        ],
      },
    ];

    render(<ChatThreadView conversationId="c-1" />);

    expect(await screen.findByRole('button', { name: 'فتح shot.webp' })).toBeInTheDocument();
  });

  it('opens a file in the in-app viewer instead of handing it to another app', async () => {
    hook.messages.current = [
      {
        ...mineMessage(),
        body: null,
        attachments: [
          {
            id: 'a-1',
            fileName: 'تقرير.pdf',
            mimeType: 'application/pdf',
            byteSize: 4_000,
          },
        ],
      },
    ];

    render(<ChatThreadView conversationId="c-1" />);
    fireEvent.click(screen.getByRole('button', { name: 'فتح تقرير.pdf' }));

    const viewer = await screen.findByRole('dialog', { name: 'تقرير.pdf' });
    const menu = await openViewerActions(viewer);
    expect(within(menu).getByRole('menuitem', { name: 'تنزيل' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'إرسال إلى محادثة' })).toBeInTheDocument();
  });

  it('opens a generated picture in the same reader with its toolbar', async () => {
    hook.messages.current = [
      {
        ...mineMessage(),
        senderKind: 'agent',
        body: 'صورة من التطبيق',
        media: [
          {
            kind: 'image',
            url: '/api/chats/media?conversationId=c-1&path=generated.webp',
            mimeType: 'image/webp',
          },
        ],
      },
    ];

    render(<ChatThreadView conversationId="c-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'فتح صورة منشأة.webp' }));

    const viewer = await screen.findByRole('dialog', { name: 'صورة منشأة.webp' });
    const menu = await openViewerActions(viewer);
    expect(within(menu).getByRole('menuitem', { name: 'تنزيل' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'إرسال إلى محادثة' })).toBeInTheDocument();
  });
});

/**
 * Every file that opens is a door into the same reader (#2233): the preview says
 * what the file is before the tap, and the tap carries its name and its toolbar
 * with it. Audio is the exception: it stays in the bubble and plays there, with
 * a download action where the expand button used to be (ADR-0254). The bubbles
 * are drawn by the shared list, so this covers the thread's wiring of `onOpen`
 * to `FileViewer`.
 */
describe('ChatThreadView file previews', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const cases: Array<[string, ChatAttachment, string]> = [
    [
      'a picture',
      { id: 'p-1', fileName: 'shot.webp', mimeType: 'image/webp', byteSize: 2_048 },
      'shot.webp',
    ],
    [
      'a video',
      { id: 'p-2', fileName: 'clip.mp4', mimeType: 'video/mp4', byteSize: 900_000 },
      'clip.mp4',
    ],
    [
      'a PDF',
      { id: 'p-5', fileName: 'تقرير.pdf', mimeType: 'application/pdf', byteSize: 4_000 },
      'تقرير.pdf',
    ],
    [
      'a document',
      {
        id: 'p-6',
        fileName: 'خطة.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        byteSize: 8_000,
      },
      'خطة.docx',
    ],
    [
      'a code file',
      { id: 'p-7', fileName: 'index.ts', mimeType: 'text/plain', byteSize: 1_200 },
      'index.ts',
    ],
    [
      'an archive',
      { id: 'p-8', fileName: 'أرشيف.zip', mimeType: 'application/zip', byteSize: 3_000 },
      'أرشيف.zip',
    ],
  ];

  beforeEach(() => {
    hook.messages.current = [];
    thread.current = makeThread('direct');
  });

  it.each(cases)(
    'previews %s and opens it in the reader with its toolbar',
    async (_kind, file, name) => {
      hook.messages.current = [
        {
          ...mineMessage(),
          body: null,
          attachments: [file],
        },
      ];

      render(<ChatThreadView conversationId="c-1" />);
      fireEvent.click(await screen.findByRole('button', { name: `فتح ${name}` }));

      const viewer = await screen.findByRole('dialog', { name });
      const menu = await openViewerActions(viewer);
      expect(within(menu).getByRole('menuitem', { name: 'تنزيل' })).toBeInTheDocument();
      expect(within(menu).getByRole('menuitem', { name: 'إرسال إلى محادثة' })).toBeInTheDocument();
    }
  );

  it('keeps a voice note and other audio in the bubble instead of the reader', async () => {
    // The card reads metadata on its own tick; keep it steady while the row
    // paints, as a real member's thread does.
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    api.getChatAttachmentUrl.mockResolvedValue({ url: 'blob:song' });
    hook.messages.current = [
      {
        ...mineMessage(),
        body: null,
        attachments: [
          {
            id: 'p-3',
            fileName: 'voice.wav',
            mimeType: 'audio/wav',
            byteSize: 48_000,
          },
          {
            id: 'p-4',
            fileName: 'song.mp3',
            mimeType: 'audio/mpeg',
            byteSize: 800_000,
          },
        ],
      },
    ];

    render(<ChatThreadView conversationId="c-1" />);

    expect(await screen.findByRole('slider', { name: 'رسالة صوتيَّة' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'فتح voice.wav' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'فتح song.mp3' })).toBeNull();
    expect(screen.getByRole('button', { name: 'إجراءات الملف رسالة صوتيَّة' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إجراءات الملف song.mp3' })).toBeInTheDocument();
    expect(screen.getByText('song.mp3')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

/**
 * One back control, and it is the app's: the thread header is the only back
 * affordance on this page (`SecondaryHeader` stands down). It pops the entry the
 * thread was opened from, and when there is none it *replaces* itself with the
 * chats tab — never pushes, which is what let the tab and the thread trade
 * places under repeated presses.
 */
describe('ChatThreadView back control', () => {
  beforeEach(() => {
    resetInAppNavigation();
    thread.current = makeThread('direct');
    nav.back.mockReset();
    nav.replace.mockReset();
    nav.push.mockReset();
  });

  it('replaces itself with the chats tab when the thread was opened cold', () => {
    recordPathname('/chats/c-1');
    render(<ChatThreadView conversationId="c-1" />);

    fireEvent.click(screen.getByRole('button', { name: 'العودة إلى المحادثات' }));

    expect(nav.replace).toHaveBeenCalledWith('/chats');
    expect(nav.back).not.toHaveBeenCalled();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('pops the page the thread was opened from', () => {
    recordPathname('/notifications');
    noteNavigation('push', '/chats/c-1');
    recordPathname('/chats/c-1');
    render(<ChatThreadView conversationId="c-1" />);

    fireEvent.click(screen.getByRole('button', { name: 'العودة إلى المحادثات' }));

    expect(nav.back).toHaveBeenCalledTimes(1);
    expect(nav.replace).not.toHaveBeenCalled();
    expect(nav.push).not.toHaveBeenCalled();
  });
});

/**
 * A refused write is a sentence, not a silent screen (#844): the hook answers
 * `false`/a sentence, and the view is what keeps the draft, keeps the editor
 * open, and takes the spinner off a dialog whose write rejected.
 */
describe('ChatThreadView refused writes', () => {
  beforeEach(() => {
    hook.messages.current = [];
    hook.send.mockReset();
    hook.edit.mockReset();
    hook.remove.mockReset();
    thread.current = makeThread('direct');
  });

  it('keeps the draft when the send is refused', async () => {
    hook.send.mockResolvedValue(false);
    render(<ChatThreadView conversationId="c-1" />);

    const composer = screen.getByRole('textbox', { name: 'نص الرسالة' });
    fireEvent.change(composer, { target: { value: 'سلام' } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));

    await waitFor(() => expect(hook.send).toHaveBeenCalledWith('سلام', [], []));
    expect(composer).toHaveValue('سلام');
  });

  it('keeps the composer in edit mode when the edit is refused', async () => {
    hook.messages.current = [mineMessage()];
    hook.edit.mockResolvedValue(false);
    render(<ChatThreadView conversationId="c-1" />);

    fireEvent.click(screen.getByRole('button', { name: 'تعديل الرسالة' }));
    const composer = screen.getByRole('textbox', { name: 'نص الرسالة' });
    expect(composer).toHaveValue('الرسالة الأصلية');
    fireEvent.change(composer, { target: { value: 'نص معدّل' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    await waitFor(() => expect(hook.edit).toHaveBeenCalledWith('m-1', 'نص معدّل'));
    expect(screen.getByRole('button', { name: 'حفظ' })).toBeInTheDocument();
  });

  /**
   * A save ends the edit the way Cancel does, minus the discard (ADR-0248,
   * decision 3): the row takes the new body, and the field is the composer's
   * again rather than a copy of the line that was just saved.
   */
  it('empties the composer once a saved edit has nothing to give back', async () => {
    hook.messages.current = [mineMessage()];
    hook.edit.mockResolvedValue(true);
    render(<ChatThreadView conversationId="c-1" />);

    fireEvent.click(screen.getByRole('button', { name: 'تعديل الرسالة' }));
    const composer = screen.getByRole('textbox', { name: 'نص الرسالة' });
    fireEvent.change(composer, { target: { value: 'نص معدّل' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    await waitFor(() => expect(hook.edit).toHaveBeenCalledWith('m-1', 'نص معدّل'));
    expect(composer).toHaveValue('');
    // The row is no longer being edited: the row's pencil is back and the
    // Save button is gone.
    expect(screen.getByRole('button', { name: 'تعديل الرسالة' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'حفظ' })).toBeNull();
  });

  it('gives back the unsent draft once an edit is saved', async () => {
    hook.messages.current = [mineMessage()];
    hook.edit.mockResolvedValue(true);
    render(<ChatThreadView conversationId="c-1" />);

    const composer = screen.getByRole('textbox', { name: 'نص الرسالة' });
    fireEvent.change(composer, { target: { value: 'مسودة لم تُرسل' } });
    fireEvent.click(screen.getByRole('button', { name: 'تعديل الرسالة' }));
    expect(composer).toHaveValue('الرسالة الأصلية');
    fireEvent.change(composer, { target: { value: 'نص معدّل' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    await waitFor(() => expect(hook.edit).toHaveBeenCalledWith('m-1', 'نص معدّل'));
    expect(composer).toHaveValue('مسودة لم تُرسل');
  });

  it('gives back the unsent draft when an edit is cancelled', () => {
    hook.messages.current = [mineMessage()];
    render(<ChatThreadView conversationId="c-1" />);

    const composer = screen.getByRole('textbox', { name: 'نص الرسالة' });
    fireEvent.change(composer, { target: { value: 'مسودة لم تُرسل' } });
    fireEvent.click(screen.getByRole('button', { name: 'تعديل الرسالة' }));
    expect(screen.getByRole('textbox', { name: 'نص الرسالة' })).toHaveValue('الرسالة الأصلية');
    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));

    expect(screen.getByRole('textbox', { name: 'نص الرسالة' })).toHaveValue('مسودة لم تُرسل');
    expect(hook.edit).not.toHaveBeenCalled();
  });

  it('closes the delete dialog and reports the refusal when the delete rejects', async () => {
    hook.messages.current = [mineMessage()];
    hook.remove.mockRejectedValue(new Error('تعذّر حذف الرسالة'));
    render(<ChatThreadView conversationId="c-1" />);

    fireEvent.click(screen.getByRole('button', { name: 'حذف الرسالة' }));
    fireEvent.click(screen.getByRole('button', { name: 'حذف' }));

    await waitFor(() =>
      expect(
        screen.queryByText('ستُحذف الرسالة من عند الطرفين، وتبقى آثارها في المحادثة.')
      ).toBeNull()
    );
    expect(screen.getByRole('alert')).toHaveTextContent('تعذّر حذف الرسالة');
  });
});

/**
 * The assistant (#817): one thread, a text-only composer, and three states that
 * are sentences rather than failures — no provider key, a Free member, and a day
 * whose allowance is spent.
 */
describe('ChatThreadView assistant', () => {
  const PRO_ALLOWANCE = {
    plan: 'pro' as const,
    member: { used: 1, cap: 40 },
    project: { used: 2, limit: 200 },
    resetsAt: '2026-11-03T00:00:00.000Z',
    apps: { used: 0, cap: 0, connected: 0 },
    coding: { used: 0, cap: 0, runnerMinutes: 15, connected: false },
  };

  function agentThread(): ChatThread {
    const base = makeThread('agent');
    return {
      ...base,
      title: 'نور',
      counterpart: null,
      participants: base.me ? [base.me] : [],
    };
  }

  beforeEach(() => {
    hook.messages.current = [];
    thread.current = agentThread();
    api.getChatAssistant.mockReset();
    api.streamChatAgentTurn.mockReset();
    api.getChatAssistant.mockResolvedValue({ available: true, allowance: PRO_ALLOWANCE });
    transport.uploadChatAttachment.mockReset();
    transport.removeChatAttachmentObjects.mockReset();
    drafts.read.mockReset().mockResolvedValue(null);
    drafts.save.mockReset();
    drafts.clear.mockReset();
    toastSpies.info.mockClear();
    toastSpies.error.mockClear();
  });

  it('opens the thread as a live log, so a landing answer is announced', () => {
    const view = render(<ChatThreadView conversationId="c-1" />);

    // The full-page thread and the floating panel draw one list (#1562), and
    // the list owns the announcement: the thread may not be the silent door.
    const log = view.container.querySelector(
      '[data-chat-list] > div[role="log"][aria-live="polite"]'
    );
    expect(log).not.toBeNull();
  });

  it('gives the assistant the same composer as a member thread', async () => {
    render(<ChatThreadView conversationId="c-1" />);

    expect(await screen.findByRole('textbox', { name: 'اكتب سؤالك...' })).toBeInTheDocument();
    // ADR-0127: one row, so the paperclip and the microphone beside it are the
    // same controls in both threads.
    expect(screen.getByRole('button', { name: 'إرفاق ملف' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تسجيل رسالة صوتيَّة' })).toBeInTheDocument();
  });

  /**
   * An assistant thread's pick is uploaded and written to the draft when it is
   * made, exactly as the member thread's is (#2421): the send then reaches the
   * turn with the stored descriptor and does not upload the bytes twice.
   */
  it('stages a pick on the draft at once and sends its stored object', async () => {
    const uploaded = {
      storagePath: 'c-1/uuid/note.txt',
      fileName: 'note.txt',
      mimeType: 'text/plain',
      byteSize: 3,
    };
    transport.uploadChatAttachment.mockResolvedValue(uploaded);
    drafts.save.mockResolvedValue({
      body: '',
      attachments: [uploaded],
      updatedAt: '2026-12-12T10:00:00.000Z',
      conversationId: null,
    });
    api.streamChatAgentTurn.mockResolvedValue(undefined);

    render(<ChatThreadView conversationId="c-1" />);
    await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['abc'], 'note.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(transport.uploadChatAttachment).toHaveBeenCalledWith('c-1', file));
    await waitFor(() =>
      expect(drafts.save).toHaveBeenCalledWith('chat:c-1', undefined, [uploaded])
    );

    fireEvent.click(screen.getByRole('button', { name: 'إرسال السؤال' }));

    await waitFor(() => expect(api.streamChatAgentTurn).toHaveBeenCalled());
    expect(api.streamChatAgentTurn.mock.calls[0]?.[3]).toEqual([uploaded]);
    expect(transport.uploadChatAttachment).toHaveBeenCalledTimes(1);
  });

  it('keeps an offline pick staged without a failure banner', async () => {
    const { ChatAttachmentUploadError } =
      await import('@/frontend/transport/supabase/chat-attachments');
    transport.uploadChatAttachment.mockRejectedValue(
      new ChatAttachmentUploadError('تعذّر رفع الملف', { network: true })
    );
    drafts.read.mockResolvedValue(null);
    render(<ChatThreadView conversationId="c-1" />);
    await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['abc'], 'offline.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(transport.uploadChatAttachment).toHaveBeenCalledWith('c-1', file));
    expect(await screen.findByRole('button', { name: 'إزالة offline.pdf' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps a single tile while the draft save is still in flight', async () => {
    const uploaded = {
      storagePath: 'c-1/uuid/note.txt',
      fileName: 'note.txt',
      mimeType: 'text/plain',
      byteSize: 3,
    };
    transport.uploadChatAttachment.mockResolvedValue(uploaded);
    let finishSave: (value: {
      body: string;
      attachments: (typeof uploaded)[];
      updatedAt: string;
      conversationId: null;
    }) => void = () => undefined;
    drafts.save.mockReturnValue(
      new Promise((resolve) => {
        finishSave = resolve;
      })
    );

    render(<ChatThreadView conversationId="c-1" />);
    await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['abc'], 'note.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() =>
      expect(drafts.save).toHaveBeenCalledWith('chat:c-1', undefined, [uploaded])
    );
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'إزالة note.txt' })).toHaveLength(1)
    );

    finishSave({
      body: '',
      attachments: [uploaded],
      updatedAt: '2026-12-12T10:00:00.000Z',
      conversationId: null,
    });
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'إزالة note.txt' })).toHaveLength(1)
    );
  });

  it('keeps one tile and rolls back the optimistic draft when saving the draft fails', async () => {
    const uploaded = {
      storagePath: 'c-1/uuid/note.txt',
      fileName: 'note.txt',
      mimeType: 'text/plain',
      byteSize: 3,
    };
    transport.uploadChatAttachment.mockResolvedValue(uploaded);
    drafts.save.mockRejectedValue(new Error('حدث خطأ غير متوقع. الرجاء المحاولة مرة أخرى.'));

    render(<ChatThreadView conversationId="c-1" />);
    await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['abc'], 'note.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'حدث خطأ غير متوقع. الرجاء المحاولة مرة أخرى.'
      )
    );
    expect(transport.removeChatAttachmentObjects).toHaveBeenCalledWith([uploaded.storagePath]);
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'إزالة note.txt' })).toHaveLength(1)
    );
    expect(await screen.findByRole('button', { name: 'فتح note.txt' })).toBeInTheDocument();
  });

  it('gives a Free member a limited allowance instead of a wall', async () => {
    api.getChatAssistant.mockResolvedValue({
      available: true,
      allowance: { ...PRO_ALLOWANCE, plan: 'free', member: { used: 9, cap: 10 } },
    });

    render(<ChatThreadView conversationId="c-1" />);

    expect(await screen.findByRole('textbox', { name: 'اكتب سؤالك...' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'ترقية الخطة' })).toBeNull();
    // The count is the plan gate's, and it is the free day's own numbers. It
    // arrives with the allowance read, after the field has already mounted.
    await waitFor(() =>
      expect(toastSpies.info).toHaveBeenCalledWith('المتبقي اليوم: 1 من 10', expect.anything())
    );
  });

  it('names the spent day instead of drawing a composer', async () => {
    api.getChatAssistant.mockResolvedValue({
      available: true,
      allowance: { ...PRO_ALLOWANCE, plan: 'free', member: { used: 10, cap: 10 } },
    });

    render(<ChatThreadView conversationId="c-1" />);

    expect(await screen.findByText(/وصلت إلى حد اليوم/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('says the assistant is unavailable when no provider key is configured', async () => {
    api.getChatAssistant.mockResolvedValue({ available: false, allowance: PRO_ALLOWANCE });

    render(<ChatThreadView conversationId="c-1" />);

    expect(await screen.findByText('المحادثة غير متاحة حالياً.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('asks the server and clears the draft once the answer lands', async () => {
    api.streamChatAgentTurn.mockResolvedValue(undefined);

    render(<ChatThreadView conversationId="c-1" />);

    const box = await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });
    fireEvent.change(box, { target: { value: 'ما هو الذكاء الاصطناعي؟' } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال السؤال' }));

    await waitFor(() =>
      expect(api.streamChatAgentTurn).toHaveBeenCalledWith(
        'c-1',
        'ما هو الذكاء الاصطناعي؟',
        expect.any(Function),
        [],
        null,
        expect.any(AbortSignal)
      )
    );
    await waitFor(() => expect(box).toHaveValue(''));
  });

  it('says what نور is doing in the header for the whole turn', async () => {
    let release: () => void = () => {};
    api.streamChatAgentTurn.mockImplementation(
      async (_id: string, _body: string, onEvent: (event: unknown) => void) => {
        onEvent({ type: 'phase', phase: 'thinking' });
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
    );

    render(<ChatThreadView conversationId="c-1" />);

    const box = await screen.findByRole('textbox', { name: 'اكتب سؤالك...' });
    fireEvent.change(box, { target: { value: 'مرحباً' } });
    fireEvent.click(screen.getByRole('button', { name: 'إرسال السؤال' }));

    // The phase is in the header and in the list, where the answer will land:
    // a turn with no text yet still has a line in both places. Only the list's
    // log speaks, so the turn is announced once rather than twice.
    const lines = await screen.findAllByText(/تُفكِّر الآن/);
    expect(lines).toHaveLength(2);
    expect(lines[0]?.closest('[aria-live]')).toBeNull();
    expect(
      lines[1]?.closest('[data-chat-list] > div[role="log"][aria-live="polite"]')
    ).not.toBeNull();

    await act(async () => {
      release();
    });
    await waitFor(() => expect(screen.queryAllByText(/تُفكِّر الآن/)).toHaveLength(0));
  });
});

/**
 * The assistant proposes, the member confirms (#818). The card is the whole
 * surface: the tool in the member's words, the two answers, and — once
 * resolved — what the service said, including a refusal's own sentence.
 */
describe('ChatThreadView proposals', () => {
  function proposalFor(action: Partial<ChatAgentAction> = {}): ChatAgentAction {
    return {
      id: 'action-1',
      conversationId: 'c-1',
      messageId: 'm-1',
      tool: 'record_expense',
      args: { amount: 12.5, currency: 'USD' },
      status: 'proposed',
      result: null,
      createdAt: '2026-11-02T08:00:00.000Z',
      resolvedAt: null,
      resolvedBy: null,
      ...action,
    };
  }

  beforeEach(() => {
    const base = makeThread('agent');
    thread.current = { ...base, title: 'نور', counterpart: null };
    hook.messages.current = [
      {
        id: 'm-1',
        conversationId: 'c-1',
        senderId: null,
        senderKind: 'agent',
        body: 'تسجيل مصروف — 12.5 USD',
        replyToId: null,
        editedAt: null,
        deletedAt: null,
        createdAt: '2026-11-02T08:00:00.000Z',
        attachments: [],
        replyTo: null,
      },
    ];
    hook.actions.current = [proposalFor()];
    hook.resolveAction.mockReset().mockResolvedValue(null);
  });

  it('draws the proposal and asks the server on تأكيد', async () => {
    render(<ChatThreadView conversationId="c-1" />);

    expect(screen.getByText('تسجيل مصروف — 12.5 USD')).toBeInTheDocument();
    expect(screen.getByText('بانتظار تأكيدك')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد' }));

    await waitFor(() => expect(hook.resolveAction).toHaveBeenCalledWith('action-1', 'confirm'));
  });

  it('declines without confirming', async () => {
    render(<ChatThreadView conversationId="c-1" />);

    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));

    await waitFor(() => expect(hook.resolveAction).toHaveBeenCalledWith('action-1', 'reject'));
  });

  it('draws a resolved action with what became of it', () => {
    hook.actions.current = [
      proposalFor({ status: 'applied', result: { result: { expense_id: 'e-1' } } }),
    ];

    render(<ChatThreadView conversationId="c-1" />);

    expect(screen.getByText('تمَّ التَّنفيذ')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'تأكيد' })).toBeNull();
  });

  it('draws a refusal as the service’s reason', () => {
    hook.actions.current = [
      proposalFor({ status: 'failed', result: { error: 'بلغت حدّ الخطة لهذا الشهر' } }),
    ];

    render(<ChatThreadView conversationId="c-1" />);

    expect(screen.getByText('لم يُنفَّذ')).toBeInTheDocument();
    expect(screen.getByText('بلغت حدّ الخطة لهذا الشهر')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'تأكيد' })).toBeNull();
  });
});

/**
 * The page is Arabic, so a line has to say which edge it starts from: the field
 * takes its direction from what is typed, and every line of a mixed message
 * takes its own (ADR-0190).
 */
describe('ChatThreadView direction', () => {
  beforeEach(() => {
    hook.messages.current = [];
    hook.actions.current = [];
    hook.loading.current = false;
    thread.current = makeThread('direct');
  });

  it('lets the field follow the language being typed, per line', () => {
    render(<ChatThreadView conversationId="c-1" />);

    // The field's own direction lives in `ChatField` (ADR-0190/0193); what the
    // thread owns is that the row still draws one, named for the member.
    expect(screen.getByRole('textbox', { name: 'نص الرسالة' })).toBeInTheDocument();
  });

  it('gives the bubble and the reply it quotes the same rule', () => {
    hook.messages.current = [
      {
        ...mineMessage(),
        body: 'Hey there',
        replyTo: { ...mineMessage(), id: 'm-0', body: 'الرسالة الأصلية' },
      },
    ];

    render(<ChatThreadView conversationId="c-1" />);

    expect(screen.getByText('Hey there')).toHaveAttribute('dir', 'auto');
    expect(screen.getByText('Hey there')).toHaveClass('bidi-lines');
    expect(screen.getByText('الرسالة الأصلية')).toHaveAttribute('dir', 'auto');
  });
});
