import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetOptionalUser = vi.fn();
const mockGetProfile = vi.fn();
const mockReadCalendar = vi.fn();
const mockReadUnread = vi.fn();
const mockReadNotificationUnread = vi.fn();

vi.mock('@/backend/middleware/auth-guard', () => ({
  getOptionalUser: () => mockGetOptionalUser(),
}));

vi.mock('@/backend/config/users', () => ({
  createServerUserProfileRepository: () => ({ getById: mockGetProfile }),
  createDateCalendarService: () => ({ read: mockReadCalendar }),
}));

vi.mock('@/backend/config/chat-unread', () => ({
  createChatUnreadReader: () => ({ read: mockReadUnread }),
}));

vi.mock('@/backend/config/notifications-unread', () => ({
  createNotificationUnreadReader: () => ({ read: mockReadNotificationUnread }),
}));

vi.mock('@/backend/config/env', () => ({
  env: { adminEmails: [] },
}));

import { getMe } from '@/backend/controllers/me';

const USER = { id: 'u-1', email: 'user@example.com' };
const CLIENT = {};

beforeEach(() => {
  vi.clearAllMocks();
  mockGetOptionalUser.mockResolvedValue({ user: USER, client: CLIENT });
  mockGetProfile.mockResolvedValue({
    id: 'u-1',
    name: '  سارة  ',
    avatar_url: '  ',
    username: 'sara',
    bio: 'نبذة',
    gender: 'feminine',
  });
  mockReadCalendar.mockResolvedValue('gregorian');
  mockReadUnread.mockResolvedValue({ messages: 9, conversations: 3 });
  mockReadNotificationUnread.mockResolvedValue(4);
});

describe('getMe', () => {
  it('starts the profile, calendar and both badge reads together instead of serially', async () => {
    let resolveProfile!: (value: unknown) => void;
    let resolveCalendar!: (value: string) => void;
    let resolveUnread!: (value: unknown) => void;
    let resolveNotificationUnread!: (value: number) => void;
    mockGetProfile.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveProfile = resolve;
        })
    );
    mockReadCalendar.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCalendar = resolve;
        })
    );
    mockReadUnread.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUnread = resolve;
        })
    );
    mockReadNotificationUnread.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveNotificationUnread = resolve;
        })
    );

    const pending = getMe();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockGetProfile).toHaveBeenCalledWith('u-1');
    expect(mockReadCalendar).toHaveBeenCalledWith('u-1');
    expect(mockReadUnread).toHaveBeenCalledTimes(1);
    expect(mockReadNotificationUnread).toHaveBeenCalledWith('u-1');

    resolveProfile({
      id: 'u-1',
      name: 'سارة',
      avatar_url: null,
      username: 'sara',
      bio: null,
      gender: 'feminine',
    });
    resolveCalendar('gregorian');
    resolveUnread({ messages: 9, conversations: 3 });
    resolveNotificationUnread(4);

    await expect(pending).resolves.toMatchObject({
      status: 200,
      body: {
        name: 'سارة',
        username: 'sara',
        gender: 'feminine',
        dateCalendar: 'gregorian',
        chatUnread: { messages: 9, conversations: 3 },
        notificationsUnread: 4,
      },
    });
  });

  it('keeps each independent read isolated when it fails', async () => {
    mockGetProfile.mockRejectedValue(new Error('profile down'));
    mockReadUnread.mockRejectedValue(new Error('badge down'));
    mockReadNotificationUnread.mockRejectedValue(new Error('bell down'));

    const result = await getMe();

    expect(result).toMatchObject({
      status: 200,
      body: {
        name: null,
        username: null,
        dateCalendar: 'gregorian',
        chatUnread: null,
        notificationsUnread: null,
      },
    });
  });

  it('reads nothing for a guest', async () => {
    mockGetOptionalUser.mockResolvedValue({ user: null, client: null });

    const result = await getMe();

    expect(result).toMatchObject({
      status: 200,
      body: { name: null, dateCalendar: 'hijri', chatUnread: null, notificationsUnread: null },
    });
    expect(mockGetProfile).not.toHaveBeenCalled();
    expect(mockReadCalendar).not.toHaveBeenCalled();
    expect(mockReadUnread).not.toHaveBeenCalled();
    expect(mockReadNotificationUnread).not.toHaveBeenCalled();
  });
});
