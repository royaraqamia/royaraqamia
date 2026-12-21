-- ============================================================
-- News drops its category and region taxonomy
--
-- The digest and its sources no longer carry a category or a region. Every
-- table that stored them loses the two columns, and the three functions that
-- wrote or returned them are re-created against the narrower shape:
--
--   * `publish_news_digest` inserts stories without category/region;
--   * `accept_news_private_source` returns requests without category/region;
--   * `approve_news_source_request` drops its p_category and p_region
--     arguments and returns requests without category/region.
--
-- Dropping the columns is destructive for existing rows; a human applies this
-- migration after reviewing the pull request (docs/supabase.md).
--
-- Rollback (re-create the columns with their original defaults and checks, then
-- re-create the three functions from 20261031120000 and 20261026130000):
--   alter table public.news_stories add column if not exists category text not null
--     default 'other' check (category in ('tech','politics','religion','economy','world','other'));
--   alter table public.news_stories add column if not exists region text not null
--     default 'world' check (region in ('arab','islamic','world'));
--   alter table public.news_user_stories add column if not exists category text not null
--     default 'other' check (category in ('tech','politics','religion','economy','world','other'));
--   alter table public.news_user_stories add column if not exists region text not null
--     default 'world' check (region in ('arab','islamic','world'));
--   alter table public.news_sources add column if not exists category text not null
--     default 'other' check (category in ('tech','politics','religion','economy','world','other'));
--   alter table public.news_sources add column if not exists region text not null
--     default 'world' check (region in ('arab','islamic','world'));
--   alter table public.news_user_sources add column if not exists category text not null
--     default 'other' check (category in ('tech','politics','religion','economy','world','other'));
--   alter table public.news_user_sources add column if not exists region text not null
--     default 'world' check (region in ('arab','islamic','world'));
--   alter table public.news_source_requests add column if not exists category text
--     check (category in ('tech','politics','religion','economy','world','other'));
--   alter table public.news_source_requests add column if not exists region text
--     check (region in ('arab','islamic','world'));
-- ============================================================

-- ------------------------------------------------------------
-- The columns
-- ------------------------------------------------------------
alter table public.news_stories drop column if exists category;
alter table public.news_stories drop column if exists region;
alter table public.news_user_stories drop column if exists category;
alter table public.news_user_stories drop column if exists region;
alter table public.news_sources drop column if exists category;
alter table public.news_sources drop column if exists region;
alter table public.news_user_sources drop column if exists category;
alter table public.news_user_sources drop column if exists region;
alter table public.news_source_requests drop column if exists category;
alter table public.news_source_requests drop column if exists region;

-- ------------------------------------------------------------
-- Publishing a shared digest
-- ------------------------------------------------------------
create or replace function public.publish_news_digest(p_digest jsonb, p_stories jsonb)
returns table (
  digest_id uuid,
  story_count integer
)
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_digest_id uuid;
  v_count integer;
begin
  if p_digest is null
     or jsonb_typeof(p_digest) <> 'object'
     or jsonb_typeof(p_stories) is distinct from 'array'
  then
    raise exception 'a digest object and a stories array are required'
      using errcode = '22023';
  end if;

  insert into public.news_digests (
    digest_date, title, lede, story_count, model, run_url, published_at
  ) values (
    (p_digest ->> 'digest_date')::date,
    p_digest ->> 'title',
    p_digest ->> 'lede',
    0,
    p_digest ->> 'model',
    p_digest ->> 'run_url',
    coalesce((p_digest ->> 'published_at')::timestamptz, now())
  )
  on conflict (digest_date) do update
    set title = excluded.title,
        lede = excluded.lede,
        model = excluded.model,
        run_url = excluded.run_url,
        published_at = excluded.published_at,
        story_count = 0
  returning id into v_digest_id;

  delete from public.news_stories s where s.digest_id = v_digest_id;

  insert into public.news_stories (
    digest_id,
    position,
    headline_ar,
    summary_ar,
    why_it_matters_ar,
    source_id,
    source_name,
    source_url,
    source_published_at
  )
  select
    v_digest_id,
    (s ->> 'position')::smallint,
    s ->> 'headline_ar',
    s ->> 'summary_ar',
    nullif(s ->> 'why_it_matters_ar', ''),
    s ->> 'source_id',
    s ->> 'source_name',
    s ->> 'source_url',
    nullif(s ->> 'source_published_at', '')::timestamptz
  from jsonb_array_elements(p_stories) as s;

  get diagnostics v_count = row_count;

  update public.news_digests d
     set story_count = v_count
   where d.id = v_digest_id;

  return query select v_digest_id, v_count;
end;
$$;

