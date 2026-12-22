-- ============================================================
-- Bound the member-writable profile columns at the database (#2733)
--
-- `public.users` is reachable directly through the Supabase Data API with the
-- publishable key and a member's own session. The own-row UPDATE policy pins
-- only the row owner (`auth.uid() = id`), so the column grants are the whole
-- value boundary: `username`, `name`, `bio` and `last_seen_at` were writable
-- with no length/shape check, bypassing `UsernameSchema`, `ProfileNameSchema`
-- and `ProfileBioSchema` in `shared/contracts/users.ts`. One oversized or
-- malformed value then flowed into the public directory, cached roster and
-- profile pages, and `last_seen_at` could be forged into the future.
--
-- Three parts close that door:
--   1. `username` becomes server-written (the handle editor already goes
--      through the server profile repository); `last_seen_at` moves behind
--      `public.touch_last_seen()`, a SECURITY DEFINER RPC that stamps `now()`
--      for `auth.uid()` only.
--   2. CHECK constraints make the table itself enforce the same 3-30 handle
--      shape, 1-80 display name and 0-500 bio as the shared contracts. The
--      contract-to-SQL test pins the numbers together.
--   3. `assign_username` keeps generated handles inside the new bounds (short
--      slugs fall back to `user-<random>`, long collision suffixes stay <= 30),
--      and `handle_new_user` normalises/truncates signup metadata so a valid
--      signup never trips the new checks.
--
-- Existing production rows satisfy all three checks (read-only aggregate:
-- 0 bad usernames, 0 long names, 0 long bios, 0 future stamps).
--
-- Rollback:
--   grant update (username, last_seen_at) on public.users to authenticated;
--   alter table public.users drop constraint if exists users_username_shape;
--   alter table public.users drop constraint if exists users_name_length;
--   alter table public.users drop constraint if exists users_bio_length;
--   drop function if exists public.touch_last_seen();
--   -- restore the 20261009130000 assign_username and base handle_new_user
--   -- bodies if those function changes are reverted too.
-- ============================================================

-- ============================================================
-- The member-writable surface
-- ============================================================

-- The handle is identity, not member content: `/api/me/username` writes it
-- through the server profile repository, so the session role loses the column.
revoke update (username) on public.users from authenticated;

-- Presence is stamped by the heartbeat RPC below, never set by the member.
revoke update (last_seen_at) on public.users from authenticated;

comment on column public.users.username is
  'Public, lower-case, unique handle. Profile URL: /u/<username>. Auto-assigned from name on insert; changed through the server profile repository.';

comment on column public.users.last_seen_at is
  'The last time this member was foregrounded in the app; null means not seen since this column existed (ADR 0212). Stamped by public.touch_last_seen().';

-- ============================================================
-- Contract bounds as table constraints
-- ============================================================

alter table public.users
  add constraint users_username_shape check (
    char_length(username) between 3 and 30
    and username ~ E'^[a-z0-9\u0621-\u064A][a-z0-9\u0621-\u064A-]*[a-z0-9\u0621-\u064A]$'
  );

alter table public.users
  add constraint users_name_length check (
    name is null
    or (
      name = btrim(name, E' \t\n\r\f\v')
      and char_length(name) between 1 and 80
    )
  );

alter table public.users
  add constraint users_bio_length check (
    bio is null
    or (
      bio = btrim(bio, E' \t\n\r\f\v')
      and char_length(bio) <= 500
    )
  );

-- ============================================================
-- Generated handles stay inside the check
-- ============================================================

create or replace function public.assign_username()
returns trigger
language plpgsql
set search_path = 'public'
as $$
declare
  base text;
  candidate text;
  suffix int := 0;
  suffix_text text;
begin
  -- A handle the user (or the app) supplied wins; normalise and keep it.
  if new.username is not null and btrim(new.username) <> '' then
    new.username := lower(btrim(new.username));
    return new;
  end if;

  base := public.slugify_username(new.name);
  if base is null or base = '' then
    base := 'user-' || substr(md5(random()::text), 1, 6);
  end if;
  base := left(base, 30);
  if char_length(base) < 3 then
    base := 'user-' || substr(md5(random()::text), 1, 6);
  end if;

  candidate := base;
  loop
    exit when not exists (
      select 1
      from public.users
      where lower(username) = candidate
        and id is distinct from new.id
    );
    suffix := suffix + 1;
    suffix_text := suffix::text;
    candidate := left(base, greatest(1, 30 - char_length(suffix_text) - 1))
      || '-' || suffix_text;
  end loop;

  new.username := candidate;
  return new;
end;
$$;

-- Signup metadata is caller-controlled; normalise it to what the checks accept
-- before the row reaches public.users.
create or replace function public.handle_new_user()
 returns trigger
 language plpgsql
 security definer
 set search_path = 'public'
as $function$
declare
  v_name text;
  v_bio text;
begin
  v_name := btrim(coalesce(NEW.raw_user_meta_data->>'name', ''), E' \t\n\r\f\v');
  if v_name = '' then
    v_name := coalesce(nullif(split_part(NEW.email, '@', 1), ''), 'member');
  end if;
  v_name := left(v_name, 80);

  v_bio := btrim(coalesce(NEW.raw_user_meta_data->>'bio', ''), E' \t\n\r\f\v');
  v_bio := left(v_bio, 500);

  INSERT INTO public.users (id, email, name, avatar_url, bio)
  VALUES (
    NEW.id,
    NEW.email,
    v_name,
    COALESCE(NEW.raw_user_meta_data->>'avatar_url', ''),
    v_bio
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$function$;

-- ============================================================
-- The heartbeat RPC
-- ============================================================

create or replace function public.touch_last_seen()
returns void
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'authentication required'
      using errcode = '42501';
  end if;

  update public.users
     set last_seen_at = now()
   where id = v_user_id;
end;
$$;

revoke all on function public.touch_last_seen() from public, anon, authenticated;
grant execute on function public.touch_last_seen() to authenticated;
