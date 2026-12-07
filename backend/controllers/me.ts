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
 */
export async function getMe(): Promise<HttpResult> {
  const { user } = await getOptionalUser();

  let name: string | null = null;
  let avatarUrl: string | null = null;
  let username: string | null = null;
  let bio: string | null = null;
  let gender: 'masculine' | 'feminine' | null = null;
  let dateCalendar: DateCalendar = DEFAULT_DATE_CALENDAR;
  if (user) {
    try {
      const profile = await createServerUserProfileRepository().getById(user.id);
      name = profile?.name?.trim() ? profile.name : null;
      avatarUrl = profile?.avatar_url?.trim() ? profile.avatar_url : null;
      username = profile?.username?.trim() ? profile.username : null;
      bio = profile?.bio?.trim() ? profile.bio : null;
      gender = profile?.gender ?? null;
    } catch {
      name = null;
      avatarUrl = null;
      username = null;
      bio = null;
      gender = null;
    }
    dateCalendar = await createDateCalendarService().read(user.id);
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
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
