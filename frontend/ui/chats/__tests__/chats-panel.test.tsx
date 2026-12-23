import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import type { ChatAgentPhase, ChatConversationSummary, ChatPeer } from '@/shared/contracts/chat';

const navigation = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => navigation }));

// The avatar is what is under test, not Next's optimizer.
vi.mock('next/image', () => ({
  default: ({ src, alt, className }: { src: string; alt: string; className?: string }) => (
    <img src={src} alt={alt} className={className} />
  ),
}));

const hooks = vi.hoisted(() => ({
  threads: [] as ChatConversationSummary[],
  /** The list has answered; a false value is a read still out (#2139). */
  answered: true,
  start: vi.fn(),
  respond: vi.fn(),
}));

/** How many times each direct row's avatar was drawn, for the memo assertion. */
const avatarRenders = vi.hoisted(() => new Map<string, number>());

vi.mock('@/frontend/ui/shared/presence-avatar', () => ({
  PresenceAvatar: ({ name, avatarUrl }: { name: string; avatarUrl: string | null }) => {
    avatarRenders.set(name, (avatarRenders.get(name) ?? 0) + 1);
    return <img src={avatarUrl ?? ''} alt={name} />;
  },
}));

vi.mock('@/frontend/state/chats/use-chat-threads', () => ({
  useChatThreads: () => ({
    threads: hooks.threads,
    unreadCount: 0,
    isLoading: false,
    painted: true,
    answered: hooks.answered,
    error: null,
    nextCursor: null,
    loadMore: vi.fn(),
    refresh: vi.fn(),
    respond: hooks.respond,
    start: hooks.start,
  }),
}));

/** Presence and the assistant's live turn are streams under test elsewhere. */
const live = vi.hoisted(() => {
  /**
   * The real hook memoizes one ref callback per conversation (#2262), and that
   * stability is half of what lets a memoized row skip a presence tick, so the
   * stand-in keeps the same shape rather than minting a function per render.
   */
  const watch = new Map<string, (node: HTMLElement | null) => void>();
  return {
    presence: {} as Record<string, 'typing' | 'recording'>,
    assistantPhase: null as ChatAgentPhase | null,
    observe: (id: string) => {
      const known = watch.get(id);
      if (known) return known;
      const ref = (_node: HTMLElement | null) => {};
      watch.set(id, ref);
      return ref;
    },
  };
});

vi.mock('@/frontend/state/chats/use-chat-presence-list', () => ({
  // The list's own refs are what decide a row's channel; presence behaviour is
  // under test in `use-chat-presence-list.test.tsx`.
  useChatPresenceList: () => ({ presence: live.presence, observe: live.observe }),
}));

vi.mock('@/frontend/state/chats/assistant-turn', () => ({
  useAssistantPhase: () => live.assistantPhase,
}));

const api = vi.hoisted(() => ({
  startAssistantChat: vi.fn(),
}));

vi.mock('@/frontend/api/chats', () => ({
  startAssistantChat: api.startAssistantChat,
}));

const session = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  isLoading: false,
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({
    user: session.user,
    isLoading: session.isLoading,
    assistantName: 'نور',
    assistantVoice: 'feminine',
    assistantAvatarUrl: null,
  }),
}));

import { ChatsPanel } from '@/frontend/ui/chats/chats-panel';

const PEER: ChatPeer = {
  id: 'peer-1',
  username: 'alber-tabsi',
  name: 'Alber Tabsi',
  avatarUrl: 'https://lh3.googleusercontent.com/a/peer-photo=s96-c',
  verified: true,
};

const THREAD: ChatConversationSummary = {
  id: 'c-1',
  kind: 'direct',
  status: 'active',
  title: PEER.name!,
  counterpart: PEER,
  myStatus: 'active',
  lastMessage: null,
  unreadCount: 0,
  openActions: 0,
  lastMessageAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
};

const GROUP: ChatConversationSummary = {
  id: 'g-1',
  kind: 'group',
  status: 'active',
  title: 'فريق التصميم',
  counterpart: null,
  myStatus: 'active',
  lastMessage: null,
  unreadCount: 0,
  openActions: 0,
  lastMessageAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
};

const ASSISTANT: ChatConversationSummary = {
  id: 'a-1',
  kind: 'agent',
  status: 'active',
  title: 'نور',
  counterpart: null,
  myStatus: 'active',
  lastMessage: null,
  unreadCount: 0,
  openActions: 0,
  lastMessageAt: null,
  createdAt: '2026-11-01T00:00:00.000Z',
};

