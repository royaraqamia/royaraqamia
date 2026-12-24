import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

// The agent row carries the artifact door (#1952), whose composer navigates
// after a publish; the thread itself needs no router, so this is the only stub.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

// The drawing is read on demand (#2324); the rest of the transport stays real
// for the attachment and presence paths the list also uses.
vi.mock('@/frontend/api/chats', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/frontend/api/chats')>()),
  getChatMessageVisual: vi.fn(),
}));

import { getChatMessageVisual } from '@/frontend/api/chats';
import { ChatMessageList } from '@/frontend/ui/chats/chat-message-list';
import { CHAT_THREAD_COPY } from '@/frontend/ui/chats/chat-thread-copy';
import { formatDaySeparator } from '@/frontend/ui/chats/thread-days';
import type { ChatAssistantState } from '@/frontend/state/chats/use-chat-assistant';
import type { PendingTurn } from '@/frontend/state/chats/pending-turn';
import type { ChatMessage, ChatThread } from '@/shared/contracts/chat';
import type { ChatAgentAction } from '@/shared/contracts/chat-agent-actions';

const QUOTA = {
  fileBytes: 1_000,
  today: { usedBytes: 0, limitBytes: 10_000 },
  total: { usedBytes: 0, limitBytes: 100_000 },
  project: { usedBytes: 0, limitBytes: 500_000 },
};

