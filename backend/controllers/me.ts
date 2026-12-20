import { createChatUnreadReader } from '@/backend/config/chat-unread';
import { createNotificationUnreadReader } from '@/backend/config/notifications-unread';
import { env } from '@/backend/config/env';
import {
  createDateCalendarService,
  createServerUserProfileRepository,
} from '@/backend/config/users';
import { getOptionalUser } from '@/backend/middleware/auth-guard';
import { isAdmin } from '@/backend/shared/admin-validator';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { DEFAULT_DATE_CALENDAR, type DateCalendar } from '@/shared/date-calendar';

/**
 * The calling user's display name, avatar and Admin status, for the header menu.
 * The Admin allowlist is never sent to the client; only this boolean is.
 *
 * `name` and `avatarUrl` are read from the profile row rather than the auth
 * token: they are the values the profile editor owns, and this also covers
 * accounts whose auth metadata predates the signup name (or was never set by an
 * OAuth provider).
 *
 * The same answer carries the Chats badge (#2393) and the bell's unread alerts
 * badge (#2627): the chrome is root-mounted and this read already happens once
 * per page life, so both counts ride it instead of second and third
 * authenticated round trips. A failed or absent count is `null`; each badge
 * then reads its own aggregate.
 */
export async function getMe(): Promise<HttpResult> {
  const { user, client } = await getOptionalUser();

  let name: string | null = null;
  let avatarUrl: string | null = null;
  let username: string | null = null;
  let bio: string | null = null;
  let gender: 'masculine' | 'feminine' | null = null;
  let dateCalendar: DateCalendar = DEFAULT_DATE_CALENDAR;
  let chatUnread: { messages: number; conversations: number } | null = null;
  let notificationsUnread: number | null = null;
  if (user) {
    // The profile, calendar and badges are independent reads; the shell boot
    // should pay the slowest one, not their sum (#2547).
    const [profile, calendar, unread, unreadNotifications] = await Promise.all([
      (async () => {
        try {
          return await createServerUserProfileRepository().getById(user.id);
        } catch {
          return null;
        }
      })(),
      createDateCalendarService().read(user.id),
      client
        ? (async () => {
            try {
              return await createChatUnreadReader(client).read();
            } catch {
              // A count that could not be read is not "nothing unread".
              return null;
            }
          })()
        : Promise.resolve(null),
      client
        ? (async () => {
            try {
              return await createNotificationUnreadReader(client).read(user.id);
            } catch {
              // A count that could not be read is not "nothing unread".
              return null;
            }
          })()
        : Promise.resolve(null),
    ]);

    name = profile?.name?.trim() ? profile.name : null;
    avatarUrl = profile?.avatar_url?.trim() ? profile.avatar_url : null;
    username = profile?.username?.trim() ? profile.username : null;
    bio = profile?.bio?.trim() ? profile.bio : null;
    gender = profile?.gender ?? null;
    dateCalendar = calendar;
    chatUnread = unread;
    notificationsUnread = unreadNotifications;
  }

  return jsonResult(
    200,
    {
      isAdmin: isAdmin(user?.email ?? '', env.adminEmails),
      name,
      // The card shows the account's own address, as the page's session does;
      // it never leaves the caller's own read (#946).
      email: user?.email ?? null,
      avatarUrl,
      username,
      bio,
      gender,
      // The same field the app reads to choose its calendar; guests get the
      // shipped default because they have no account to store one on.
      dateCalendar,
      chatUnread,
      notificationsUnread,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