/** A specialist thread: an agent with a catalogue key, named by its title. */
const SPECIALIST: ChatConversationSummary = {
  id: 's-1',
  kind: 'agent',
  status: 'active',
  title: 'طبيب أسنان',
  specialistKey: 'dentist',
  counterpart: null,
  myStatus: 'active',
  lastMessage: null,
  unreadCount: 0,
  openActions: 0,
  lastMessageAt: '2026-11-02T00:00:00.000Z',
  createdAt: '2026-11-02T00:00:00.000Z',
};

/**
 * The member's own picture is the row's identity: the directory hands it over as
 * `avatarUrl` (ADR-0088), so a list that only draws initials has dropped half of
 * what it was given.
 */
describe('ChatsPanel', () => {
  beforeEach(() => {
    hooks.threads = [];
    hooks.answered = true;
    hooks.start.mockReset().mockResolvedValue('c-1');
    hooks.respond.mockReset().mockResolvedValue(null);
    api.startAssistantChat.mockReset().mockResolvedValue({ success: true, conversationId: 'a-1' });
    navigation.push.mockReset();
    live.presence = {};
    live.assistantPhase = null;
    avatarRenders.clear();
    session.user = { id: 'user-1' };
    session.isLoading = false;
  });

  it('keeps the skeleton, not the empty sentence, while the list has not answered (#2139)', () => {
    hooks.threads = [];
    hooks.answered = false;

    render(<ChatsPanel />);

    expect(screen.getByLabelText('جاري التَّحميل...')).toBeInTheDocument();
    expect(screen.queryByText('لا توجد محادثات بعد')).not.toBeInTheDocument();
  });

  it('draws a thread peer’s picture', () => {
    hooks.threads = [THREAD];
    render(<ChatsPanel />);

    expect(screen.getByRole('img', { name: PEER.name! })).toHaveAttribute('src', PEER.avatarUrl);
  });

  it('badges the general assistant like a specialist', () => {
    hooks.threads = [ASSISTANT];
    render(<ChatsPanel />);

    expect(screen.getAllByText('عام').length).toBeGreaterThan(0);
  });

  it('draws a group header as a band with a count chip, above its rows', () => {
    hooks.threads = [
      { ...SPECIALIST, id: 's-2' },
      { ...SPECIALIST, id: 's-3' },
    ];
    render(<ChatsPanel />);

    const header = document.querySelector('[data-visual="chat-group-header"]');
    expect(header).not.toBeNull();
    expect(header).toHaveTextContent('2 محادثة');
  });

  /**
   * The live line takes the preview's place while it lasts, the way Telegram and
   * WhatsApp draw it — one row, one sentence, and the last message is back the
   * moment the peer stops (ADR-0165).
   */
  it('replaces the last line while the peer writes, and names a recording', () => {
    hooks.threads = [THREAD];
    live.presence = { 'c-1': 'typing' };
    const view = render(<ChatsPanel />);

    expect(screen.getByText('يكتب الآن')).toBeInTheDocument();
    expect(screen.queryByText('لا رسائل بعد')).toBeNull();

    live.presence = { 'c-1': 'recording' };
    view.rerender(<ChatsPanel />);
    expect(screen.getByText('يُسجِّل رسالة صوتيَّة')).toBeInTheDocument();
  });

  /**
   * The row names the file's own kind with its glyph instead of the
   * generic «مرفق» it used to print for every attachment, and counts a set.
   */
  it('names an attachment’s kind with a glyph, and counts several files', () => {
    hooks.threads = [
      {
        ...THREAD,
        lastMessage: {
          body: null,
          senderKind: 'user',
          createdAt: '2026-12-12T10:00:00.000Z',
          hasAttachments: true,
          attachmentMimeTypes: ['image/png'],
        },
      },
    ];
    const view = render(<ChatsPanel />);

    expect(screen.getByText('صورة').closest('p')?.querySelector('svg')).not.toBeNull();

    hooks.threads = [
      {
        ...THREAD,
        lastMessage: {
          body: null,
          senderKind: 'user',
          createdAt: '2026-12-12T10:00:00.000Z',
          hasAttachments: true,
          attachmentMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
        },
      },
    ];
    view.rerender(<ChatsPanel />);
    expect(screen.getByText('3 صور')).toBeInTheDocument();
  });

  it('draws a location and a drawing instead of an empty preview', () => {
    hooks.threads = [
      {
        ...THREAD,
        lastMessage: {
          body: null,
          senderKind: 'user',
          createdAt: '2026-12-12T10:00:00.000Z',
          hasAttachments: false,
          hasLocation: true,
        },
      },
    ];
    const view = render(<ChatsPanel />);

    expect(screen.getByText('موقع')).toBeInTheDocument();

    hooks.threads = [
      {
        ...ASSISTANT,
        lastMessage: {
          body: null,
          senderKind: 'agent',
          createdAt: '2026-12-12T10:00:00.000Z',
          hasAttachments: false,
          hasVisual: true,
        },
      },
    ];
    view.rerender(<ChatsPanel />);
    expect(screen.getByText('رسم')).toBeInTheDocument();
  });

  it('draws an assistant’s reply without the old name prefix', () => {
    hooks.threads = [
      {
        ...ASSISTANT,
        lastMessage: {
          body: 'مرحباً بك',
          senderKind: 'agent',
          createdAt: '2026-12-12T10:00:00.000Z',
          hasAttachments: false,
        },
      },
    ];
    render(<ChatsPanel />);

    expect(screen.getByText('مرحباً بك')).toBeInTheDocument();
    expect(screen.queryByText('نور: مرحباً بك')).toBeNull();
  });

  /**
   * The member's own unsent words are the row's line while they exist: the
   * draft replaces the last message even when it is unread, and a live typing
   * line still wins over it.
   */
  it('draws the member’s draft before the last line, under a live typing line', () => {
    hooks.threads = [
      {
        ...THREAD,
        myDraft: { body: 'سأرسل لاحقاً' },
        lastMessage: {
          body: 'آخر سطر',
          senderKind: 'user',
          createdAt: '2026-12-12T10:00:00.000Z',
          hasAttachments: false,
        },
      },
    ];
    const view = render(<ChatsPanel />);

    expect(screen.getByText('مسودَّة:')).toBeInTheDocument();
    expect(screen.getByText('سأرسل لاحقاً')).toBeInTheDocument();
    expect(screen.queryByText('آخر سطر')).toBeNull();

    live.presence = { 'c-1': 'typing' };
    view.rerender(<ChatsPanel />);
    expect(screen.getByText('يكتب الآن')).toBeInTheDocument();
    expect(screen.queryByText('سأرسل لاحقاً')).toBeNull();
  });

  it('draws a files-only draft as the kind it staged', () => {
    hooks.threads = [
      {
        ...THREAD,
        myDraft: { body: '', attachmentMimeTypes: ['image/png', 'image/jpeg'] },
        lastMessage: {
          body: 'آخر سطر',
          senderKind: 'user',
          createdAt: '2026-12-12T10:00:00.000Z',
          hasAttachments: false,
        },
      },
    ];
    render(<ChatsPanel />);

    expect(screen.getByText('مسودَّة:')).toBeInTheDocument();
    expect(screen.getByText('صورتان')).toBeInTheDocument();
    expect(screen.queryByText('آخر سطر')).toBeNull();
  });

  it('says what نور is genuinely doing while its turn is still running', () => {
    hooks.threads = [ASSISTANT];
    live.assistantPhase = { kind: 'typing' };
    const view = render(<ChatsPanel />);

    expect(screen.getByText(/تكتب الآن/)).toBeInTheDocument();

    live.assistantPhase = {
      kind: 'tool',
      name: 'list_certificates',
      activity: { feminine: 'تقرأ شهاداتك', masculine: 'يقرأ شهاداتك' },
    };
    view.rerender(<ChatsPanel />);
    expect(screen.getByText(/تقرأ شهاداتك/)).toBeInTheDocument();
  });

  it('says a proposal is waiting, from the server’s own count', () => {
    hooks.threads = [{ ...ASSISTANT, openActions: 1 }];
    render(<ChatsPanel />);

    expect(screen.getByText('بانتظار موافقتك')).toBeInTheDocument();
  });

  /**
   * #1860: the audit measured four threads and five messages in 25 days behind
   * this picker, so the member search moved to the member's profile. The tab's
   * first screen is the assistant and the threads the member already has: no
   * «محادثة جديدة» control, no search field, no picker panel to announce.
   */
  it('offers no member search and no new-chat action', () => {
    render(<ChatsPanel />);

    expect(screen.queryByRole('button', { name: /محادثة جديدة/ })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'البحث عن عضو' })).toBeNull();
    expect(document.getElementById('chats-new-conversation-panel')).toBeNull();
  });

  /**
   * Group threads are hidden with the group feature: a row the member can no
   * longer open is a row that lies.
   */
  it('draws no group thread', () => {
    hooks.threads = [GROUP, THREAD];
    render(<ChatsPanel />);

    expect(screen.queryByText('فريق التصميم')).not.toBeInTheDocument();
    expect(screen.getByText(PEER.name!)).toBeInTheDocument();
  });

  /**
   * The assistant is Pro-only on the site's own terms (#819): the allowance says
   * what a turn costs, and a cap of zero is the plan saying no. The row is then a
   * statement with a way to upgrade, not a control that opens a thread which
   * refuses every question.
   */
  /**
   * The assistant is the product's selling point and its thread is older than
   * most conversations, so `last_message_at` order put it wherever the member's
   * friends happened to leave it. It is the first row now, above the requests
   * and the open threads, whatever the input order is.
   */
  it('pins the assistant above every other thread', () => {
    hooks.threads = [
      THREAD,
      GROUP,
      {
        ...THREAD,
        id: 'agent-1',
        kind: 'agent',
        title: 'نور',
        counterpart: null,
        lastMessageAt: '2026-10-01T00:00:00.000Z',
        createdAt: '2026-10-01T00:00:00.000Z',
      },
    ];

    render(<ChatsPanel />);

    const rows = screen
      .getAllByRole('link')
      .filter((link) => link.getAttribute('href')?.startsWith('/chats/'));

    expect(rows[0]).toHaveAttribute('href', '/chats/agent-1');
    expect(rows.map((row) => row.getAttribute('href'))).toContain('/chats/c-1');
  });

  /**
   * #2011: the general assistant is the one agent thread with no specialist
   * key. A specialist is its own row, drawn under the title the service wrote
   * from the catalogue, and its presence does not hide the general assistant's
   * entry.
   */
  it('draws a specialist thread with its own name, not the general assistant’s', async () => {
    hooks.threads = [SPECIALIST];

    render(<ChatsPanel />);

    const row = screen.getAllByText('طبيب أسنان').at(-1)?.closest('a');
    expect(row).toHaveAttribute('href', '/chats/s-1');
    // The general assistant is still offered: the member has no general thread.
    expect(await screen.findByRole('button', { name: /نور/ })).toBeInTheDocument();
  });

  /**
   * #2011: the server projects the turn's phase onto the conversation, so a
   * thread reopened (or opened on another device) still says it is working.
   */
  it('draws the server’s genuine turn phase when this device has no live one', () => {
    hooks.threads = [{ ...SPECIALIST, turnPhase: { kind: 'thinking' } }];
    const view = render(<ChatsPanel />);

    expect(screen.getByText(/تُفكِّر الآن/)).toBeInTheDocument();

    hooks.threads = [{ ...SPECIALIST, turnPhase: { kind: 'typing' } }];
    view.rerender(<ChatsPanel />);
    expect(screen.getByText(/تكتب الآن/)).toBeInTheDocument();
  });

  it('opens a draft from the assistant row instead of creating a chat on open', async () => {
    render(<ChatsPanel />);

    fireEvent.click(await screen.findByRole('button', { name: /نور/ }));

    expect(navigation.push).toHaveBeenCalledWith('/chats/new');
    expect(api.startAssistantChat).not.toHaveBeenCalled();
  });

  /**
   * #2303: presence is a stream, and appending to its map must not redraw the
   * whole page. The row whose peer is typing has new words to draw; every other
   * row's props are identical, so a memoized row is skipped whole.
   */
  it('re-renders only the row whose peer started typing', () => {
    const amina: ChatConversationSummary = {
      ...THREAD,
      id: 'c-a',
      title: 'Amina',
      counterpart: { ...PEER, id: 'peer-a', username: 'amina', name: 'Amina' },
    };
    const bilal: ChatConversationSummary = {
      ...THREAD,
      id: 'c-b',
      title: 'Bilal',
      counterpart: { ...PEER, id: 'peer-b', username: 'bilal', name: 'Bilal' },
    };
    hooks.threads = [amina, bilal];

    const view = render(<ChatsPanel />);
    expect(avatarRenders.get('Amina')).toBe(1);
    expect(avatarRenders.get('Bilal')).toBe(1);

    live.presence = { 'c-a': 'typing' };
    view.rerender(<ChatsPanel />);

    expect(screen.getByText('يكتب الآن')).toBeInTheDocument();
    expect(avatarRenders.get('Amina')).toBe(2);
    expect(avatarRenders.get('Bilal')).toBe(1);
  });
});

describe('ChatsPanel guests', () => {
  beforeEach(() => {
    session.user = null;
    session.isLoading = false;
  });

  it('waits on the session instead of flashing the sign-in prompt', () => {
    session.isLoading = true;
    session.user = null;

    render(<ChatsPanel />);

    expect(screen.queryByText('سجِّل الدُّخول لمتابعة محادثاتك')).not.toBeInTheDocument();
    expect(screen.getByLabelText('جاري التَّحميل...')).toBeInTheDocument();
  });

  it('asks a signed-out visitor to sign in, and returns them to the list', () => {
    session.user = null;

    render(<ChatsPanel />);

    expect(screen.getByText('سجِّل الدُّخول لمتابعة محادثاتك')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'تسجيل الدُّخول' })).toHaveAttribute(
      'href',
      `/auth/login?redirect=${encodeURIComponent('/chats')}`
    );
  });
});
