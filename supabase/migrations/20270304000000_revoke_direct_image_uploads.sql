-- ============================================================
-- Members no longer write avatars or post images into the bucket directly
--
-- #1787 put a 12 MP ceiling in `shared/contracts/images.ts` and enforced it in
-- the two upload services. Those services are not the trust boundary: the
-- publishable key is public by design, the member's own session satisfies the
-- bucket's INSERT policy, and bytes under 5 MB say nothing about pixels — an
-- AVIF under 200 KB can be 64 MP. A client that skips the form could therefore
-- store an object the product refuses, point `users.avatar_url` or a post's
-- `cover_image` at it (both are in the member's own write grants), and every
-- viewer — the installed WebView included — would decode it, either through
-- the delivery optimizer or straight from the public object URL.
--
-- Nothing in the product needs that path: the avatar and post-image forms
-- already upload through a service-role repository, so the write moves wholly
-- to the server, where `prepareBoundedImage` runs before the bytes are stored.
--
-- The two permissive policies are replaced by one restrictive policy, not by
-- nothing: a restrictive INSERT policy is ANDed with every permissive one, so
-- it also refuses these two buckets if a later migration ever adds a permissive
-- INSERT policy back. `check:storage-quotas` names both buckets as
-- server-written and fails that migration before it lands (#2357).
--
-- `chat-attachments` keeps its own permissive INSERT policy: that bucket
-- uploads bytes from the browser on purpose and is bounded by its own size
-- ceiling.
--
-- The byte quota trigger (`enforce_storage_quota`) is unchanged and still
-- bounds the server's writes: it finds its limits by `bucket_id`, not by which
-- role wrote the row.
--
-- Rollback:
--   drop policy if exists "Images are uploaded by the server" on storage.objects;
--   create policy "Authenticated users can upload their own avatar"
--     on storage.objects for insert to authenticated
--     with check (bucket_id = 'avatars'
--                 and (storage.foldername(name))[1] = auth.uid()::text);
--   create policy "Authenticated users can upload to post-images"
--     on storage.objects for insert to authenticated
--     with check (bucket_id = 'post-images'
--                 and (storage.foldername(name))[1] = auth.uid()::text);
-- ============================================================

drop policy if exists "Images are uploaded by the server" on storage.objects;
create policy "Images are uploaded by the server"
  on storage.objects as restrictive for insert
  to authenticated
  with check (bucket_id not in ('avatars', 'post-images'));

drop policy if exists "Authenticated users can upload their own avatar" on storage.objects;
drop policy if exists "Authenticated users can upload to post-images" on storage.objects;
