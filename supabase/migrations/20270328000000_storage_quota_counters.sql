-- ============================================================
-- Quota accounting reads maintained counters, not every row (#2618)
--
-- The three member-writable Storage buckets and the chat attachment ledger
-- computed every cap by summing the whole bucket or the whole
-- `public.chat_attachments` table on each write and on each composer read.
-- The Storage trigger also held a bucket-wide transaction advisory lock across
-- that scan, so every upload in a bucket serialised behind every other upload.
-- At the project caps that scan was already thousands of rows and grew with
-- the data.
--
-- Two maintained counters replace the sums:
--
--   public.storage_bucket_usage(bucket_id, owner_key, bytes)
--     one row per bucket and owner (a member uuid, or `project`), kept in step
--     with `storage.objects` by `private.enforce_storage_quota()` on insert,
--     metadata update and delete. Storage's two-step upload
--     (`INSERT` without metadata, then `UPDATE` metadata) is idempotent: only
--     the size change is applied, so a replayed metadata update adds nothing.
--
--   public.chat_attachment_usage(subject, window_name, window_start, bytes)
--     the member's Damascus-day and lifetime rows plus the project lifetime
--     row, kept in step with `public.chat_attachments` by the insert quota
--     trigger and the delete trigger. `public.chat_attachment_allowance()`
--     reads three rows instead of three `sum()`s.
--
-- A counter mutation is one atomic upsert on the counter's primary key. That
-- row lock is the only serialisation: no bucket-wide advisory lock and no scan
-- of `storage.objects` or `chat_attachments` sits behind it. A refusal raises
-- under the existing 53400 and sentences, rolling back the counter mutation
-- with the refused write.
--
-- `public.reconcile_storage_quotas()` reports any counter/ledger drift as a
-- mismatch count and details; `public.sweep_storage_quota_counters()` is the
-- nightly cron entry that prunes old daily rows and reports the same mismatch
-- count. `public.rebuild_storage_usage_counters()` recomputes both tables from
-- the ledgers and is called by this migration to seed the existing rows.
--
-- Rollback:
--   select cron.unschedule('storage-quota-reconcile');
--   delete from public.scheduled_job_expectation
--    where jobid in (select jobid from cron.job where jobname = 'storage-quota-reconcile');
--   drop trigger if exists trg_chat_attachments_usage_delete on public.chat_attachments;
--   drop function if exists private.maintain_chat_attachment_usage();
--   drop function if exists public.sweep_storage_quota_counters();
--   drop function if exists public.reconcile_storage_quotas();
--   drop function if exists public.rebuild_storage_usage_counters();
--   drop function if exists private.chat_attachment_usage_bytes(text, text, timestamptz);
--   drop function if exists private.bump_chat_attachment_usage(text, text, timestamptz, bigint);
--   drop function if exists private.bump_storage_bucket_usage(text, text, bigint);
--   drop table if exists public.chat_attachment_usage;
--   drop table if exists public.storage_bucket_usage;
--   -- restore private.enforce_storage_quota from 20270123000000_storage_bucket_quotas.sql,
--   -- private.enforce_chat_attachment_quota from 20261117090000_chat_attachment_stored_size.sql,
--   -- private.enforce_chat_draft_attachments from 20270309000000_chat_draft_attachments.sql,
--   -- public.chat_attachment_allowance from 20261106090000_chat_attachment_allowances.sql,
--   -- public.chat_attachment_bytes_used from 20261105090000_chat_attachments_bucket.sql,
--   -- and the enforce_post_image_quota trigger's event list from 20270123000000.
-- ============================================================

-- ------------------------------------------------------------
-- The counters
-- ------------------------------------------------------------

create table if not exists public.storage_bucket_usage (
  bucket_id text not null,
  owner_key text not null,
  bytes bigint not null default 0 check (bytes >= 0),
  updated_at timestamptz not null default now(),
  primary key (bucket_id, owner_key)
);

alter table public.storage_bucket_usage enable row level security;

revoke all on public.storage_bucket_usage from public, anon, authenticated;
grant select on public.storage_bucket_usage to service_role;

comment on table public.storage_bucket_usage is
  'Maintained Storage byte meter per (bucket_id, owner_key); owner_key is the member uuid or project. Derived from storage.objects, never the source of truth (#2618).';

create table if not exists public.chat_attachment_usage (
  subject text not null,
  window_name text not null check (window_name in ('daily', 'lifetime')),
  window_start timestamptz not null,
  bytes bigint not null default 0 check (bytes >= 0),
  updated_at timestamptz not null default now(),
  primary key (subject, window_name, window_start)
);

create index if not exists idx_chat_attachment_usage_window
  on public.chat_attachment_usage (window_name, window_start);

alter table public.chat_attachment_usage enable row level security;

revoke all on public.chat_attachment_usage from public, anon, authenticated;
grant select on public.chat_attachment_usage to service_role;

comment on table public.chat_attachment_usage is
  'Maintained chat attachment byte meter per (subject, window_name, window_start); subject is u:<uuid> or project, lifetime uses -infinity (#2618).';

-- ------------------------------------------------------------
-- Atomic counter mutations
-- ------------------------------------------------------------

-- One upsert on the primary key: the row lock it takes is the serialisation
-- point. A positive delta is applied before the caller checks the ceiling; the
-- caller raises on a crossed ceiling, which rolls the increment back with the
-- refused write. A zero delta still locks/touches the row (the backdated daily
-- check needs the lock); a negative delta floors at zero so a delete of an
-- uncounted legacy object cannot make the counter negative.
create or replace function private.bump_storage_bucket_usage(
  p_bucket_id text,
  p_owner_key text,
  p_delta bigint
)
returns bigint
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_bytes bigint;
begin
  if p_delta < 0 then
    update public.storage_bucket_usage
       set bytes = greatest(bytes + p_delta, 0),
           updated_at = now()
     where bucket_id = p_bucket_id
       and owner_key = p_owner_key
    returning bytes into v_bytes;

    return coalesce(v_bytes, 0);
  end if;

  insert into public.storage_bucket_usage as u (bucket_id, owner_key, bytes)
  values (p_bucket_id, p_owner_key, p_delta)
  on conflict (bucket_id, owner_key)
  do update
     set bytes = u.bytes + excluded.bytes,
         updated_at = now()
  returning bytes into v_bytes;

  return v_bytes;
end;
$$;

revoke all on function private.bump_storage_bucket_usage(text, text, bigint)
  from public, anon, authenticated;

create or replace function private.bump_chat_attachment_usage(
  p_subject text,
  p_window text,
  p_window_start timestamptz,
  p_delta bigint
)
returns bigint
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_bytes bigint;
begin
  if p_delta < 0 then
    update public.chat_attachment_usage
       set bytes = greatest(bytes + p_delta, 0),
           updated_at = now()
     where subject = p_subject
       and window_name = p_window
       and window_start = p_window_start
    returning bytes into v_bytes;

    return coalesce(v_bytes, 0);
  end if;

  insert into public.chat_attachment_usage as u
    (subject, window_name, window_start, bytes)
  values
    (p_subject, p_window, p_window_start, p_delta)
  on conflict (subject, window_name, window_start)
  do update
     set bytes = u.bytes + excluded.bytes,
         updated_at = now()
  returning bytes into v_bytes;

  return v_bytes;
end;
$$;

revoke all on function private.bump_chat_attachment_usage(text, text, timestamptz, bigint)
  from public, anon, authenticated;

create or replace function private.chat_attachment_usage_bytes(
  p_subject text,
  p_window text,
  p_window_start timestamptz
)
returns bigint
language sql
stable
security definer
set search_path = 'public'
as $$
  select coalesce((
    select u.bytes
      from public.chat_attachment_usage u
     where u.subject = p_subject
       and u.window_name = p_window
       and u.window_start = p_window_start
  ), 0)::bigint;
$$;

revoke all on function private.chat_attachment_usage_bytes(text, text, timestamptz)
  from public, anon, authenticated;

-- ------------------------------------------------------------
-- The Storage quota trigger: counters, no bucket-wide lock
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
  v_bucket       text;
  v_owner        text;
  v_old_bytes    bigint := 0;
  v_new_bytes    bigint := 0;
  v_delta        bigint;
  v_used         bigint;
  v_member_error text;
  v_project_error text;
begin
  -- A delete returns the object's bytes to its owner and the project. The
  -- counter row is the only lock taken, and only for this one update.
  if tg_op = 'DELETE' then
    v_bucket := old.bucket_id;

    if not exists (
      select 1 from private.storage_bucket_quotas q where q.bucket_id = v_bucket
    ) then
      return null;
    end if;

    if old.metadata is null
       or old.metadata->>'size' !~ '^[0-9]{1,18}$' then
      return null;
    end if;

    v_owner := case
      when old.bucket_id = 'chat-attachments' then old.owner::text
      else (storage.foldername(old.name))[1]
    end;

    if v_owner is null or v_owner = '' then
      return null;
    end if;

    v_old_bytes := (old.metadata->>'size')::bigint;
    perform private.bump_storage_bucket_usage(v_bucket, v_owner, -v_old_bytes);
    perform private.bump_storage_bucket_usage(v_bucket, 'project', -v_old_bytes);
    return null;
  end if;

  v_bucket := new.bucket_id;

  -- A bucket without a row is not a member-writable quota-managed bucket.
  select q.member_bytes, q.project_bytes
    into v_member_limit, v_project_limit
    from private.storage_bucket_quotas q
   where q.bucket_id = v_bucket;

  if not found then
    return new;
  end if;

  v_owner := case
    when new.bucket_id = 'chat-attachments' then new.owner::text
    else (storage.foldername(new.name))[1]
  end;

  if v_owner is null or v_owner = '' then
    return new;
  end if;

  -- Storage records the bytes on the second write; the digits-only test bounds
  -- the cast and treats a malformed value as not measured.
  if new.metadata is not null
     and new.metadata->>'size' ~ '^[0-9]{1,18}$' then
    v_new_bytes := (new.metadata->>'size')::bigint;
  end if;

  if tg_op = 'UPDATE' then
    if old.metadata is not null
       and old.metadata->>'size' ~ '^[0-9]{1,18}$' then
      v_old_bytes := (old.metadata->>'size')::bigint;
    end if;
  end if;

  -- Only the change in recorded size moves the counters: a replay of the same
  -- metadata update is a no-op, and the first metadata-less insert is too.
  v_delta := v_new_bytes - v_old_bytes;
  if v_delta = 0 then
    return new;
  end if;

  v_member_error := case v_bucket
    when 'avatars' then 'avatar member storage is full'
    when 'chat-attachments' then 'chat attachment member storage is full'
    else 'post image member storage is full'
  end;
  v_project_error := case v_bucket
    when 'avatars' then 'avatar project storage is full'
    when 'chat-attachments' then 'chat attachment project storage is full'
    else 'post image project storage is full'
  end;

  if v_delta > 0 then
    v_used := private.bump_storage_bucket_usage(v_bucket, v_owner, v_delta);
    if v_used > v_member_limit then
      raise exception '%', v_member_error using errcode = '53400';
    end if;

    v_used := private.bump_storage_bucket_usage(v_bucket, 'project', v_delta);
    if v_used > v_project_limit then
      raise exception '%', v_project_error using errcode = '53400';
    end if;
  else
    perform private.bump_storage_bucket_usage(v_bucket, v_owner, v_delta);
    perform private.bump_storage_bucket_usage(v_bucket, 'project', v_delta);
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_storage_quota() from public, anon, authenticated;

-- CREATE OR REPLACE keeps the old trigger name and needs no ownership of
-- storage.objects. DELETE joins the event list so a sweep or tombstone returns
-- the counters; the update still watches metadata, where the size arrives.
create or replace trigger enforce_post_image_quota
  after insert or update of metadata or delete on storage.objects
  for each row execute function private.enforce_storage_quota();

-- ------------------------------------------------------------
-- The chat attachment quota trigger: counters, same four refusals
-- ------------------------------------------------------------

create or replace function private.enforce_chat_attachment_quota()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_file        bigint;
  v_daily       bigint;
  v_member      bigint;
  v_project     bigint;
  v_stored      bigint;
  v_day         timestamptz := private.damascus_day_start();
  v_subject     text;
  v_new_today   bigint;
  v_new_member  bigint;
  v_new_project bigint;
begin
  select s.chat_attachment_file_bytes,
         s.chat_attachment_daily_bytes,
         s.chat_attachment_member_bytes,
         s.chat_attachment_project_bytes
    into v_file, v_daily, v_member, v_project
    from public.app_settings s
   where s.id;

  -- The object is the only witness to its own size: read what Storage recorded
  -- rather than the number the caller sent.
  select case
           when o.metadata->>'size' ~ '^[0-9]{1,18}$'
             then (o.metadata->>'size')::bigint
         end
    into v_stored
    from storage.objects o
   where o.bucket_id = 'chat-attachments'
     and o.name = new.storage_path;

  if v_stored is null then
    raise exception 'chat attachment size is unknown' using errcode = '53400';
  end if;

  new.byte_size := v_stored;

  if new.byte_size > v_file then
    raise exception 'chat attachment file is too large' using errcode = '53400';
  end if;

  v_subject := 'u:' || new.uploader_id::text;

  -- Each bump locks its counter row and returns the post-increment total; a
  -- refusal raises, rolling back every bump with the refused insert.
  if new.created_at >= v_day then
    v_new_today := private.bump_chat_attachment_usage(
      v_subject, 'daily', v_day, new.byte_size
    );
  else
    -- A backdated row is not in today's ledger; it still had to fit today's
    -- remaining allowance when it was written, as the old sum check did.
    v_new_today := private.bump_chat_attachment_usage(
      v_subject, 'daily', v_day, 0
    ) + new.byte_size;
  end if;

  if v_new_today > v_daily then
    raise exception 'chat attachment daily allowance reached' using errcode = '53400';
  end if;

  v_new_member := private.bump_chat_attachment_usage(
    v_subject, 'lifetime', '-infinity'::timestamptz, new.byte_size
  );
  if v_new_member > v_member then
    raise exception 'chat attachment storage is full' using errcode = '53400';
  end if;

  v_new_project := private.bump_chat_attachment_usage(
    'project', 'lifetime', '-infinity'::timestamptz, new.byte_size
  );
  if v_new_project > v_project then
    raise exception 'chat attachment project storage is full' using errcode = '53400';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_chat_attachment_quota()
  from public, anon, authenticated;

-- A deleted attachment row (tombstone, thread delete, uploader delete) returns
-- its bytes to the member lifetime, project lifetime and its creation day's
-- daily counter, in the same transaction as the delete.
create or replace function private.maintain_chat_attachment_usage()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_subject text;
  v_day     timestamptz;
begin
  v_subject := 'u:' || old.uploader_id::text;
  v_day := private.window_start_at('daily', old.created_at);

  perform private.bump_chat_attachment_usage(
    v_subject, 'lifetime', '-infinity'::timestamptz, -old.byte_size
  );
  perform private.bump_chat_attachment_usage(
    'project', 'lifetime', '-infinity'::timestamptz, -old.byte_size
  );
  perform private.bump_chat_attachment_usage(
    v_subject, 'daily', v_day, -old.byte_size
  );
  return old;
end;
$$;

revoke all on function private.maintain_chat_attachment_usage()
  from public, anon, authenticated;

drop trigger if exists trg_chat_attachments_usage_delete on public.chat_attachments;
create trigger trg_chat_attachments_usage_delete
  after delete on public.chat_attachments
  for each row execute function private.maintain_chat_attachment_usage();

-- ------------------------------------------------------------
-- The composer's reads
-- ------------------------------------------------------------

create or replace function public.chat_attachment_allowance()
returns table (
  file_bytes         bigint,
  today_used_bytes   bigint,
  today_limit_bytes  bigint,
  total_used_bytes   bigint,
  total_limit_bytes  bigint,
  project_used_bytes bigint,
  project_limit_bytes bigint
)
language sql
stable
security definer
set search_path = 'public'
as $$
  select s.chat_attachment_file_bytes,
         private.chat_attachment_usage_bytes(
           'u:' || (select auth.uid())::text,
           'daily',
           private.damascus_day_start()
         ),
         s.chat_attachment_daily_bytes,
         private.chat_attachment_usage_bytes(
           'u:' || (select auth.uid())::text,
           'lifetime',
           '-infinity'::timestamptz
         ),
         s.chat_attachment_member_bytes,
         private.chat_attachment_usage_bytes(
           'project',
           'lifetime',
           '-infinity'::timestamptz
         ),
         s.chat_attachment_project_bytes
    from public.app_settings s
   where s.id;
$$;

revoke all on function public.chat_attachment_allowance() from public, anon;
grant execute on function public.chat_attachment_allowance() to authenticated;

create or replace function public.chat_attachment_bytes_used()
returns bigint
language sql
stable
security definer
set search_path = 'public'
as $$
  select private.chat_attachment_usage_bytes(
    'u:' || (select auth.uid())::text,
    'lifetime',
    '-infinity'::timestamptz
  );
$$;

revoke all on function public.chat_attachment_bytes_used() from public, anon;
grant execute on function public.chat_attachment_bytes_used() to authenticated;

-- The draft's member total used the same message-row sum; it now reads the
-- lifetime counter and only scans the member's own draft paths. The rest is
-- the body from 20270310000000_chat_draft_hidden_thread.sql.
create or replace function private.enforce_chat_draft_attachments()
returns trigger
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_file   bigint;
  v_member bigint;
  v_count  integer;
  v_sent   bigint;
  v_draft  bigint;
begin
  -- An assistant draft may name only its own hidden agent thread: the general
  -- key names a thread with no specialist, a named key a thread of that
  -- specialist. Membership is the ownership rule; a draft never borrows another
  -- member's thread.
  if new.scope_key like 'assistant:%' and new.conversation_id is not null then
    if not exists (
      select 1
        from public.chat_conversations c
       where c.id = new.conversation_id
         and c.kind = 'agent'
         and case
               when substr(new.scope_key, 11) = 'new' then c.specialist_key is null
               else c.specialist_key = substr(new.scope_key, 11)
             end
         and exists (
           select 1
             from public.chat_participants p
            where p.conversation_id = c.id
              and p.user_id = new.user_id
              and p.status = 'active'
         )
    ) then
      raise exception 'chat draft thread is not this draft''s' using errcode = '22023';
    end if;
  end if;

  v_count := jsonb_array_length(new.attachments);

  if v_count > 5 then
    raise exception 'chat draft holds too many files' using errcode = '53400';
  end if;
  if v_count = 0 then
    return new;
  end if;

  -- Files need a thread: the upload path names it, and the assistant draft's
  -- is the hidden one minted before the first upload (#2420).
  if new.conversation_id is null then
    raise exception 'chat draft cannot hold files without a thread' using errcode = '22023';
  end if;

  -- The contract's ChatAttachmentInput, minimally: a path, a name, a type and
  -- a positive declared size. The size is measured below, never trusted.
  if exists (
    select 1
      from jsonb_array_elements(new.attachments) e
     where jsonb_typeof(e) <> 'object'
        or coalesce(e->>'storagePath', '') = ''
        or coalesce(e->>'fileName', '') = ''
        or coalesce(e->>'mimeType', '') = ''
        or (e->>'byteSize') !~ '^[0-9]{1,18}$'
        or (e->>'byteSize')::bigint <= 0
  ) then
    raise exception 'chat draft attachments are not valid' using errcode = '22023';
  end if;

  select s.chat_attachment_file_bytes, s.chat_attachment_member_bytes
    into v_file, v_member
    from public.app_settings s
   where s.id;

  -- Each path is the caller's own object, in this draft's thread, and inside
  -- the per-file allowance Storage actually recorded.
  if exists (
    select 1
      from jsonb_array_elements(new.attachments) e
      left join storage.objects o
        on o.bucket_id = 'chat-attachments'
       and o.name = e->>'storagePath'
     where o.id is null
        or o.owner::text <> new.user_id::text
        or private.chat_attachment_conversation(e->>'storagePath')
           is distinct from new.conversation_id
        or case
             when o.metadata->>'size' ~ '^[0-9]{1,18}$'
               then (o.metadata->>'size')::bigint > v_file
             else true
           end
  ) then
    raise exception 'chat draft file is too large' using errcode = '53400';
  end if;

  -- The stored size is Storage's, never the client's declaration — the same
  -- rule the message's own trigger applies, so the draft's copy cannot claim a
  -- small number and the composer's meters count the real one.
  new.attachments := (
    select jsonb_agg(
             e || jsonb_build_object('byteSize', (o.metadata->>'size')::bigint)
             order by ord
           )
      from jsonb_array_elements(new.attachments) with ordinality as x(e, ord)
      join storage.objects o
        on o.bucket_id = 'chat-attachments'
       and o.name = e->>'storagePath'
  );

  v_sent := private.chat_attachment_usage_bytes(
    'u:' || new.user_id::text,
    'lifetime',
    '-infinity'::timestamptz
  );

  with sent as (
    select a.storage_path
      from public.chat_attachments a
     where a.uploader_id = new.user_id
  ),
  paths as (
    select e->>'storagePath' as path
      from public.composer_drafts d
     cross join lateral jsonb_array_elements(d.attachments) e
     where d.user_id = new.user_id
       and d.scope_key <> new.scope_key
    union
    select e->>'storagePath'
      from jsonb_array_elements(new.attachments) e
  )
  select coalesce(sum(
           case
             when o.metadata->>'size' ~ '^[0-9]{1,18}$'
               then (o.metadata->>'size')::bigint
             else 0
           end
         ), 0)
    into v_draft
    from paths p
    join storage.objects o
      on o.bucket_id = 'chat-attachments'
     and o.name = p.path
   where p.path not in (select storage_path from sent);

  if v_sent + v_draft > v_member then
    raise exception 'chat draft member storage is full' using errcode = '53400';
  end if;

  return new;
end;
$$;

revoke all on function private.enforce_chat_draft_attachments()
  from public, anon, authenticated;

-- ------------------------------------------------------------
-- Rebuild, reconciliation and the nightly sweep
-- ------------------------------------------------------------

create or replace function public.rebuild_storage_usage_counters()
returns integer
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_rows integer;
begin
  delete from public.storage_bucket_usage where bucket_id is not null;

  insert into public.storage_bucket_usage (bucket_id, owner_key, bytes)
  select o.bucket_id,
         case
           when o.bucket_id = 'chat-attachments' then o.owner::text
           else (storage.foldername(o.name))[1]
         end as owner_key,
         sum((o.metadata->>'size')::bigint)::bigint as bytes
    from storage.objects o
   where o.metadata->>'size' ~ '^[0-9]{1,18}$'
     and exists (
       select 1 from private.storage_bucket_quotas q where q.bucket_id = o.bucket_id
     )
     and nullif(
       case
         when o.bucket_id = 'chat-attachments' then o.owner::text
         else (storage.foldername(o.name))[1]
       end,
       ''
     ) is not null
   group by 1, 2
  having sum((o.metadata->>'size')::bigint) > 0
  on conflict (bucket_id, owner_key) do update
     set bytes = excluded.bytes,
         updated_at = now();

  insert into public.storage_bucket_usage (bucket_id, owner_key, bytes)
  select o.bucket_id,
         'project',
         sum((o.metadata->>'size')::bigint)::bigint
    from storage.objects o
   where o.metadata->>'size' ~ '^[0-9]{1,18}$'
     and exists (
       select 1 from private.storage_bucket_quotas q where q.bucket_id = o.bucket_id
     )
     and nullif(
       case
         when o.bucket_id = 'chat-attachments' then o.owner::text
         else (storage.foldername(o.name))[1]
       end,
       ''
     ) is not null
   group by o.bucket_id
  having sum((o.metadata->>'size')::bigint) > 0
  on conflict (bucket_id, owner_key) do update
     set bytes = excluded.bytes,
         updated_at = now();

  delete from public.chat_attachment_usage where subject is not null;

  insert into public.chat_attachment_usage
    (subject, window_name, window_start, bytes)
  select 'u:' || a.uploader_id::text,
         'lifetime',
         '-infinity'::timestamptz,
         sum(a.byte_size)::bigint
    from public.chat_attachments a
   group by a.uploader_id
  having sum(a.byte_size) > 0;

  insert into public.chat_attachment_usage
    (subject, window_name, window_start, bytes)
  select 'project',
         'lifetime',
         '-infinity'::timestamptz,
         sum(a.byte_size)::bigint
    from public.chat_attachments a
  having sum(a.byte_size) > 0;

  insert into public.chat_attachment_usage
    (subject, window_name, window_start, bytes)
  select 'u:' || a.uploader_id::text,
         'daily',
         private.damascus_day_start(),
         sum(a.byte_size)::bigint
    from public.chat_attachments a
   where a.created_at >= private.damascus_day_start()
   group by a.uploader_id
  having sum(a.byte_size) > 0;

  select (select count(*) from public.storage_bucket_usage)
       + (select count(*) from public.chat_attachment_usage)
    into v_rows;

  return v_rows;
end;
$$;

revoke all on function public.rebuild_storage_usage_counters()
  from public, anon, authenticated;
grant execute on function public.rebuild_storage_usage_counters() to service_role;

comment on function public.rebuild_storage_usage_counters() is
  'Recompute storage_bucket_usage and chat_attachment_usage from storage.objects and chat_attachments; returns the number of counter rows written (#2618).';

create or replace function public.reconcile_storage_quotas()
returns table (
  mismatch_count bigint,
  mismatches jsonb
)
language sql
stable
security definer
set search_path = 'public'
as $$
  with storage_ledger_rows as (
    select o.bucket_id,
           case
             when o.bucket_id = 'chat-attachments' then o.owner::text
             else (storage.foldername(o.name))[1]
           end as owner_key,
           (o.metadata->>'size')::bigint as bytes
      from storage.objects o
     where o.metadata->>'size' ~ '^[0-9]{1,18}$'
       and exists (
         select 1 from private.storage_bucket_quotas q where q.bucket_id = o.bucket_id
       )
  ),
  storage_ledger as (
    select bucket_id, owner_key, sum(bytes)::bigint as bytes
      from storage_ledger_rows
     where owner_key is not null and owner_key <> ''
     group by bucket_id, owner_key
    union all
    select bucket_id, 'project'::text, sum(bytes)::bigint
      from storage_ledger_rows
     where owner_key is not null and owner_key <> ''
     group by bucket_id
  ),
  storage_counters as (
    select u.bucket_id, u.owner_key, u.bytes
      from public.storage_bucket_usage u
     where exists (
       select 1 from private.storage_bucket_quotas q where q.bucket_id = u.bucket_id
     )
  ),
  storage_diffs as (
    select 'storage_bucket_usage'::text as counter_name,
           coalesce(l.bucket_id, c.bucket_id)::text as bucket_id,
           coalesce(l.owner_key, c.owner_key)::text as owner_key,
           null::text as window_name,
           null::timestamptz as window_start,
           coalesce(c.bytes, 0)::bigint as counter_bytes,
           coalesce(l.bytes, 0)::bigint as ledger_bytes,
           (coalesce(c.bytes, 0) - coalesce(l.bytes, 0))::bigint as drift_bytes
      from storage_ledger l
      full join storage_counters c
        on c.bucket_id = l.bucket_id
       and c.owner_key = l.owner_key
     where coalesce(c.bytes, 0) <> coalesce(l.bytes, 0)
  ),
  chat_ledger as (
    select 'u:' || a.uploader_id::text as subject,
           'lifetime'::text as window_name,
           '-infinity'::timestamptz as window_start,
           sum(a.byte_size)::bigint as bytes
      from public.chat_attachments a
     group by a.uploader_id
    union all
    select 'project'::text,
           'lifetime'::text,
           '-infinity'::timestamptz,
           coalesce(sum(a.byte_size), 0)::bigint
      from public.chat_attachments a
    union all
    select 'u:' || a.uploader_id::text,
           'daily'::text,
           private.damascus_day_start(),
           sum(a.byte_size)::bigint
      from public.chat_attachments a
     where a.created_at >= private.damascus_day_start()
     group by a.uploader_id
  ),
  chat_counters as (
    select u.subject, u.window_name, u.window_start, u.bytes
      from public.chat_attachment_usage u
     where u.window_name = 'lifetime'
        or (u.window_name = 'daily' and u.window_start = private.damascus_day_start())
  ),
  chat_diffs as (
    select 'chat_attachment_usage'::text as counter_name,
           ''::text as bucket_id,
           coalesce(l.subject, c.subject)::text as owner_key,
           coalesce(l.window_name, c.window_name) as window_name,
           coalesce(l.window_start, c.window_start) as window_start,
           coalesce(c.bytes, 0)::bigint as counter_bytes,
           coalesce(l.bytes, 0)::bigint as ledger_bytes,
           (coalesce(c.bytes, 0) - coalesce(l.bytes, 0))::bigint as drift_bytes
      from chat_ledger l
      full join chat_counters c
        on c.subject = l.subject
       and c.window_name = l.window_name
       and c.window_start = l.window_start
     where coalesce(c.bytes, 0) <> coalesce(l.bytes, 0)
  ),
  all_diffs as (
    select * from storage_diffs
    union all
    select * from chat_diffs
  )
  select count(*)::bigint,
         coalesce(
           jsonb_agg(
             jsonb_build_object(
               'counter', counter_name,
               'bucketId', bucket_id,
               'ownerKey', owner_key,
               'window', window_name,
               'windowStart', window_start,
               'counterBytes', counter_bytes,
               'ledgerBytes', ledger_bytes,
               'driftBytes', drift_bytes
             )
             order by counter_name, bucket_id, owner_key, coalesce(window_name, '')
           ),
           '[]'::jsonb
         )
    from all_diffs;
$$;

revoke all on function public.reconcile_storage_quotas()
  from public, anon, authenticated;
grant execute on function public.reconcile_storage_quotas() to service_role;

comment on function public.reconcile_storage_quotas() is
  'Compare storage_bucket_usage and chat_attachment_usage against the ledgers; returns the mismatch count and detail rows (#2618).';

create or replace function public.sweep_storage_quota_counters()
returns bigint
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_count bigint;
  v_mismatches jsonb;
begin
  delete from public.chat_attachment_usage u
   where u.window_name = 'daily'
     and u.window_start < private.damascus_day_start();

  select r.mismatch_count, r.mismatches
    into v_count, v_mismatches
    from public.reconcile_storage_quotas() r;

  if v_count > 0 then
    raise warning 'storage quota reconciliation: % mismatched counter row(s): %',
      v_count, v_mismatches;
  end if;

  return v_count;
end;
$$;

revoke all on function public.sweep_storage_quota_counters()
  from public, anon, authenticated;
grant execute on function public.sweep_storage_quota_counters() to service_role;

comment on function public.sweep_storage_quota_counters() is
  'Nightly sweep: prune old chat daily counter rows and return the storage quota reconciliation mismatch count (#2618).';

do $do$
begin
  if not exists (select 1 from cron.job where jobname = 'storage-quota-reconcile') then
    perform cron.schedule(
      'storage-quota-reconcile',
      '45 2 * * *',
      $$select public.sweep_storage_quota_counters()$$
    );
  end if;
end;
$do$;

insert into public.scheduled_job_expectation (jobid, expected_interval, owner)
select j.jobid, interval '26 hours', 'platform'
  from cron.job j
 where j.jobname = 'storage-quota-reconcile'
on conflict (jobid) do update
   set expected_interval = excluded.expected_interval,
       owner = excluded.owner;

-- ------------------------------------------------------------
-- Seed the counters from the rows already present
-- ------------------------------------------------------------

select public.rebuild_storage_usage_counters();
