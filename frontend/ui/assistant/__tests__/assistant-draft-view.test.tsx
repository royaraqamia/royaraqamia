import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { ChatAgentAllowance } from '@/shared/contracts/chat';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/chats/new',
  useSearchParams: () => new URLSearchParams(),
}));

const session = vi.hoisted(() => ({
  user: { id: 'u-1' } as { id: string } | null,
  isLoading: false,
  assistantName: 'نور',
  assistantVoice: 'feminine' as 'feminine' | 'masculine',
}));

vi.mock('@/frontend/state/session-provider', () => ({ useSession: () => session }));

const api = vi.hoisted(() => ({
  getChatAssistant: vi.fn(),
  createAssistantChat: vi.fn(),
  getTeamSpecialists: vi.fn(),
  startSpecialistThread: vi.fn(),
  startChatAgentTurn: vi.fn(),
}));

vi.mock('@/frontend/api/chats', () => api);

const identity = vi.hoisted(() => ({ getAssistantIdentity: vi.fn() }));
vi.mock('@/frontend/api/assistant-identity', () => identity);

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

/**
 * The draft seam, so a case can restore the server's row (another device's
 * words, files and hidden thread) without a network.
 */
const drafts = vi.hoisted(() => ({
  read: vi.fn(),
  save: vi.fn(),
  clear: vi.fn(),
}));
vi.mock('@/frontend/api/chats/drafts', () => ({ CHAT_DRAFT_REMOTE: drafts }));

import { AssistantDraftView } from '../assistant-draft-view';

const ALLOWANCE: ChatAgentAllowance = {
  plan: 'pro',
  member: { used: 1, cap: 40 },
  project: { used: 10, limit: 900 },
  resetsAt: '2026-12-09T00:00:00.000Z',
  apps: { used: 0, cap: 0, connected: 0 },
  coding: { used: 0, cap: 0, runnerMinutes: 15, connected: false },
};

const DENTIST = {
  key: 'dentist',
  division: 'healthcare',
  nameAr: 'طبيب أسنان',
  roleAr: 'مختص صحة الفم والأسنان.',
  markVariant: 3,
  scope: 'advises',
  requiredApps: [],
} as const;

const UPLOADED = {
  storagePath: 'c-new/1/file.txt',
  fileName: 'note.txt',
  mimeType: 'text/plain',
  byteSize: 3,
};

/**
 * A synchronous channel per test: a clear announced by one test must never
 * land in the next one's draft after its remote read has already restored it.
 */
const channels: TestBroadcastChannel[] = [];
const realBroadcastChannel = globalThis.BroadcastChannel;
class TestBroadcastChannel {
  readonly name: string;
  onmessage: ((event: MessageEvent) => void) | null = null;

  constructor(name: string) {
    this.name = name;
    channels.push(this);
  }

  postMessage(data: unknown) {
    for (const peer of [...channels]) {
      if (peer !== this && peer.name === this.name) {
        peer.onmessage?.(new MessageEvent('message', { data }));
      }
    }
  }

  close() {
    const at = channels.indexOf(this);
    if (at >= 0) channels.splice(at, 1);
  }
}

afterEach(() => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  Object.defineProperty(globalThis, 'BroadcastChannel', {
    value: realBroadcastChannel,
    configurable: true,
    writable: true,
  });
});

