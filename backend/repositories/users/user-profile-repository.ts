import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/backend/models/database.types';

export interface UserProfileInput {
  id: string;
  email: string;
  name: string;
  avatar_url?: string | null;
}

export interface UserProfile {
  id: string;
  email: string;
  name: string | null;
  username: string;
  avatar_url: string | null;
  bio: string | null;
  is_admin: boolean;
  gender: 'masculine' | 'feminine' | null;
}

export interface UserProfileRepository {
  upsert(input: UserProfileInput): Promise<void>;
  /** Insert the row only if it does not exist; never overwrite an existing one. */
  createIfAbsent(input: UserProfileInput): Promise<void>;
  getById(id: string): Promise<UserProfile | null>;
  updateProfile(
    id: string,
    input: {
      name?: string | null;
      username?: string;
      avatar_url?: string | null;
      bio?: string | null;
      last_seen_at?: string | null;
      gender?: 'masculine' | 'feminine' | null;
    }
  ): Promise<void>;
}

/**
 * The profile row is read and edited on the caller's client so RLS remains the
 * row boundary. `avatar_url` is the exception: it names an object in the shared
 * `avatars` bucket, so the column is server-owned (#2683) and that write goes
 * through the second, service-role client. Attempting it on the caller's
 * client would be refused by the column grant, and trusting a member-written
 * value would let its cleanup delete another member's object.
 */
export function createUserProfileRepository(
  supabase: SupabaseClient<Database>,
  admin: SupabaseClient<Database> = supabase
): UserProfileRepository {
  return {
    async upsert(input) {
      // `username` is deliberately omitted: the assign_username trigger fills it
      // (and resolves collisions) on insert — see migration 20261009120000. The
      // generated Insert type requires it because the column is NOT NULL with no
      // default, which cannot express a trigger-filled column, so we narrow the
      // payload to everything but username.
      type UsersInsert = Database['public']['Tables']['users']['Insert'];
      const payload = {
        id: input.id,
        email: input.email,
        name: input.name,
        avatar_url: input.avatar_url ?? null,
        created_at: new Date().toISOString(),
      } satisfies Omit<UsersInsert, 'username'>;

      await supabase
        .from('users')
        .upsert(payload as UsersInsert)
        .maybeSingle();
    },

    async createIfAbsent(input) {
      // `username` is deliberately omitted (trigger-filled), exactly as above.
      type UsersInsert = Database['public']['Tables']['users']['Insert'];
      const payload = {
        id: input.id,
        email: input.email,
        name: input.name,
        avatar_url: input.avatar_url ?? null,
        created_at: new Date().toISOString(),
      } satisfies Omit<UsersInsert, 'username'>;

      const { error } = await supabase.from('users').insert(payload as UsersInsert);
      // 23505 = unique_violation: the row already exists (the handle_new_user
      // trigger, or a prior call), so there is nothing to do — and critically,
      // nothing to overwrite.
      if (error && error.code !== '23505') throw error;
    },

    async getById(id) {
      let { data, error } = await supabase
        .from('users')
        .select('id, email, name, username, avatar_url, bio, is_admin, gender')
        .eq('id', id)
        .maybeSingle();

      // A PR serves its build against the remote project before its migration
      // lands (ADR-0041); until then the column is absent and the caller sees
      // the neutral wording rather than a failed account read.
      if (error?.code === '42703' && /gender/i.test(error.message ?? '')) {
        ({ data, error } = await supabase
          .from('users')
          .select('id, email, name, username, avatar_url, bio, is_admin')
          .eq('id', id)
          .maybeSingle());
        if (data) (data as UserProfile).gender = null;
      }
      if (error) throw error;
      return data ?? null;
    },

    async updateProfile(id, input) {
      const updates: {
        name?: string | null;
        username?: string;
        bio?: string | null;
        last_seen_at?: string | null;
        gender?: 'masculine' | 'feminine' | null;
      } = {};
      if (input.name !== undefined) updates.name = input.name;
      if (input.username !== undefined) updates.username = input.username;
      if (input.bio !== undefined) updates.bio = input.bio;
      if (input.last_seen_at !== undefined) updates.last_seen_at = input.last_seen_at;
      if (input.gender !== undefined) updates.gender = input.gender;

      if (input.avatar_url !== undefined) {
        const { error } = await admin
          .from('users')
          .update({ ...updates, avatar_url: input.avatar_url })
          .eq('id', id);
        if (error) throw error;
        return;
      }

      if (Object.keys(updates).length === 0) return;
      const { error } = await supabase.from('users').update(updates).eq('id', id);
      if (error) throw error;
    },
  };
}
