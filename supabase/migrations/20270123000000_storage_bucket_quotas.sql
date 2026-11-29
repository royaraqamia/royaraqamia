-- ============================================================
-- One storage ceiling, wherever the bytes land (#2028)
--
-- Three buckets accept member writes: `avatars`, `post-images` and
-- `chat-attachments`. Only `post-images` had a cap at the object: the other two
-- were bounded by a per-file setting and nothing else, so a member could keep
-- uploading into a bucket whose policy admits their own session and fill the
-- project's shared storage. The app's own ceilings are read by a route the
-- browser is free to skip — a chat attachment's bytes go straight from the
-- browser into the bucket — so a check in a service is not a boundary.
--
-- This replaces the bucket-specific `private.enforce_post_image_quota()` with
-- one trigger on `storage.objects` that finds its limits by `bucket_id`:
--
--   avatars          100 MB per member   500 MB project
--   post-images      100 MB per member   500 MB project  (unchanged)
--   chat-attachments 100 MB per member   500 MB project
--
-- The numbers stay on `app_settings`, where an operator can move them without
-- a deploy. `private.storage_bucket_quotas` is the one row-per-bucket registry
-- that maps a bucket to its pair; adding a bucket to it is what opts that
-- bucket into the cap, and `npm run check:storage-quotas` fails when a bucket
-- that grants INSERT to `authenticated` has no row there.
--
-- Storage writes an object in two steps: an INSERT with no metadata to check
-- RLS, then a second write (an INSERT or an UPDATE of `metadata`, depending on
-- the Storage version) carrying the bytes it actually stored. The trigger
-- watches both events and does nothing until that number exists — it never
-- trusts a declared size. A refusal raises under errcode 53400, the code the
-- services already turn into the product's sentence, and rolls the write back
-- so an over-cap object is never left in the bucket.
--
-- The owner is the folder for `avatars` and `post-images` (their policies use
-- `(storage.foldername(name))[1] = auth.uid()::text`), and `storage.objects.owner`
-- for `chat-attachments`, whose first folder is the conversation, not the
-- member. Every object's id is excluded from its own sum so Storage's second
-- write cannot count the bytes twice.
--
-- Rollback:
--   drop trigger if exists enforce_post_image_quota on storage.objects;
--   -- restore the old body from 20261219000000_post_image_storage_quota.sql
--   create or replace trigger enforce_post_image_quota
--     after insert or update of metadata on storage.objects
--     for each row execute function private.enforce_post_image_quota();
--   drop view if exists private.storage_bucket_quotas;
--   alter table public.app_settings
--     drop column if exists avatar_member_bytes,
--     drop column if exists avatar_project_bytes;
-- ============================================================

-- ------------------------------------------------------------
-- The avatar numbers, alongside the other two buckets' pairs
-- ------------------------------------------------------------

alter table public.app_settings
  add column if not exists avatar_member_bytes bigint not null default 104857600,
  add column if not exists avatar_project_bytes bigint not null default 524288000;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'app_settings_avatar_allowances'
  ) then
    alter table public.app_settings
      add constraint app_settings_avatar_allowances
      check (
        avatar_member_bytes > 0
        and avatar_project_bytes > 0
        and avatar_member_bytes <= avatar_project_bytes
      );
  end if;
end;
$$;

-- ------------------------------------------------------------
-- The one registry: a bucket's pair of ceilings
-- ------------------------------------------------------------

-- A view, not another copy of the numbers: a row exists only when the bucket
-- is named here, and the bytes it reports are always the current settings.
-- Private because no client reads it; the trigger and the test are the only
-- callers.
create or replace view private.storage_bucket_quotas as
select 'avatars'::text as bucket_id,
       s.avatar_member_bytes as member_bytes,
       s.avatar_project_bytes as project_bytes
  from public.app_settings s
 where s.id
union all
select 'post-images'::text as bucket_id,
       s.post_image_member_bytes as member_bytes,
       s.post_image_project_bytes as project_bytes
  from public.app_settings s
 where s.id
