-- ============================================================
-- Make avatar storage references server-owned (#2683)
--
-- `users.avatar_url` and `assistant_identities.avatar_url` name objects in the
-- shared `avatars` bucket. The cleanup path deletes whatever object the stored
-- URL names with the service-role client, so a column a member can update
-- through the Data API is a member-chosen deletion target. Both columns become
-- server-written: the authenticated grant loses them while the member's other
-- profile and assistant fields stay editable under the same owner RLS.
--
-- Postgres column grants and relation grants are independent namespaces, so
-- the table-level INSERT/UPDATE on `assistant_identities` is revoked and
-- re-granted on every non-storage column; `users` already holds per-column
-- UPDATE grants, so `avatar_url` is revoked by name.
--
-- The application writes both columns through the service role beside the
-- Storage upload, and `AvatarStorageRepository.remove` checks the caller's own
-- folder before deleting anything. `service_role` keeps its full grant, which
-- is the server write path for both tables.
--
-- Rollback:
--   grant update (avatar_url) on public.users to authenticated;
--   revoke insert, update on public.assistant_identities from authenticated;
--   grant select, insert, update, delete on public.assistant_identities to authenticated;
-- ============================================================

revoke update (avatar_url) on public.users from authenticated;

revoke insert, update on public.assistant_identities from authenticated;

grant insert (
  user_id,
  assistant_key,
  name,
  avatar_variant,
  tone,
  note,
  created_at,
  updated_at,
  voice
) on public.assistant_identities to authenticated;

grant update (
  user_id,
  assistant_key,
  name,
  avatar_variant,
  tone,
  note,
  created_at,
  updated_at,
  voice
) on public.assistant_identities to authenticated;
