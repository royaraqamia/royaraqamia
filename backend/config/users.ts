import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/backend/models/database.types';
import { getAdminSupabase } from '@/backend/config/supabase';
import { createAdminUsersRepository } from '@/backend/repositories/users/admin-users-repository';
import {
  createUserProfileRepository,
  type UserProfileRepository,
} from '@/backend/repositories/users/user-profile-repository';
import {
  createPublicUsersRepository,
  type PublicUsersRepository,
} from '@/backend/repositories/users/public-users-repository';
import { createAvatarStorageRepository } from '@/backend/repositories/users/avatar-storage-repository';
import {
  createHomeServicesRepository,
  type HomeServicesRepository,
} from '@/backend/repositories/users/home-services-repository';
import { createDateCalendarRepository } from '@/backend/repositories/users/date-calendar-repository';
import { AdminUsersService } from '@/backend/services/users/admin-users-service';
import { DateCalendarService } from '@/backend/services/users/date-calendar-service';
import { ProfileService } from '@/backend/services/users/profile-service';
import { HomeServicesService } from '@/backend/services/users/home-services-service';
import { MentionsService } from '@/backend/services/users/mentions-service';

export function createAdminUsersService(supabase?: SupabaseClient<Database>): AdminUsersService {
  return new AdminUsersService(createAdminUsersRepository(supabase ?? getAdminSupabase()));
}

export function createServerUserProfileRepository(
  supabase?: SupabaseClient<Database>,
  admin: SupabaseClient<Database> = supabase ?? getAdminSupabase()
): UserProfileRepository {
  return createUserProfileRepository(supabase ?? admin, admin);
}

/** Public member directory; service-role because `users` is not anon-readable. */
export function createPublicUsersRepositoryServer(
  supabase?: SupabaseClient<Database>
): PublicUsersRepository {
  return createPublicUsersRepository(supabase ?? getAdminSupabase());
}

/**
 * Mentions resolved to real members (ADR-0192). Also the server-side door: the
 * post page answers its `@handles` from this service during its own render, the
 * same read the browser makes in a batch.
 */
export function createMentionsService(supabase?: SupabaseClient<Database>): MentionsService {
  return new MentionsService(createPublicUsersRepositoryServer(supabase));
}

export function createProfileService(supabase?: SupabaseClient<Database>): ProfileService {
  const admin = getAdminSupabase();
  const client = supabase ?? admin;
  return new ProfileService({
    profiles: createUserProfileRepository(client, admin),
    publicUsers: createPublicUsersRepository(client),
    // The profile row stays on the caller's client, but the bytes do not: the
    // bucket refuses a member INSERT since #2357, so the service role stores
    // the avatar `prepareAvatarFile` already bounded. The avatar column is
    // server-owned since #2683 and written through the same admin client.
    avatars: createAvatarStorageRepository(admin),
  });
}

/**
 * The caller's homepage apps (ADR-0143). User-scoped on purpose: the rows are
 * guarded by RLS as well, so the service is not the only thing keeping one
 * member's strip off another's screen.
 */
/**
 * The member's calendar choice, read by `/api/me` and written by the account
 * switch. Both clients resolve it from the same route (ADR-0098).
 */
export function createDateCalendarService(
  supabase?: SupabaseClient<Database>
): DateCalendarService {
  return new DateCalendarService(createDateCalendarRepository(supabase ?? getAdminSupabase()));
}

export function createHomeServicesService(
  supabase?: SupabaseClient<Database>
): HomeServicesService {
  const homeServices: HomeServicesRepository = createHomeServicesRepository(
    supabase ?? getAdminSupabase()
  );
  return new HomeServicesService({ homeServices });
}