revoke all on function public.publish_news_digest(jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.publish_news_digest(jsonb, jsonb) to service_role;

-- ------------------------------------------------------------
-- The resolver's private-source transaction
-- ------------------------------------------------------------
drop function if exists public.accept_news_private_source(uuid, text, text);

create or replace function public.accept_news_private_source(
  p_request_id uuid,
  p_kind text,
  p_resolved_url text
)
returns table (
  id uuid,
  url text,
  name text,
  status text,
  kind text,
  resolved_url text,
  failure text,
  failure_detail text,
  attempts smallint,
  resolved_at timestamptz,
  tier smallint,
  note text,
  created_at timestamptz,
  reviewed_at timestamptz,
  source_id text,
  user_source_id uuid
)
language plpgsql
security definer
set search_path = 'public'
as $$
#variable_conflict use_column
declare
  v_request public.news_source_requests%rowtype;
  v_source_id uuid;
begin
  if p_kind not in ('feed', 'telegram') then
    raise exception 'unknown source kind' using errcode = 'NS005';
  end if;

  if p_resolved_url is null or p_resolved_url !~* '^https?://' then
    raise exception 'an accepted source needs the feed it is fetched from' using errcode = 'NS004';
  end if;

  select * into v_request
    from public.news_source_requests r
   where r.id = p_request_id
     for update;

  if not found then
    raise exception 'news source request not found' using errcode = 'P0002';
  end if;

  if v_request.status not in ('resolving', 'ready') then
    raise exception 'news source request is already decided' using errcode = 'NS002';
  end if;

  insert into public.news_user_sources (user_id, request_id, name, url, kind)
  values (v_request.user_id, v_request.id, v_request.name, p_resolved_url, p_kind)
  on conflict (user_id, url) do update set name = excluded.name
  returning id into v_source_id;

  update public.news_source_requests r
     set status = 'approved',
         kind = p_kind,
         resolved_url = p_resolved_url,
         user_source_id = v_source_id,
         attempts = r.attempts + 1,
         resolved_at = coalesce(r.resolved_at, now())
   where r.id = p_request_id;

  return query
    select r.id, r.url, r.name, r.status, r.kind, r.resolved_url, r.failure,
           r.failure_detail, r.attempts, r.resolved_at, r.tier, r.note,
           r.created_at, r.reviewed_at, r.source_id, r.user_source_id
      from public.news_source_requests r
     where r.id = p_request_id;
end;
$$;

revoke all on function public.accept_news_private_source(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.accept_news_private_source(uuid, text, text) to service_role;

comment on function public.accept_news_private_source(uuid, text, text) is
  'The resolver''s one transaction: resolve and accept a request as a private source (ADR-0106).';

-- ------------------------------------------------------------
-- An Admin answering a request
-- ------------------------------------------------------------
drop function if exists public.approve_news_source_request(
  uuid, text, text, text, text, text, smallint, text, uuid, text, text);

create or replace function public.approve_news_source_request(
  p_request_id uuid,
  p_source_id text,
  p_source_name text,
  p_source_url text,
  p_tier smallint,
  p_note text,
  p_reviewed_by uuid,
  p_kind text default 'feed',
  p_destination text default 'catalogue'
)
returns table (
  id uuid,
  url text,
  name text,
  status text,
  kind text,
  resolved_url text,
  failure text,
  failure_detail text,
  attempts smallint,
  resolved_at timestamptz,
  tier smallint,
  note text,
  created_at timestamptz,
  reviewed_at timestamptz,
  source_id text,
  user_source_id uuid
)
language plpgsql
security definer
set search_path = 'public'
as $$
#variable_conflict use_column
declare
  v_request public.news_source_requests%rowtype;
  v_constraint text;
  v_user_source_id uuid;
begin
  if p_destination not in ('private', 'catalogue') then
    raise exception 'unknown destination' using errcode = 'NS005';
  end if;

  select * into v_request
    from public.news_source_requests r
   where r.id = p_request_id
     for update;

  if not found then
    raise exception 'news source request not found' using errcode = 'P0002';
  end if;

  if v_request.status not in ('ready', 'needs_review') then
    raise exception 'news source request is not open for a decision' using errcode = 'NS002';
  end if;

  if p_source_url is null or p_source_url !~* '^https?://' then
    raise exception 'an approved source needs the feed it is fetched from' using errcode = 'NS004';
  end if;

  if p_destination = 'private' then
    insert into public.news_user_sources (user_id, request_id, name, url, kind, tier)
    values (
      v_request.user_id,
      v_request.id,
      p_source_name,
      p_source_url,
      p_kind,
      p_tier
    )
    on conflict (user_id, url) do update set name = excluded.name
    returning id into v_user_source_id;

    update public.news_source_requests r
       set status = 'approved',
           kind = p_kind,
           resolved_url = p_source_url,
           resolved_at = coalesce(r.resolved_at, now()),
           user_source_id = v_user_source_id,
           tier = p_tier,
           note = p_note,
           reviewed_by = p_reviewed_by,
           reviewed_at = now()
     where r.id = p_request_id;
  else
    begin
      insert into public.news_sources (
        id, name, url, kind, tier, request_id, approved_by
      ) values (
        p_source_id, p_source_name, p_source_url, p_kind, p_tier, p_request_id, p_reviewed_by
      );
    exception
      when unique_violation then
        get stacked diagnostics v_constraint = constraint_name;
        if v_constraint = 'news_sources_url_key' then
          raise exception 'this feed already has an approved source' using errcode = 'NS003';
        end if;
        raise exception 'the source id is taken' using errcode = 'NS001';
    end;

    update public.news_source_requests r
       set status = 'approved',
           kind = p_kind,
           resolved_url = p_source_url,
           resolved_at = coalesce(r.resolved_at, now()),
           tier = p_tier,
           note = p_note,
           reviewed_by = p_reviewed_by,
           reviewed_at = now(),
           source_id = p_source_id
     where r.id = p_request_id;
  end if;

  return query
    select r.id, r.url, r.name, r.status, r.kind, r.resolved_url, r.failure,
           r.failure_detail, r.attempts, r.resolved_at, r.tier, r.note,
           r.created_at, r.reviewed_at, r.source_id, r.user_source_id
      from public.news_source_requests r
     where r.id = p_request_id;
end;
$$;

revoke all on function public.approve_news_source_request(
  uuid, text, text, text, smallint, text, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.approve_news_source_request(
  uuid, text, text, text, smallint, text, uuid, text, text) to service_role;
