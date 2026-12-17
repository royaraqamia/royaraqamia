import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

import type { ChatPeer, ChatPreview } from '@/shared/contracts/chat';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/chats/new',
  useSearchParams: () => new URLSearchParams('to=sara'),
}));

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ user: { id: 'u-1' }, isLoading: false }),
}));

const api = vi.hoisted(() => ({
  getChatPreview: vi.fn(),
  startDirectChat: vi.fn(),
}));

vi.mock('@/frontend/api/chats', () => api);

import { NewChatView } from '../new-chat-view';

const PEER: ChatPeer = {
  id: 'peer-1',
  username: 'sara',
  name: 'سارة',
  avatarUrl: null,
  verified: true,
  gender: 'feminine',
};

function preview(overrides: Partial<ChatPeer> = {}): ChatPreview {
  return { peer: { ...PEER, ...overrides }, conversationId: null };
}

beforeEach(() => {
  router.replace.mockReset();
  router.push.mockReset();
  api.getChatPreview.mockReset();
  api.startDirectChat.mockReset();
});

describe('NewChatView header', () => {
  it('keeps the verified profile link and draws an honest online line', async () => {
    api.getChatPreview.mockResolvedValue(
      preview({ lastSeenAt: new Date(Date.now() - 5_000).toISOString() })
    );

    render(<NewChatView />);

    const link = await screen.findByRole('link');
    expect(link).toHaveAttribute('href', '/u/sara');
    expect(await screen.findByText('متَّصلة الآن')).toBeInTheDocument();
  });

  it('falls back to the last-seen stamp once the peer is away', async () => {
    api.getChatPreview.mockResolvedValue(
      preview({ lastSeenAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString() })
    );

    render(<NewChatView />);

    expect(await screen.findByText(/آخر ظهور/)).toBeInTheDocument();
  });

  it('keeps the handle when the member has never been seen', async () => {
    api.getChatPreview.mockResolvedValue(preview({ lastSeenAt: null }));

    render(<NewChatView />);

    expect(await screen.findByText('@sara')).toBeInTheDocument();
    expect(screen.queryByText(/آخر ظهور/)).toBeNull();
  });

  it('draws no empty-state intro above the request button', async () => {
    api.getChatPreview.mockResolvedValue(preview());

    render(<NewChatView />);

    expect(await screen.findByRole('button', { name: 'طلب محادثة' })).toBeInTheDocument();
    expect(screen.queryByText(/لا رسائل بعد/)).toBeNull();
    expect(screen.queryByText(/أرسل طلب محادثة/)).toBeNull();
  });

  it('leaves an unverified member’s heading unlinked', async () => {
    api.getChatPreview.mockResolvedValue(preview({ verified: false }));

    render(<NewChatView />);

    await screen.findAllByText('سارة');
    await waitFor(() => expect(screen.queryByRole('link')).toBeNull());
  });
});
