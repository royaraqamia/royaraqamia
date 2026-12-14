-- ============================================================
-- Make public.categories.is_default server-owned (#2522)
--
-- `is_default` decides whether a category is served to somebody who does not
-- own it: the guest SpendTrack seed is read through the admin client with
-- `is_default = true`, and every member's category read unions the defaults
-- with their own rows. The table's RLS policies only scope writes to the
-- owner, so a signed-in member could publish a row into every visitor's
-- catalogue by setting the flag on their own category.
--
-- Revoke the table-wide INSERT/UPDATE `authenticated` holds and grant the
-- same privileges on every column except `is_default`. `service_role` and the
-- migration role keep their grants, so shipping the defaults and the admin
-- read are unchanged. The post-publication guard in
-- `private.guard_post_server_columns()` is the same rule for `posts`; here the
-- grant layer is the boundary `npm run check:grants` records.
--
-- Rollback:
--   revoke insert, update on public.categories from authenticated;
--   grant insert, update on public.categories to authenticated;
-- ============================================================

revoke insert, update on public.categories from authenticated;

grant insert (
  id,
  user_id,
  name,
  color_hex,
  created_at,
  client_id,
  updated_at,
  deleted_at,
  server_updated_at
) on public.categories to authenticated;

grant update (
  id,
  user_id,
  name,
  color_hex,
  created_at,
  client_id,
  updated_at,
  deleted_at,
  server_updated_at
) on public.categories to authenticated;
