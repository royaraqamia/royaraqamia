import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { ChatForwardDialog } from '../chat-forward-dialog';
import type { ChatMessage, ChatConversationSummary } from '@/shared/contracts/chat';

const api = vi.hoisted(() => ({
  getTeamSpecialists: vi.fn(),
}));
const forwardApi = vi.hoisted(() => ({
  forwardChatMessages: vi.fn(),
  getForwardChatThreads: vi.fn(),
  searchForwardMembers: vi.fn(),
}));
const toast = vi.hoisted(() => ({
  loading: vi.fn(() => 'forward-toast'),
  dismiss: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@/frontend/api/chats', () => api);
vi.mock('@/frontend/api/chats/forward', () => forwardApi);
vi.mock('sonner', () => ({ toast }));

const directThread: ChatConversationSummary = {
  id: 'c-direct',
  kind: 'direct',
  status: 'active',
  title: 'Peer Name',
  counterpart: {
    id: 'u-peer',
    username: 'peer',
    name: 'Peer Name',
    avatarUrl: null,
    verified: true,
  },
  myStatus: 'active',
  lastMessage: null,
  unreadCount: 0,
  lastMessageAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
};

const groupThread: ChatConversationSummary = {
  id: 'c-group',
  kind: 'group',
  status: 'active',
  title: 'فريق العمل',
  counterpart: null,
  myStatus: 'active',
  lastMessage: null,
  unreadCount: 0,
  lastMessageAt: null,
  createdAt: '2026-12-01T10:00:00.000Z',
};

const message: ChatMessage = {
  id: 'm-1',
  conversationId: 'c-direct',
  senderId: 'u-me',
  senderKind: 'user',
  body: 'رسالة للسَّلام',
  replyToId: null,
  editedAt: null,
  deletedAt: null,
  createdAt: '2026-12-01T10:05:00.000Z',
  attachments: [],
  replyTo: null,
};

function renderDialog(overrides: { messages?: ChatMessage[] } = {}) {
  const onSent = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <ChatForwardDialog
      open
      onOpenChange={onOpenChange}
      sourceConversationId="c-direct"
      messages={overrides.messages ?? [message]}
      onSent={onSent}
    />
  );
  return { onSent, onOpenChange };
}

describe('ChatForwardDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    forwardApi.getForwardChatThreads.mockResolvedValue({
      threads: [directThread, groupThread],
      nextCursor: null,
    });
    api.getTeamSpecialists.mockResolvedValue([
      {
        key: 'dentist',
        division: 'healthcare',
        nameAr: 'طبيب أسنان',
        roleAr: 'يشرح الخيارات والعناية',
        markVariant: 1,
        scope: 'advises',
        requiredApps: [],
      },
      {
        key: 'coding',
        division: 'technology',
        nameAr: 'مطوّر برامج',
        roleAr: 'يكتب الكود',
        markVariant: 2,
        scope: 'acts',
        requiredApps: [{ id: 'github', name: 'GitHub', connected: false }],
      },
    ]);
    forwardApi.searchForwardMembers.mockResolvedValue([]);
    forwardApi.forwardChatMessages.mockResolvedValue({
      success: true,
      results: [{ targetId: 'conversation:c-direct', success: true, conversationId: 'c-direct' }],
    });
  });

  it('lists existing chats and agents, and forwards to several targets at once', async () => {
    forwardApi.forwardChatMessages.mockResolvedValueOnce({
      success: true,
      results: [
        { targetId: 'conversation:c-direct', success: true, conversationId: 'c-direct' },
        { targetId: 'conversation:c-group', success: true, conversationId: 'c-group' },
      ],
    });
    const { onSent } = renderDialog();

    expect(await screen.findByText('Peer Name')).toBeInTheDocument();
    expect(screen.getByText('فريق العمل')).toBeInTheDocument();
    expect(screen.getByText('الوكيل العام')).toBeInTheDocument();
    expect(screen.getByText('طبيب أسنان')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Peer Name/ }));
    fireEvent.click(screen.getByRole('button', { name: /فريق العمل/ }));
    expect(screen.getByText('المحددة (2)')).toBeInTheDocument();

    const send = screen.getByRole('button', { name: 'إرسال' });
    await waitFor(() => expect(send).not.toBeDisabled());
    fireEvent.click(send);

    expect(onSent).toHaveBeenCalledTimes(1);
    expect(forwardApi.forwardChatMessages).toHaveBeenCalledWith({
      sourceConversationId: 'c-direct',
      messageIds: ['m-1'],
      targets: [
        { kind: 'conversation', conversationId: 'c-direct' },
        { kind: 'conversation', conversationId: 'c-group' },
      ],
    });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('أُرسلت إلى 2 محادثات'));
  });

  it('opens an agent role target on demand', async () => {
    forwardApi.forwardChatMessages.mockResolvedValueOnce({
      success: true,
      results: [{ targetId: 'agent:dentist', success: true, conversationId: 'c-new' }],
    });
    renderDialog();

    await screen.findByText('طبيب أسنان');
    fireEvent.click(screen.getByRole('button', { name: /طبيب أسنان/ }));
    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));

    expect(forwardApi.forwardChatMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        targets: [{ kind: 'agent', specialistKey: 'dentist' }],
      })
    );
  });

  it('disables an agent role whose required app is not connected', async () => {
    renderDialog();

    const row = await screen.findByRole('button', { name: /مطوّر برامج/ });
    expect(row).toBeDisabled();
    expect(within(row).getByText(/GitHub/)).toBeInTheDocument();
  });

  it('disables a searched member without an active chat and enables one with an active chat', async () => {
    forwardApi.searchForwardMembers.mockResolvedValueOnce([
      {
        id: 'u-new',
        username: 'newbie',
        name: 'New Member',
        avatarUrl: null,
        verified: true,
        conversationId: null,
      },
      {
        id: 'u-known',
        username: 'known',
        name: 'Known Member',
        avatarUrl: null,
        verified: true,
        conversationId: 'c-known',
      },
    ]);
    renderDialog();

    fireEvent.change(screen.getByRole('textbox', { name: 'البحث عن محادثة أو عضو أو وكيل' }), {
      target: { value: 'Member' },
    });

    const disabled = await screen.findByRole('button', { name: /New Member/ });
    expect(disabled).toBeDisabled();
    expect(
      within(disabled).getByText('لا يمكن الإرسال قبل أن يبدأ بينكما محادثة مقبولة')
    ).toBeInTheDocument();

    const selectable = screen.getByRole('button', { name: /Known Member/ });
    expect(selectable).not.toBeDisabled();
    fireEvent.click(selectable);
    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));

    expect(forwardApi.forwardChatMessages).toHaveBeenCalledWith(
      expect.objectContaining({
        targets: [{ kind: 'conversation', conversationId: 'c-known' }],
      })
    );
  });

  it('shows a per-destination retry when one target fails', async () => {
    forwardApi.forwardChatMessages.mockResolvedValueOnce({
      success: true,
      results: [{ targetId: 'conversation:c-direct', success: false, error: 'الوجهة ممتلئة' }],
    });
    renderDialog();

    await screen.findByText('Peer Name');
    fireEvent.click(screen.getByRole('button', { name: /Peer Name/ }));
    fireEvent.click(screen.getByRole('button', { name: 'إرسال' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('تعذّر الإرسال إلى Peer Name'),
        expect.objectContaining({
          action: expect.objectContaining({ label: 'إعادة المحاولة' }),
        })
      )
    );
  });
});
