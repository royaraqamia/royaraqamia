import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import {
  PROFILE_BIO_MAX_LENGTH,
  PROFILE_NAME_MAX_LENGTH,
  PROFILE_NAME_MIN_LENGTH,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
} from '@/shared/contracts/users-constants';
import { ProfileBioSchema, ProfileNameSchema, UsernameSchema } from '@/shared/contracts/users';

/**
 * The database is the value boundary for the member-writable profile columns
 * (#2733). There is no local Supabase stack in this checkout, so these
 * assertions read the migration and pin its limits to the shared contracts the
 * web and app validators use. The behavioural assertions live in
 * `supabase/tests/profile_column_bounds_test.sql`.
 */

const MIGRATION = 'supabase/migrations/20270339000000_profile_columns_server_bounded.sql';
const SQL = readFileSync(resolve(process.cwd(), MIGRATION), 'utf8');
const PGTAP = readFileSync(
  resolve(process.cwd(), 'supabase/tests/profile_column_bounds_test.sql'),
  'utf8'
);
const BASELINE = JSON.parse(
  readFileSync(resolve(process.cwd(), 'security/grant-baseline.json'), 'utf8')
) as {
  relations: Record<
    string,
    {
      anon: string[];
      authenticated: string[];
      columns?: Record<string, { authenticated: string[] }>;
    }
  >;
};

/** Comments stripped so prose about a rule cannot satisfy a pin for it. */
const withoutComments = (sql: string) => sql.replace(/--[^\n]*/g, ' ');
const flat = withoutComments(SQL).replace(/\s+/g, ' ').toLowerCase();

describe('profile column bounds are enforced at the database (#2733)', () => {
  it('revokes UPDATE on username and last_seen_at from authenticated', () => {
    expect(flat).toContain('revoke update (username) on public.users from authenticated');
    expect(flat).toContain('revoke update (last_seen_at) on public.users from authenticated');
    expect(flat).not.toMatch(/grant\s+update\s*\([^)]*username[^)]*\)\s+on\s+public\.users/);
    expect(flat).not.toMatch(/grant\s+update\s*\([^)]*last_seen_at[^)]*\)\s+on\s+public\.users/);
  });

  it('records the narrowed grants in the baseline', () => {
    expect(BASELINE.relations.users?.authenticated).toEqual(['SELECT']);
    expect(BASELINE.relations.users?.columns?.username).toBeUndefined();
    expect(BASELINE.relations.users?.columns?.last_seen_at).toBeUndefined();
    expect(BASELINE.relations.users?.columns?.avatar_url).toBeUndefined();
    for (const column of ['name', 'bio', 'gender', 'timezone', 'agent_tasks_paused']) {
      expect(BASELINE.relations.users?.columns?.[column]?.authenticated).toEqual(['UPDATE']);
    }
  });

  it('pins the SQL bounds to the shared profile contracts', () => {
    expect(flat).toContain(
      `char_length(username) between ${USERNAME_MIN_LENGTH} and ${USERNAME_MAX_LENGTH}`
    );
    expect(SQL).toContain(
      "username ~ E'^[a-z0-9\\u0621-\\u064A][a-z0-9\\u0621-\\u064A-]*[a-z0-9\\u0621-\\u064A]$'"
    );
    expect(flat).toContain(
      `char_length(name) between ${PROFILE_NAME_MIN_LENGTH} and ${PROFILE_NAME_MAX_LENGTH}`
    );
    expect(flat).toContain(`char_length(bio) <= ${PROFILE_BIO_MAX_LENGTH}`);

    expect(UsernameSchema.safeParse('ab').success).toBe(false);
    expect(UsernameSchema.safeParse('abc').success).toBe(true);
    expect(UsernameSchema.safeParse('a'.repeat(USERNAME_MAX_LENGTH)).success).toBe(true);
    expect(UsernameSchema.safeParse('a'.repeat(USERNAME_MAX_LENGTH + 1)).success).toBe(false);
    expect(UsernameSchema.safeParse('رؤية').success).toBe(true);
    expect(UsernameSchema.safeParse('-abc').success).toBe(false);

    expect(ProfileNameSchema.safeParse('').success).toBe(false);
    expect(ProfileNameSchema.safeParse('a'.repeat(PROFILE_NAME_MAX_LENGTH)).success).toBe(true);
    expect(ProfileNameSchema.safeParse('a'.repeat(PROFILE_NAME_MAX_LENGTH + 1)).success).toBe(
      false
    );

    expect(ProfileBioSchema.safeParse('a'.repeat(PROFILE_BIO_MAX_LENGTH)).success).toBe(true);
    expect(ProfileBioSchema.safeParse('a'.repeat(PROFILE_BIO_MAX_LENGTH + 1)).success).toBe(false);
  });

  it('moves the heartbeat behind a SECURITY DEFINER RPC', () => {
    const start = flat.indexOf('function public.touch_last_seen()');
    expect(start).toBeGreaterThanOrEqual(0);
    const body = flat.slice(start);
    expect(body).toContain('security definer');
    expect(body).toContain("set search_path = 'public'");
    expect(body).toContain('v_user_id uuid := auth.uid()');
    expect(body).toContain("raise exception 'authentication required'");
    expect(body).toContain("using errcode = '42501'");
    expect(body).toContain('set last_seen_at = now()');
    expect(body).toContain('where id = v_user_id');
    expect(flat).toContain(
      'revoke all on function public.touch_last_seen() from public, anon, authenticated'
    );
    expect(flat).toContain('grant execute on function public.touch_last_seen() to authenticated');
  });

  it('keeps generated handles and signup metadata inside the bounds', () => {
    expect(flat).toContain('create or replace function public.assign_username()');
    expect(flat).toContain('char_length(base) < 3');
    expect(flat).toContain('greatest(1, 30 - char_length(suffix_text) - 1)');
    expect(flat).toContain('create or replace function public.handle_new_user()');
    expect(flat).toContain('left(v_name, 80)');
    expect(flat).toContain('left(v_bio, 500)');
  });

  it('documents its rollback', () => {
    expect(SQL).toContain('grant update (username, last_seen_at) on public.users to authenticated');
    expect(SQL).toContain('drop constraint if exists users_username_shape');
    expect(SQL).toContain('drop constraint if exists users_name_length');
    expect(SQL).toContain('drop constraint if exists users_bio_length');
    expect(SQL).toContain('drop function if exists public.touch_last_seen()');
  });

  it('ships pgTAP assertions for direct Data API writes', () => {
    expect(PGTAP).toContain('select plan(');
    expect(PGTAP).toContain('users_username_shape');
    expect(PGTAP).toContain('users_name_length');
    expect(PGTAP).toContain('users_bio_length');
    expect(PGTAP).toContain('public.touch_last_seen()');
  });
});
