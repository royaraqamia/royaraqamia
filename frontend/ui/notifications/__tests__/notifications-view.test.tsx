import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { NotificationType, NotificationWithMeta } from '@/shared/contracts/notifications';
import type { AccountListState } from '@/frontend/state/use-account-list';
import { NotificationsView } from '../notifications-view';

const { state, mocks } = vi.hoisted(() => {
  return {
    state: {
      user: { id: 'user-1' } as { id: string } | null,
      notifications: [] as NotificationWithMeta[],
      unreadCount: 0,
      /** Forced screen; null derives one from the rows the test seeded. */
      screen: null as 'loading' | 'guest' | 'failed' | 'empty' | 'rows' | null,
    },
    mocks: {
      markAsRead: vi.fn(),
      markAllAsRead: vi.fn(),
      deleteNotification: vi.fn(),
      refresh: vi.fn(),
      useChatThreads: vi.fn(),
    },
  };
});

vi.mock('@/frontend/state/session-provider', () => ({
  useSession: () => ({ user: state.user, isLoading: false }),
}));

function currentList(): AccountListState<NotificationWithMeta> {
  const kind = state.screen ?? (state.notifications.length > 0 ? 'rows' : 'empty');
  switch (kind) {
    case 'rows':
      return { screen: 'rows', rows: state.notifications };
    case 'failed':
      return { screen: 'failed', error: null };
    case 'guest':
      return { screen: 'guest' };
    case 'empty':
      return { screen: 'empty' };
    default:
      return { screen: 'loading' };
  }
}

vi.mock('@/frontend/state/notifications/use-notifications-page', () => ({
  useNotificationsPage: () => ({
    list: currentList(),
    unreadCount: state.unreadCount,
    markAsRead: mocks.markAsRead,
    markAllAsRead: mocks.markAllAsRead,
    deleteNotification: mocks.deleteNotification,
    refresh: mocks.refresh,
  }),
}));

/**
 * The Chats list left this page (ADR-0244). The spy is the point: opening the
 * bell must never read the conversation list.
 */
vi.mock('@/frontend/state/chats/use-chat-threads', () => ({
  useChatThreads: mocks.useChatThreads,
}));

function notification(
  id: string,
  type: NotificationType,
  overrides: Partial<NotificationWithMeta> = {}
): NotificationWithMeta {
  return {
    id,
    user_id: 'user-1',
    type,
    title: id,
    body: null,
    metadata: {},
    is_read: false,
    created_at: '2026-10-01T00:00:00.000Z',
    read_at: null,
    timeAgo: 'قبل دقيقة',
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: 'user-1' };
  state.notifications = [];
  state.unreadCount = 0;
  state.screen = null;
});

describe('NotificationsView is one feed', () => {
  it('draws no tab list: conversations are the Chats destination now', () => {
    state.notifications = [notification('n1', 'system_announcement')];

    render(<NotificationsView />);

    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getByText('n1')).toBeInTheDocument();
  });

  it('never opens the chat list', () => {
    state.notifications = [notification('n1', 'system_announcement')];

    render(<NotificationsView />);

    expect(mocks.useChatThreads).not.toHaveBeenCalled();
  });

  it('paints the loading face while the feed answers, never the empty sentence', () => {
    state.screen = 'loading';

    render(<NotificationsView />);

    expect(screen.getByLabelText('جاري التَّحميل...')).toHaveAttribute('aria-busy', 'true');
    // The read that could fill the list has not answered: "nothing here" would
    // be a claim it has no evidence for (#2139).
    expect(screen.queryByText('لا توجد إشعارات')).not.toBeInTheDocument();
    expect(screen.queryByText('سجِّل الدُّخول لمتابعة إشعاراتك')).not.toBeInTheDocument();
  });

  it('paints the empty frame only when the list says the read answered empty', () => {
    state.screen = 'empty';

    render(<NotificationsView />);

    expect(screen.getByText('لا توجد إشعارات')).toBeInTheDocument();
  });

  it('offers a retry when the feed failed', () => {
    state.screen = 'failed';

    render(<NotificationsView />);
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));

    expect(mocks.refresh).toHaveBeenCalled();
  });
});

