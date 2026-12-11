-- Members do not write avatars or post images into the bucket directly (#2357).
--
-- #1787's 12 MP ceiling lived in the upload services, but the publishable key
-- and the member's own session reached the bucket without them: an under-5 MB
-- AVIF can be 64 MP, so an object the product refuses could still be stored and
-- then drawn through `avatar_url` or `cover_image`. The two INSERT policies are
-- gone; the avatar and post-image routes write with the service role after
-- `prepareBoundedImage` has bounded the pixels. `chat-attachments` keeps its
-- policy, and the table-level INSERT grant stays for it.
--
-- Run with `supabase test db` against the local stack. Everything here runs in
-- the transaction this file rolls back.

begin;

create extension if not exists pgtap;

select plan(7);

-- ---------------------------------------------------------------------------
-- The policies are gone, and a restrictive one keeps them gone
-- ---------------------------------------------------------------------------

select is(
  (
    select count(*)::int
      from pg_policies
     where schemaname = 'storage'
       and tablename = 'objects'
       and cmd = 'INSERT'
       and policyname in (
         'Authenticated users can upload their own avatar',
         'Authenticated users can upload to post-images'
       )
  ),
  0,
  'no INSERT policy admits a member write to avatars or post-images'
);

-- The refusal is the policy, not a missing table privilege: chat attachments
-- still upload from the browser and depend on that grant.
select ok(
  has_table_privilege('authenticated', 'storage.objects', 'INSERT'),
  'authenticated keeps INSERT on storage.objects for chat attachments'
);

select is(
  (
    select count(*)::int
      from pg_policies
     where schemaname = 'storage'
       and tablename = 'objects'
       and cmd = 'INSERT'
       and policyname = 'Members upload chat attachments'
  ),
  1,
  'the chat attachment INSERT policy stays'
);

select is(
  (
    select count(*)::int
      from pg_policies
     where schemaname = 'storage'
       and tablename = 'objects'
       and cmd = 'INSERT'
       and permissive = 'RESTRICTIVE'
       and policyname = 'Images are uploaded by the server'
  ),
  1,
  'a restrictive policy refuses image buckets even if a permissive one returns'
);

-- ---------------------------------------------------------------------------
-- A member cannot write the object
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-00000030a101')::text,
  true
);

set local role authenticated;

select throws_ok(
  $$
    insert into storage.objects (bucket_id, name)
    values (
      'avatars',
      '00000000-0000-0000-0000-00000030a101/00000000-0000-0000-0000-00000030c901.avif'
    )
  $$,
  '42501',
  null,
  'an authenticated member cannot upload an avatar object'
);

select throws_ok(
  $$
    insert into storage.objects (bucket_id, name)
    values (
      'post-images',
      '00000000-0000-0000-0000-00000030a101/00000000-0000-0000-0000-00000030c902.avif'
    )
  $$,
  '42501',
  null,
  'an authenticated member cannot upload a post image object'
);

-- ---------------------------------------------------------------------------
-- The server's write path still works
-- ---------------------------------------------------------------------------

reset role;
set local role service_role;

select lives_ok(
  $$
    insert into storage.objects (bucket_id, name, metadata)
    values (
      'avatars',
      '00000000-0000-0000-0000-00000030a101/00000000-0000-0000-0000-00000030c903.webp',
      '{"size": 1}'::jsonb
    )
  $$,
  'the service role still stores the bounded avatar'
);

select * from finish();

rollback;