beforeEach(() => {
  channels.length = 0;
  Object.defineProperty(globalThis, 'BroadcastChannel', {
    value: TestBroadcastChannel,
    configurable: true,
    writable: true,
  });
  // The draft hook opens its device store before it reads the server's row.
  Object.defineProperty(globalThis, 'indexedDB', {
    value: new IDBFactory(),
    configurable: true,
    writable: true,
  });
  router.replace.mockReset();
  api.getChatAssistant.mockReset();
  api.createAssistantChat.mockReset();
  api.getTeamSpecialists.mockReset();
  api.startSpecialistThread.mockReset();
  api.startChatAgentTurn.mockReset();
  identity.getAssistantIdentity.mockReset();
  transport.uploadChatAttachment.mockReset();
  transport.removeChatAttachmentObjects.mockReset();
  drafts.read.mockReset();
  drafts.save.mockReset();
  drafts.clear.mockReset();

  session.user = { id: 'u-1' };
  session.isLoading = false;
  session.assistantVoice = 'feminine';
  api.getChatAssistant.mockResolvedValue({ available: true, allowance: ALLOWANCE });
  api.createAssistantChat.mockResolvedValue({ success: true, conversationId: 'c-new' });
  api.getTeamSpecialists.mockResolvedValue([DENTIST]);
  api.startChatAgentTurn.mockResolvedValue({ turnId: 't-1' });
  identity.getAssistantIdentity.mockResolvedValue({
    success: true,
    identity: {
      // What the server answers for a key with no saved row: the deployment
      // default. It is not the specialist's name.
      name: 'نور',
      customName: null,
      avatarVariant: null,
      avatarUrl: null,
      voice: 'feminine',
      tone: 'default',
      note: null,
      updatedAt: null,
    },
  });
  transport.uploadChatAttachment.mockResolvedValue(UPLOADED);
  transport.removeChatAttachmentObjects.mockResolvedValue(undefined);
  drafts.read.mockResolvedValue(null);
  drafts.clear.mockResolvedValue(undefined);
  drafts.save.mockImplementation(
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
});

describe('AssistantDraftView header', () => {
  it('links the general draft header to /assistant and draws the always-online line', () => {
    render(<AssistantDraftView specialistKey={null} />);

    expect(screen.getByRole('link', { name: 'افتح صفحة الفريق' })).toHaveAttribute(
      'href',
      '/assistant'
    );
    expect(screen.getByText('متَّصلة الآن')).toBeInTheDocument();
  });

  it('names the specialist from the catalogue when no name is saved', async () => {
    render(<AssistantDraftView specialistKey="dentist" />);

    expect(await screen.findByRole('link', { name: 'افتح صفحة طبيب أسنان' })).toHaveAttribute(
      'href',
      '/assistant?specialist=dentist'
    );
    expect(screen.queryByText('نور')).toBeNull();
    expect(screen.getByRole('button', { name: 'إرفاق ملف' })).toBeInTheDocument();
  });

  it('follows the specialist’s own voice, not the general assistant’s', async () => {
    identity.getAssistantIdentity.mockResolvedValue({
      success: true,
      identity: {
        name: 'طبيب أسنان',
        customName: 'أستاذ الأسنان',
        avatarVariant: null,
        avatarUrl: null,
        voice: 'masculine',
        tone: 'default',
        note: null,
        updatedAt: '2026-12-09T00:00:00.000Z',
      },
    });

    render(<AssistantDraftView specialistKey="dentist" />);

    expect(
      await screen.findByRole('link', { name: 'افتح صفحة أستاذ الأسنان' })
    ).toBeInTheDocument();
    // The session's general assistant is feminine; the specialist's row is
    // masculine, and the line is about the specialist (ADR-0228 decision 5).
    expect(screen.getByText('متَّصل الآن')).toBeInTheDocument();
    expect(screen.queryByText('متَّصلة الآن')).toBeNull();
  });

  it('draws no attachment note and no first-screen questions', async () => {
    render(<AssistantDraftView specialistKey="dentist" />);

    await screen.findByRole('link', { name: 'افتح صفحة طبيب أسنان' });
    expect(screen.queryByText(/إرفاق صورة أو ملف أو تسجيل صوتي/)).toBeNull();
    expect(document.querySelector('[data-assistant-suggestion]')).toBeNull();
  });
});

describe('AssistantDraftView composer', () => {
  it('draws the thread composer, not a text-only field', () => {
    render(<AssistantDraftView specialistKey={null} />);

    expect(screen.getByRole('button', { name: 'إرفاق ملف' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'تسجيل رسالة صوتيَّة' })).toBeInTheDocument();
    expect(screen.queryByText('أرسل رسالتك أولاً، ثم أضف المرفقات داخل المحادثة.')).toBeNull();
  });

  it('mints the thread and stages the first file before the member sends', async () => {
    render(<AssistantDraftView specialistKey={null} />);

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['abc'], 'note.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [file] } });

    // The pick itself mints the hidden thread and uploads into it (#2420).
    await waitFor(() => expect(api.createAssistantChat).toHaveBeenCalledTimes(1));
    expect(transport.uploadChatAttachment).toHaveBeenCalledWith('c-new', file);
    expect(drafts.save).toHaveBeenCalledWith('assistant:new', undefined, [UPLOADED], 'c-new');
    expect(api.startChatAgentTurn).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole('button', { name: 'إرسال السؤال' }));

    // The send reuses the minted thread and does not upload the bytes twice.
    await waitFor(() =>
      expect(api.startChatAgentTurn).toHaveBeenCalledWith('c-new', '', [UPLOADED])
    );
    expect(api.createAssistantChat).toHaveBeenCalledTimes(1);
    expect(transport.uploadChatAttachment).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/chats/c-new'));
  });

  it('paints the first message before the hidden thread or turn answers', async () => {
    drafts.read.mockResolvedValue({
      body: 'كيف حالك؟',
      attachments: [],
      updatedAt: '2026-12-12T10:00:00.000Z',
      conversationId: null,
    });
    let openChat!: (value: { success: boolean; conversationId: string }) => void;
    api.createAssistantChat.mockReturnValue(
      new Promise((resolve) => {
        openChat = resolve;
      })
    );

    render(<AssistantDraftView specialistKey={null} />);
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'اكتب سؤالك...' })).toHaveTextContent('كيف حالك؟')
    );
    fireEvent.click(await screen.findByRole('button', { name: 'إرسال السؤال' }));

    expect(await screen.findByText('كيف حالك؟')).toBeInTheDocument();
    expect(api.startChatAgentTurn).not.toHaveBeenCalled();

    await act(async () => {
      openChat({ success: true, conversationId: 'c-new' });
    });
    await waitFor(() =>
      expect(api.startChatAgentTurn).toHaveBeenCalledWith('c-new', 'كيف حالك؟', [])
    );
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/chats/c-new'));
  });

  it('starts a specialist draft under its own key', async () => {
    api.startSpecialistThread.mockResolvedValue({ success: true, conversationId: 'c-dentist' });

    render(<AssistantDraftView specialistKey="dentist" />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['abc'], 'note.txt', { type: 'text/plain' })] },
    });

    await waitFor(() => expect(api.startSpecialistThread).toHaveBeenCalledWith('dentist'));
    expect(api.createAssistantChat).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole('button', { name: 'إرسال السؤال' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/chats/c-dentist'));
  });

  it('restores another device’s staged files and reuses their hidden thread', async () => {
    drafts.read.mockResolvedValue({
      body: 'سؤال',
      attachments: [UPLOADED],
      updatedAt: '2026-12-12T10:00:00.000Z',
      conversationId: 'c-restored',
    });

    render(<AssistantDraftView specialistKey={null} />);

    expect(await screen.findByTitle('note.txt')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'إرسال السؤال' }));

    await waitFor(() =>
      expect(api.startChatAgentTurn).toHaveBeenCalledWith('c-restored', 'سؤال', [UPLOADED])
    );
    expect(api.createAssistantChat).not.toHaveBeenCalled();
    expect(transport.uploadChatAttachment).not.toHaveBeenCalled();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/chats/c-restored'));
  });

  it('stays on the draft offline with the normal composer instead of failing', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    api.getChatAssistant.mockRejectedValue(new Error('offline'));

    render(<AssistantDraftView specialistKey={null} />);

    expect(await screen.findByRole('button', { name: 'إرفاق ملف' })).toBeEnabled();
    expect(screen.queryByText('يتطلَّب الاتصال بالإنترنت')).toBeNull();
    expect(screen.queryByText('تعذّر فتح المحادثة. حاول مرة أخرى.')).toBeNull();
  });

  it('still sends a words-only new assistant draft under a fresh thread', async () => {
    drafts.read.mockResolvedValue({
      body: 'كيف حالك؟',
      attachments: [],
      updatedAt: '2026-12-12T10:00:00.000Z',
      conversationId: null,
    });

    render(<AssistantDraftView specialistKey={null} />);

    // The restored sentence enables the send; no files, so the send mints the
    // thread exactly as it did before #2420.
    fireEvent.click(await screen.findByRole('button', { name: 'إرسال السؤال' }));

    await waitFor(() => expect(api.createAssistantChat).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(api.startChatAgentTurn).toHaveBeenCalledWith('c-new', 'كيف حالك؟', [])
    );
  });
});
