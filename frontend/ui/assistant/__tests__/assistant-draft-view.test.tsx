import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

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

const transport = vi.hoisted(() => ({ uploadChatAttachment: vi.fn() }));
vi.mock('@/frontend/transport/supabase/chat-attachments', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/frontend/transport/supabase/chat-attachments')>();
  return { ...actual, uploadChatAttachment: transport.uploadChatAttachment };
});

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
  suggestedAsks: [],
} as const;

const UPLOADED = {
  storagePath: 'c-new/1/file.txt',
  fileName: 'note.txt',
  mimeType: 'text/plain',
  byteSize: 3,
};

beforeEach(() => {
  router.replace.mockReset();
  api.getChatAssistant.mockReset();
  api.createAssistantChat.mockReset();
  api.getTeamSpecialists.mockReset();
  api.startSpecialistThread.mockReset();
  api.startChatAgentTurn.mockReset();
  identity.getAssistantIdentity.mockReset();
  transport.uploadChatAttachment.mockReset();

  session.user = { id: 'u-1' };
  session.isLoading = false;
  session.assistantVoice = 'feminine';
  api.getChatAssistant.mockResolvedValue({ available: true, allowance: ALLOWANCE });
  api.createAssistantChat.mockResolvedValue({ success: true, conversationId: 'c-new' });
  api.getTeamSpecialists.mockResolvedValue({
    specialists: [DENTIST],
    liveLimit: 200,
  });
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
    expect(screen.getByRole('button', { name: 'تسجيل رسالة صوتية' })).toBeInTheDocument();
    expect(screen.queryByText('أرسل رسالتك أولاً، ثم أضف المرفقات داخل المحادثة.')).toBeNull();
  });

  it('mints the thread, uploads the staged file, starts the turn and moves to it', async () => {
    render(<AssistantDraftView specialistKey={null} />);

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['abc'], 'note.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [file] } });

    fireEvent.click(await screen.findByRole('button', { name: 'إرسال السؤال' }));

    await waitFor(() => expect(api.createAssistantChat).toHaveBeenCalledTimes(1));
    expect(transport.uploadChatAttachment).toHaveBeenCalledWith('c-new', file);
    expect(api.startChatAgentTurn).toHaveBeenCalledWith('c-new', '', [UPLOADED]);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/chats/c-new'));
  });

  it('starts a specialist draft under its own key', async () => {
    api.startSpecialistThread.mockResolvedValue({ success: true, conversationId: 'c-dentist' });

    render(<AssistantDraftView specialistKey="dentist" />);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['abc'], 'note.txt', { type: 'text/plain' })] },
    });

    fireEvent.click(await screen.findByRole('button', { name: 'إرسال السؤال' }));

    await waitFor(() => expect(api.startSpecialistThread).toHaveBeenCalledWith('dentist'));
    expect(api.createAssistantChat).not.toHaveBeenCalled();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/chats/c-dentist'));
  });
});