const THREAD = {
  id: 'c-1',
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

function message(overrides: Partial<ChatMessage> & { id: string }): ChatMessage {
  return {
    conversationId: 'c-1',
    senderId: 'u-1',
    senderKind: 'user',
    body: '',
    replyToId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-11-01T10:00:00.000Z',
    clientId: null,
    attachments: [],
    replyTo: null,
    ...overrides,
  } as unknown as ChatMessage;
}

function appliedAction(tool: string): ChatAgentAction {
  return {
    id: `a-${tool}`,
    conversationId: 'c-1',
    messageId: 'm-1',
    tool,
    args: {},
    status: 'applied',
    result: null,
    createdAt: '2026-11-01T10:00:00.000Z',
    resolvedAt: '2026-11-01T10:00:01.000Z',
    resolvedBy: 'u-1',
  };
}

const assistant: ChatAssistantState = {
  available: true,
  allowance: null,
  isStreaming: false,
  phase: null,
  toolsUsed: [],
  sources: [],
  media: [],
  pending: null,
  pendingUrl: async () => null,
  retryPending: vi.fn(),
  stop: vi.fn(),
  dismissPending: vi.fn(),
  error: null,
  ask: vi.fn(),
  refresh: vi.fn(),
};

function list(messages: ChatMessage[], extra: Partial<Parameters<typeof ChatMessageList>[0]> = {}) {
  return (
    <ChatMessageList
      thread={THREAD}
      messages={messages}
      isMine={(row) => row.senderKind === 'user'}
      actions={[]}
      assistant={assistant}
      pending={{}}
      hasOlder={false}
      onLoadOlder={async () => undefined}
      onRetry={vi.fn()}
      onResolve={async () => null}
      onEditStart={vi.fn()}
      onDelete={vi.fn()}
      onDownload={vi.fn()}
      resolveAttachmentUrl={async () => null}
      intro={<p>ابدأ</p>}
      {...extra}
    />
  );
}

/**
 * One conversation, one list (#1562): the marks, the direction and the second
 * line are here so neither door can draw them its own way.
 */
describe('ChatMessageList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('draws a shared point as a map card, never as a bare attachment', async () => {
    render(
      list(
        [
          message({
            id: 'm-1',
            body: null,
            location: { latitude: 33.51381, longitude: 36.27653, label: 'دمشق' },
          }),
        ],
        { attachmentOnlyLabel: 'ملف' }
      )
    );

    expect(await screen.findByText('دمشق')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      expect.stringContaining('google.com/maps')
    );
    expect(screen.queryByText('ملف')).not.toBeInTheDocument();
  });

  it('draws a file attachment before the caption below it', async () => {
    const { container } = render(
      list([
        message({
          id: 'm-1',
          body: 'تعليق على الملف',
          attachments: [
            {
              id: 'att-1',
              fileName: 'report.pdf',
              mimeType: 'application/pdf',
              byteSize: 1200,
            },
          ],
        }),
      ])
    );

    expect(await screen.findByText('report.pdf')).toBeInTheDocument();
    const row = container.querySelector('[data-chat-message="m-1"]')!;
    const order = row.textContent ?? '';
    expect(order.indexOf('report.pdf')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('report.pdf')).toBeLessThan(order.indexOf('تعليق على الملف'));
  });

  it('draws a shared location before its caption below it', async () => {
    const { container } = render(
      list([
        message({
          id: 'm-1',
          body: 'هذا موقعي الحالي',
          location: { latitude: 33.51381, longitude: 36.27653, label: 'دمشق' },
        }),
      ])
    );

    expect(await screen.findByText('دمشق')).toBeInTheDocument();
    const row = container.querySelector('[data-chat-message="m-1"]')!;
    const order = row.textContent ?? '';
    expect(order.indexOf('دمشق')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('دمشق')).toBeLessThan(order.indexOf('هذا موقعي الحالي'));
  });

  it('draws a direct peer’s live state in the log above the composer', () => {
    render(
      list([message({ id: 'm-1', senderKind: 'user', body: 'مرحباً' })], {
        peerPresence: CHAT_THREAD_COPY.typingNow,
      })
    );

    expect(screen.getByText('يكتب الآن')).toBeInTheDocument();
  });

  it('marks an admin proposal so it cannot read as a routine one', () => {
    const line = message({ id: 'm-1', senderKind: 'agent', body: 'قرار على بلاغ' });
    const action: ChatAgentAction = {
      id: 'a-1',
      conversationId: 'c-1',
      messageId: 'm-1',
      tool: 'admin_decide_report',
      args: { id: '11111111-1111-4111-8111-111111111111', status: 'reviewed' },
      status: 'proposed',
      result: null,
      createdAt: '2026-11-01T10:00:00.000Z',
      resolvedAt: null,
      resolvedBy: null,
    };

    render(list([line], { actions: [action] }));

    expect(screen.getByText('إدارة')).toBeInTheDocument();
  });

  it('draws the line a write resolved after its tap (#1445)', () => {
    const line = message({ id: 'm-1', senderKind: 'agent', body: 'تذكير' });
    const action: ChatAgentAction = {
      ...appliedAction('create_reminder'),
      args: { text: 'اشرب الماء.', at: '18:00' },
      result: {
        result: { time: '6:00 م', day_offset: 0 },
        confirmation: 'سأذكّرك الساعة 6:00 م بتوقيتك المحلي.',
      },
    };

    render(list([line], { actions: [action] }));

    expect(screen.getByText('سأذكّرك الساعة 6:00 م بتوقيتك المحلي.')).toBeInTheDocument();
  });

  it('offers the community door on نور’s answer, never on a member line', () => {
    render(
      list([
        message({ id: 'm-1', senderKind: 'agent', body: 'جوابٌ من نور' }),
        message({ id: 'm-2', body: 'سؤال العضو' }),
      ])
    );

    expect(screen.getAllByRole('button', { name: 'انشر في المجتمع' })).toHaveLength(1);
  });

  it('draws the inline marks instead of their operators', () => {
    render(list([message({ id: 'm-1', senderKind: 'agent', body: '**Hey!** how are you…' })]));

    expect(screen.getByText('Hey!').tagName).toBe('STRONG');
    expect(screen.queryByText(/\*\*/)).toBeNull();
  });

  it('gives every line its own direction, so an English answer reads left to right', () => {
    render(
      list([
        message({ id: 'm-1', senderKind: 'agent', body: 'I answer in your language.' }),
        message({ id: 'm-2', body: 'مرحباً' }),
      ])
    );

    const english = screen.getByText('I answer in your language.');
    expect(english).toHaveAttribute('dir', 'auto');
    expect(english).toHaveClass('bidi-lines');
    expect(screen.getByText('مرحباً')).toHaveAttribute('dir', 'auto');
  });

  it('draws the second line under a line the member wrote', () => {
    render(list([message({ id: 'm-1', body: 'Hey!', createdAt: new Date().toISOString() })]));

    expect(screen.getByText(/منذ/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'حذف الرسالة' })).toBeInTheDocument();
  });

  it('offers delete on an assistant line in a one-to-one thread', () => {
    render(
      list([message({ id: 'm-1', senderId: null, senderKind: 'agent', body: 'إجابة المساعد' })])
    );

    expect(screen.getByRole('button', { name: 'حذف الرسالة' })).toBeInTheDocument();
  });

  it('keeps another member’s line in a group out of reach', () => {
    const group = { ...THREAD, kind: 'group', title: 'مجموعة' } as unknown as ChatThread;

    render(
      list([message({ id: 'm-1', senderId: 'u-2', body: 'رسالة زميل' })], {
        thread: group,
        isMine: (row) => row.senderId === 'u-1',
      })
    );

    expect(screen.queryByRole('button', { name: 'حذف الرسالة' })).toBeNull();
  });

  /**
   * Copy is the row action that is not about authorship: a member's own line
   * and نور's answer both leave the thread the same way, and what leaves is the
   * stored body, marks and all, not the rendered text.
   */
  it('copies a settled line’s stored words from either side and marks it copied', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(
      list([
        message({ id: 'm-1', senderKind: 'agent', senderId: null, body: '**جواب** مباشر' }),
        message({ id: 'm-2', body: 'سؤال العضو' }),
      ])
    );

    const buttons = screen.getAllByRole('button', { name: 'نسخ الرسالة' });
    expect(buttons).toHaveLength(2);

    fireEvent.click(buttons[1]!);

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('سؤال العضو'));
    expect(await screen.findByRole('button', { name: 'تمَّ النَّسخ' })).toBeInTheDocument();
  });

  it('offers no copy on a line the server has not taken or one with no words', () => {
    render(
      list(
        [
          message({ id: 'm-1', body: 'في الطريق', clientId: 'client-1' }),
          message({ id: 'm-2', body: '   ' }),
        ],
        { pending: { 'client-1': { status: 'queued' } } }
      )
    );

    expect(screen.queryByRole('button', { name: 'نسخ الرسالة' })).toBeNull();
  });

  it('puts a corner clock on a queued own line and a tappable alert when it fails', () => {
    const queued = message({ id: 'm-1', body: 'مرحباً', clientId: 'client-1' });
    const onRetry = vi.fn();
    const { rerender, container } = render(
      list([queued], { pending: { 'client-1': { status: 'queued' } }, onRetry })
    );
    expect(screen.getByRole('status')).toHaveAttribute('aria-label', 'جاري الإرسال');
    expect(screen.queryByText('جاري الإرسال')).toBeNull();
    expect(
      container.querySelector('[data-chat-message="m-1"] [data-message-status="sending"]')
    ).not.toBeNull();

    rerender(list([queued], { pending: { 'client-1': { status: 'failed' } }, onRetry }));
    expect(screen.queryByRole('status')).toBeNull();
    const alert = screen.getByRole('button', {
      name: 'تعذّر إرسال الرسالة · إعادة المحاولة',
    });
    expect(
      container.querySelector('[data-chat-message="m-1"] [data-message-status="failed"]')
    ).toBe(alert);
    fireEvent.click(alert);
    expect(onRetry).toHaveBeenCalled();
  });

  it('shows the refusal the outbox recorded as the alert’s label and title', () => {
    const queued = message({ id: 'm-1', body: 'مرحباً', clientId: 'client-1' });
    const onRetry = vi.fn();

    render(
      list([queued], {
        pending: {
          'client-1': { status: 'failed', error: 'الرسالة الصوتية تتجاوز 60 ثانية' },
        },
        onRetry,
      })
    );

    const alert = screen.getByRole('button', {
      name: 'الرسالة الصوتية تتجاوز 60 ثانية · إعادة المحاولة',
    });
    expect(alert).toHaveAttribute('title', 'الرسالة الصوتية تتجاوز 60 ثانية');
    expect(screen.queryByText('الرسالة الصوتية تتجاوز 60 ثانية')).toBeNull();
    fireEvent.click(alert);
    expect(onRetry).toHaveBeenCalled();
  });

  it('switches the pending question from clock to check as soon as the server stores it', () => {
    const local = message({ id: 'pending-1', clientId: 'client-1', body: 'سؤال' });
    const pendingTurn: PendingTurn = {
      body: 'سؤال',
      message: local,
      stored: false,
      status: 'sending',
    };
    const { rerender, container } = render(
      list([], {
        assistant: { ...assistant, isStreaming: true, pending: pendingTurn },
      })
    );
    expect(container.querySelector('[data-message-status="sending"]')).not.toBeNull();

    rerender(
      list([], {
        assistant: {
          ...assistant,
          isStreaming: true,
          pending: {
            ...pendingTurn,
            stored: true,
            message: message({ id: 'server-1', clientId: 'client-1', body: 'سؤال' }),
          },
        },
      })
    );
    expect(container.querySelector('[data-message-status="sent"]')).not.toBeNull();
    expect(container.querySelector('[data-message-status="sending"]')).toBeNull();
    expect(container.querySelector('[data-message-status="failed"]')).toBeNull();
  });

  it('keeps only the delivery icon in an own settled bubble’s corner', () => {
    const { container } = render(
      list([
        message({ id: 'm-1', body: 'سؤال العضو' }),
        message({ id: 'm-2', senderKind: 'agent', senderId: null, body: 'جواب نور' }),
      ])
    );

    const own = container.querySelector('[data-chat-message="m-1"]')!;
    const sent = own.querySelector('[data-message-status="sent"]');
    expect(sent).not.toBeNull();
    expect(
      own.querySelector('[data-chat-message] button[aria-label*="إعادة المحاولة"]')
    ).toBeNull();
    const assistantRow = container.querySelector('[data-chat-message="m-2"]')!;
    expect(assistantRow.querySelector('[data-message-status]')).toBeNull();
  });

  it('keeps a voice note’s stored transcript out of its bubble', () => {
    render(
      list([
        message({
          id: 'm-1',
          body: 'نص التفريغ الآلي',
          attachments: [
            { id: 'att-1', fileName: 'voice.wav', mimeType: 'audio/wav', byteSize: 48_000 },
          ],
        }),
      ])
    );

    expect(screen.queryByText('نص التفريغ الآلي')).toBeNull();
    expect(screen.getByRole('slider', { name: 'رسالة صوتيَّة' })).toBeInTheDocument();
  });

  it('separates the days a conversation crosses', () => {
    render(
      list([
        message({ id: 'm-1', body: 'أمس', createdAt: '2026-11-01T10:00:00.000Z' }),
        message({ id: 'm-2', body: 'اليوم', createdAt: '2026-11-02T10:00:00.000Z' }),
      ])
    );

    // One separator per calendar day, under the day it names.
    expect(screen.getAllByText(formatDaySeparator('2026-11-01T10:00:00.000Z'))).toHaveLength(1);
    expect(screen.getAllByText(formatDaySeparator('2026-11-02T10:00:00.000Z'))).toHaveLength(1);
  });

  it('keeps the reader where they were when an older page prepends', () => {
    const first = message({ id: 'm-2', body: 'الأحدث', createdAt: '2026-11-02T10:00:00.000Z' });
    const older = message({ id: 'm-1', body: 'الأقدم', createdAt: '2026-11-01T10:00:00.000Z' });

    const { container, rerender } = render(list([first]));
    const scroller = container.querySelector('[data-chat-list]') as HTMLElement;
    let height = 500;
    let top = 100;
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => height });
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    });

    // An append while the reader is at the bottom pins them there.
    rerender(list([first, message({ id: 'm-3', body: 'جديد' })]));
    expect(top).toBe(500);

    // The older page grows above them: the anchor moves by exactly that much.
    height = 800;
    top = 100;
    rerender(list([older, first, message({ id: 'm-3', body: 'جديد' })]));
    expect(top).toBe(400);
  });

  it('offers a floating way back when the reader scrolls up, and takes it to the newest line', () => {
    const atBottom = { current: true };
    const { container } = render(
      list([message({ id: 'm-1', body: 'أولاً' }), message({ id: 'm-2', body: 'ثانياً' })], {
        atBottom,
      })
    );
    const scroller = container.querySelector('[data-chat-list]') as HTMLElement;
    let top = 0;
    const scrollTo = vi.fn();
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => 1000 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => 400 });
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    });
    Object.defineProperty(scroller, 'scrollTo', { configurable: true, value: scrollTo });

    expect(screen.queryByRole('button', { name: CHAT_THREAD_COPY.jumpToLatest })).toBeNull();

    top = 100;
    fireEvent.scroll(scroller);
    expect(atBottom.current).toBe(false);
    const jump = screen.getByRole('button', { name: CHAT_THREAD_COPY.jumpToLatest });

    fireEvent.click(jump);
    expect(scrollTo).toHaveBeenCalledWith({ top: 1000, behavior: 'smooth' });
    expect(atBottom.current).toBe(true);
    expect(screen.queryByRole('button', { name: CHAT_THREAD_COPY.jumpToLatest })).toBeNull();

    // The smooth return's own scroll events do not bring the button back...
    top = 300;
    fireEvent.scroll(scroller);
    expect(screen.queryByRole('button', { name: CHAT_THREAD_COPY.jumpToLatest })).toBeNull();

    // ...and once it arrives, scrolling away again offers it again.
    top = 600;
    fireEvent.scroll(scroller);
    top = 100;
    fireEvent.scroll(scroller);
    expect(screen.getByRole('button', { name: CHAT_THREAD_COPY.jumpToLatest })).toBeInTheDocument();
  });

  it('lets a gesture during the smooth return keep the reader where they scroll', () => {
    const { container } = render(list([message({ id: 'm-1', body: 'أولاً' })]));
    const scroller = container.querySelector('[data-chat-list]') as HTMLElement;
    let top = 100;
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => 1000 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => 400 });
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    });
    Object.defineProperty(scroller, 'scrollTo', { configurable: true, value: vi.fn() });

    fireEvent.scroll(scroller);
    fireEvent.click(screen.getByRole('button', { name: CHAT_THREAD_COPY.jumpToLatest }));
    expect(screen.queryByRole('button', { name: CHAT_THREAD_COPY.jumpToLatest })).toBeNull();

    top = 100;
    fireEvent.wheel(scroller);
    fireEvent.scroll(scroller);
    expect(screen.getByRole('button', { name: CHAT_THREAD_COPY.jumpToLatest })).toBeInTheDocument();
  });

  it('is a polite log by default, because the list owns the announcement', () => {
    const { container } = render(list([message({ id: 'm-1', body: 'مرحبا' })]));

    const log = container.querySelector('[data-chat-list] > div');
    expect(log).toHaveAttribute('role', 'log');
    expect(log).toHaveAttribute('aria-live', 'polite');
  });

  it('lets a surface that already speaks opt out of the log', () => {
    const { container } = render(list([message({ id: 'm-1', body: 'مرحبا' })], { live: false }));

    const log = container.querySelector('[data-chat-list] > div');
    expect(log).not.toHaveAttribute('role');
    expect(log).not.toHaveAttribute('aria-live');
  });

  it('shows only the genuine phase in the list while the answer is hidden', () => {
    render(
      list([], {
        assistant: { ...assistant, isStreaming: true, phase: { kind: 'thinking' } },
      })
    );

    expect(screen.getByText(/تُفكِّر الآن/)).toBeInTheDocument();
    // The list is the log: a second live region here would announce the turn twice.
    expect(screen.getByText(/تُفكِّر الآن/).parentElement).not.toHaveAttribute('aria-live');
    expect(screen.queryByText('ابدأ')).toBeNull();
  });

  it('follows the tool phase in the assistant voice and clears when the turn settles', () => {
    const activity = { feminine: 'تبحث في الويب', masculine: 'يبحث في الويب' };
    const inFlight = {
      ...assistant,
      isStreaming: true,
      phase: { kind: 'tool' as const, name: 'search_web', activity },
    };
    const { rerender } = render(list([], { assistant: inFlight }));

    expect(screen.getByText(/تبحث في الويب/)).toBeInTheDocument();
    expect(screen.queryByText('ويكي')).toBeNull();

    rerender(list([], { assistant }));
    expect(screen.queryByText(/تبحث في الويب/)).toBeNull();
    expect(screen.getByText('ابدأ')).toBeInTheDocument();
  });

  it('draws the assistant voice and the server fallback when no live phase is held', () => {
    render(
      list([], {
        assistantVoice: 'masculine',
        fallbackPhase: { kind: 'thinking' },
      })
    );

    expect(screen.getByText(/يُفكِّر الآن/)).toBeInTheDocument();
  });
});

