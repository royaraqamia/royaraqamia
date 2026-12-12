-- ============================================================
-- A public.users row with no auth.users row is unverified, not NULL
--
-- `set_user_verified_on_insert` mirrors the signup's confirmed state from
-- `auth.users` in a BEFORE INSERT trigger:
--
--   select (au.email_confirmed_at is not null) into new.verified
--     from auth.users au where au.id = new.id;
--
-- When no auth row matches, the SELECT returns no row and `new.verified` stays
-- NULL, which the column's NOT NULL refuses. Production never sees it because
-- every row is written by `handle_new_user` on an auth insert; a direct insert —
-- a seam fixture, a service-side seed, a backfilled member — fails on the
-- trigger instead of writing the unverified row it asked for. The intent in
-- 20261009140000 is explicit ("verified defaults to false"; only a confirmed
-- address sets it), and `exists` expresses it without the NULL.
--
-- Found by the pgTAP suite on the replayed stack (#2443): every file that seeds
-- a member directly failed here before asserting anything.
--
-- Rollback: recreate the previous body from 20261009140000_add_users_verified.sql.
-- ============================================================

create or replace function public.set_user_verified_on_insert()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
begin
  new.verified := exists (
    select 1
      from auth.users au
     where au.id = new.id
       and au.email_confirmed_at is not null
  );
  return new;
end;
$$;

revoke execute on function public.set_user_verified_on_insert() from public, anon, authenticated;