describe('NotificationsView rows', () => {
  it('links a row to the destination derived from its type and metadata', () => {
    state.notifications = [
      notification('n1', 'certificate_issued', {
        title: 'شهادة',
        metadata: { certificateCode: 'hello' },
      }),
    ];
    state.unreadCount = 1;

    render(<NotificationsView />);

    expect(screen.getByRole('link', { name: /شهادة/ })).toHaveAttribute('href', '/verify/hello');
  });

  it('opens a published post and names that press in the shared copy', () => {
    state.notifications = [
      notification('n1', 'post_published', {
        title: 'منشور جديد',
        metadata: { slug: 'new-post' },
      }),
    ];
    state.unreadCount = 1;

    render(<NotificationsView />);

    const row = screen.getByRole('link', { name: /منشور جديد/ });
    expect(row).toHaveAttribute('href', '/community/new-post');
    expect(row).toHaveTextContent('قراءة المنشور');
  });

  it('marks an unread row read when it is opened', () => {
    state.notifications = [
      notification('n1', 'certificate_issued', { metadata: { certificateCode: 'C-1' } }),
    ];
    state.unreadCount = 1;

    render(<NotificationsView />);
    fireEvent.click(screen.getByRole('link', { name: /n1/ }));

    expect(mocks.markAsRead).toHaveBeenCalledWith('n1');
  });

  it('leaves an already-read row alone when it is opened', () => {
    state.notifications = [
      notification('n1', 'certificate_issued', {
        is_read: true,
        read_at: '2026-10-01T00:00:00.000Z',
        metadata: { certificateCode: 'C-1' },
      }),
    ];

    render(<NotificationsView />);
    fireEvent.click(screen.getByRole('link', { name: /n1/ }));

    expect(mocks.markAsRead).not.toHaveBeenCalled();
  });

  it('renders a row with nowhere to go as a button that only marks it read', () => {
    state.notifications = [notification('n1', 'system_announcement', { title: 'إعلان' })];
    state.unreadCount = 1;

    render(<NotificationsView />);

    expect(screen.queryByRole('link', { name: /إعلان/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /إعلان/ }));
    expect(mocks.markAsRead).toHaveBeenCalledWith('n1');
  });

  it('deletes from the row without opening it', () => {
    state.notifications = [notification('n1', 'system_announcement')];
    state.unreadCount = 1;

    render(<NotificationsView />);
    fireEvent.click(screen.getByRole('button', { name: 'حذف الإشعار' }));

    expect(mocks.deleteNotification).toHaveBeenCalledWith('n1');
    expect(mocks.markAsRead).not.toHaveBeenCalled();
  });

  it('anchors the delete control at the row inline end, inside the pe-8 gutter', () => {
    state.notifications = [notification('n1', 'system_announcement')];
    state.unreadCount = 1;

    render(<NotificationsView />);

    // `end-3` is the logical-inset utility Tailwind generates. The physical spelling
    // `inset-inline-end-3` emits no CSS at all, leaving `top-3` as the only anchor, so the
    // control fell back to the row's inline start and sat on the notification text.
    const del = screen.getByRole('button', { name: 'حذف الإشعار' });
    expect(del).toHaveClass('absolute', 'top-3', 'end-3');
    expect(del.className).not.toContain('inset-inline-');
  });

  it('marks every row read from the header', () => {
    state.notifications = [notification('n1', 'system_announcement')];
    state.unreadCount = 1;

    render(<NotificationsView />);
    fireEvent.click(screen.getByRole('button', { name: /تحديد الكل كمقروء/ }));

    expect(mocks.markAllAsRead).toHaveBeenCalled();
  });
});

describe('NotificationsView guests', () => {
  it('prompts a signed-out visitor to sign in, and returns them to the page', () => {
    state.user = null;
    state.screen = 'guest';

    render(<NotificationsView />);

    expect(screen.getByText('سجِّل الدُّخول لمتابعة إشعاراتك')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'تسجيل الدُّخول' })).toHaveAttribute(
      'href',
      `/auth/login?redirect=${encodeURIComponent('/notifications')}`
    );
  });
});