union all
select 'chat-attachments'::text as bucket_id,
       s.chat_attachment_member_bytes as member_bytes,
       s.chat_attachment_project_bytes as project_bytes
  from public.app_settings s
 where s.id;

revoke all on private.storage_bucket_quotas from public, anon, authenticated;

-- ------------------------------------------------------------
-- The write-time ceiling
-- ------------------------------------------------------------

create or replace function private.enforce_storage_quota()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_member_limit bigint;
  v_project_limit bigint;
  v_owner        text;
  v_bytes        bigint;
  v_member_used  bigint;
  v_project_used bigint;
  v_member_error text;
  v_project_error text;
begin
  -- A bucket without a row is not a member-writable bucket (the android bucket
  -- is service-role only). check:storage-quotas is what stops a new INSERT-
  -- granting bucket from quietly landing without one.
  select q.member_bytes, q.project_bytes
    into v_member_limit, v_project_limit
    from private.storage_bucket_quotas q
   where q.bucket_id = new.bucket_id;

  if not found then
    return new;
  end if;

  v_owner := case
    when new.bucket_id = 'chat-attachments' then new.owner::text
    else (storage.foldername(new.name))[1]
  end;

  -- Wait for the second write, which is where Storage records the bytes. The
  -- digits-only test bounds the cast below bigint's ceiling and turns a
  -- malformed value into "not measured yet", not a cast error.
  if new.metadata is null or new.metadata->>'size' !~ '^[0-9]{1,18}$' then
    return new;
  end if;
  v_bytes := (new.metadata->>'size')::bigint;

  if v_owner is null or v_owner = '' then
    return new;
  end if;

  -- Serialise uploads per bucket: two members reading the same project total
  -- in the same instant must not both pass the wall. The post-images key is
  -- the old trigger's, so that bucket keeps its existing lock behaviour.
  perform pg_advisory_xact_lock(hashtextextended(new.bucket_id || '-quota', 0));

  -- Exclude this row: it is already in the sum, and Storage's second write can
  -- change the object's id. Count the object, not a row in any app table — an
  -- object uploaded and never attached to a message is still spent bytes.
  select coalesce(sum(case
                        when case
                               when new.bucket_id = 'chat-attachments' then o.owner::text = v_owner
                               else (storage.foldername(o.name))[1] = v_owner
                             end
                        then (o.metadata->>'size')::bigint else 0
                      end), 0)::bigint,
         coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint
    into v_member_used, v_project_used
    from storage.objects o
   where o.bucket_id = new.bucket_id
     and o.id <> new.id
     and o.metadata->>'size' ~ '^[0-9]{1,18}$';

  -- The exact text is the key each service maps to its sentence. Post images
  -- keep theirs; the other two buckets get their own.
  v_member_error := case new.bucket_id
    when 'avatars' then 'avatar member storage is full'
    when 'chat-attachments' then 'chat attachment member storage is full'
    else 'post image member storage is full'
  end;
  v_project_error := case new.bucket_id
    when 'avatars' then 'avatar project storage is full'
    when 'chat-attachments' then 'chat attachment project storage is full'
    else 'post image project storage is full'
  end;

  if v_member_used + v_bytes > v_member_limit then
    raise exception '%', v_member_error using errcode = '53400';
  end if;

  if v_project_used + v_bytes > v_project_limit then
    raise exception '%', v_project_error using errcode = '53400';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_storage_quota() from public, anon, authenticated;

-- CREATE OR REPLACE repoints the existing trigger at the general function. It
-- keeps the old name: ALTER TRIGGER needs ownership of storage.objects, which
-- the migration role does not have (the integration's apply failed on exactly
-- that statement), and the name is internal — no client calls the trigger. The
-- old function is left defined (already revoked from every client role) because
-- dropping it is a migration a person has to approve; it has no callers.
create or replace trigger enforce_post_image_quota
  after insert or update of metadata on storage.objects
  for each row execute function private.enforce_storage_quota();