describe('web citations (ADR-0206)', () => {
  const SOURCES = [
    {
      url: 'https://example.com/gold',
      title: 'سعر الذهب',
      domain: 'example.com',
      publishedDate: '2026-11-01T10:00:00Z',
    },
  ];

  it('turns a cited marker into a link to the card row', () => {
    render(
      list([
        message({
          id: 'm-1',
          senderKind: 'agent',
          senderId: null,
          body: 'حسب [1] ارتفع السعر.',
          sources: SOURCES,
        }),
      ])
    );

    expect(screen.getAllByText('[1]')[0]).toHaveAttribute('href', '#source-m-1-1');
    expect(screen.getByRole('link', { name: /سعر الذهب/ })).toHaveAttribute(
      'href',
      'https://example.com/gold'
    );
    expect(screen.getByText('المصادر')).toBeInTheDocument();
  });

  it('leaves a marker that names no source as plain text', () => {
    render(
      list([message({ id: 'm-2', senderKind: 'agent', senderId: null, body: 'انظر [9] هنا.' })])
    );

    expect(screen.getByText(/انظر \[9\] هنا/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '[9]' })).toBeNull();
    expect(screen.queryByText('المصادر')).toBeNull();
  });
});

describe('the floating player’s way back (ADR-0254)', () => {
  it('walks to the line the address names', async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLDivElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });

    render(
      list([message({ id: 'm-1', body: 'أولاً' }), message({ id: 'm-2', body: 'ثانياً' })], {
        focusMessageId: 'm-2',
      })
    );

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(scrollIntoView.mock.instances.at(-1)).toHaveProperty('dataset.chatMessage', 'm-2');
  });

  it('walks to a line the mounted player asks for, even after the address settled', async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLDivElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });

    render(list([message({ id: 'm-1', body: 'أولاً' })]));

    const { focusChatMessage } = await import('@/frontend/state/chats/chat-audio-focus');
    focusChatMessage('m-1');

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(scrollIntoView.mock.instances.at(-1)).toHaveProperty('dataset.chatMessage', 'm-1');
  });

  it('reserves a drawing’s box and reads it only when the row is drawn (#2324)', async () => {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:visual'),
    });
    vi.mocked(getChatMessageVisual).mockResolvedValue({
      svg: '<svg viewBox="0 0 10 10"></svg>',
    });

    const { container } = render(
      list([
        message({
          id: 'm-1',
          senderKind: 'agent',
          body: '',
          hasVisual: true,
          visualSize: { width: 320, height: 180 },
        }),
      ])
    );

    // The space is held before the SVG arrives, so the thread does not move.
    const pending = container.querySelector('[data-chat-visual-pending="m-1"]');
    expect(pending).not.toBeNull();
    expect(pending?.getAttribute('style') ?? '').toContain('aspect-ratio: 320 / 180');
    expect(pending?.getAttribute('style') ?? '').toContain('max-width: 320px');

    expect(getChatMessageVisual).toHaveBeenCalledWith('m-1');
    expect(await screen.findByAltText('رسم توضيحي')).toBeInTheDocument();
  });

  it('draws a row with no visual, media or sources as before (#2324)', () => {
    render(list([message({ id: 'm-1', senderKind: 'agent', body: 'جواب' })]));

    expect(getChatMessageVisual).not.toHaveBeenCalled();
    expect(screen.queryByAltText('رسم توضيحي')).toBeNull();
  });

  it('lays a member’s multiple pictures out as a collage album outside the file rows', async () => {
    const { container } = render(
      list(
        [
          message({
            id: 'm-album',
            senderKind: 'user',
            attachments: [
              { id: 'a-1', fileName: 'one.png', mimeType: 'image/png', byteSize: 100 },
              { id: 'a-2', fileName: 'two.png', mimeType: 'image/png', byteSize: 100 },
              { id: 'a-3', fileName: 'three.png', mimeType: 'image/png', byteSize: 100 },
              { id: 'a-4', fileName: 'note.pdf', mimeType: 'application/pdf', byteSize: 100 },
            ],
          }),
        ],
        { onOpen: vi.fn() }
      )
    );

    const album = container.querySelector('[data-chat-album]');
    expect(album).not.toBeNull();
    expect(
      await within(album as HTMLElement).findByRole('button', { name: 'فتح one.png' })
    ).toBeInTheDocument();
    expect(
      await within(album as HTMLElement).findByRole('button', { name: 'فتح three.png' })
    ).toBeInTheDocument();
    expect(within(album as HTMLElement).queryByText('note.pdf')).toBeNull();
    expect(await screen.findByRole('button', { name: 'فتح note.pdf' })).toBeInTheDocument();
  });

  it('gives every attachment card the same forward, save and jump menu', async () => {
    const onForwardMessage = vi.fn();
    const onJumpToMessage = vi.fn();
    const onDownload = vi.fn();
    const row = message({
      id: 'm-1',
      senderKind: 'user',
      attachments: [
        { id: 'att-1', fileName: 'report.pdf', mimeType: 'application/pdf', byteSize: 1200 },
      ],
    });
    render(list([row], { onForwardMessage, onJumpToMessage, onDownload }));

    const trigger = screen.getByRole('button', { name: 'إجراءات الملف report.pdf' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'إرسال إلى محادثة' }));
    expect(onForwardMessage).toHaveBeenCalledWith(row);

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'حفظ' }));
    expect(onDownload).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'att-1', fileName: 'report.pdf' })
    );

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.pointerUp(trigger, { button: 0 });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'الانتقال إلى الرسالة' }));
    expect(onJumpToMessage).toHaveBeenCalledWith('m-1');
  });

  it('marks a queued or failed attachment with the corner badge instead of a pill', () => {
    const onRetry = vi.fn();
    const queued = message({
      id: 'm-q',
      clientId: 'client-1',
      senderKind: 'user',
      attachments: [
        { id: 'local:1', fileName: 'draft.pdf', mimeType: 'application/pdf', byteSize: 1200 },
      ],
    });
    const { rerender } = render(
      list([queued], { pending: { 'client-1': { status: 'queued' } }, onRetry })
    );
    expect(screen.getByRole('status')).toHaveAttribute('aria-label', 'جاري الإرسال');
    expect(screen.queryByText('جاري الإرسال')).toBeNull();

    rerender(
      list([queued], {
        pending: { 'client-1': { status: 'failed', error: 'تعذّر الإرسال' } },
        onRetry,
      })
    );
    expect(screen.queryByRole('status')).toBeNull();
    const alert = screen.getByRole('button', { name: 'تعذّر الإرسال · إعادة المحاولة' });
    expect(alert).toHaveAttribute('title', 'تعذّر الإرسال');
    fireEvent.click(alert);
    expect(onRetry).toHaveBeenCalled();
  });
});
