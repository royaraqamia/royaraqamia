-- ============================================================
-- One turn record per reader-night for the personal news digest (#2253)
--
-- `news_source_preferences.last_personal_digest_at` was stamped in the prepare
-- step, before any model call ran, and the same write stood for three different
-- outcomes: a prepared prompt, a deliberate skip and a later failure. A night
-- that published nothing therefore looked identical to one that served its
-- readers, and a failed reader had already moved to the back of the rotation
-- with nothing to retry.
--
-- A turn is now claimed at prepare, refused in the queue while unfinished, and
-- completed only after the digest is published (generated) or deliberately
-- skipped. A failed or timed-out turn keeps `state = 'failed'`, its error and
-- `completed_at = null`, so the next run retries it before never-served readers
-- and before the oldest confirmed completion. A reader cut off by the job
-- window stays `claimed` and is named in the run summary.
--
-- The old marker column stays in place: dropping a column is destructive DDL
-- and needs explicit human approval. Nothing reads or writes it after this
-- migration.
--
-- Additive: one table, one view, one function, and a replacement of the news
-- sweep function to age out turns beside the digests they describe.
--
-- Rollback:
--   drop view if exists public.news_personal_digest_queue;
--   drop function if exists public.claim_news_personal_digest_turn(uuid, date);
--   drop table if exists public.news_personal_digest_turns;
--   -- restore public.sweep_news_user_digests() from 20261024160000
-- ============================================================

create table if not exists public.news_personal_digest_turns (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  digest_date  date not null,
  -- claimed → generated | skipped | failed. `claimed` and `failed` are
  -- unfinished (`completed_at` is null); generated and skipped are confirmed.
  state        text not null default 'claimed'
    check (state in ('claimed', 'generated', 'skipped', 'failed')),
  claimed_at   timestamptz not null default now(),
  completed_at timestamptz,
  attempts     integer not null default 1 check (attempts >= 1),
  last_error   text,
  updated_at   timestamptz not null default now(),
  constraint news_personal_digest_turns_user_date_key unique (user_id, digest_date),
  constraint news_personal_digest_turns_completion check (
    (state in ('generated', 'skipped') and completed_at is not null)
    or (state in ('claimed', 'failed') and completed_at is null)
  )
);

comment on table public.news_personal_digest_turns is
  'One row per reader-night: what the personal news digest queue claimed and whether it completed.';
comment on column public.news_personal_digest_turns.state is
  'claimed: waiting for generation; generated: published; skipped: deliberately not built; failed: model, validation or publish failed and will be retried first.';
comment on column public.news_personal_digest_turns.completed_at is
  'Set only for a confirmed outcome (generated or skipped); failed and cut-off turns stay null.';
comment on column public.news_personal_digest_turns.attempts is
  'How many times this reader-date turn has been claimed.';
comment on column public.news_personal_digest_turns.last_error is
  'The reason a failed turn was not published; cleared when the turn is reclaimed.';

-- What the queue view reads: each reader's latest turn, and the retention sweep.
create index if not exists idx_news_personal_digest_turns_user_latest
  on public.news_personal_digest_turns (user_id, claimed_at desc);
create index if not exists idx_news_personal_digest_turns_date
  on public.news_personal_digest_turns (digest_date);

alter table public.news_personal_digest_turns enable row level security;

-- Operator bookkeeping only: no member or browser reads or writes this table.
revoke all on public.news_personal_digest_turns from anon, authenticated;
grant all on public.news_personal_digest_turns to service_role;

drop policy if exists "news_personal_digest_turns_service_role" on public.news_personal_digest_turns;
create policy "news_personal_digest_turns_service_role"
  on public.news_personal_digest_turns
  for all
  to service_role
  using (true)
  with check (true);

-- ------------------------------------------------------------
-- The queue: finished readers wait for their turn, failed ones go first
-- ------------------------------------------------------------
create or replace view public.news_personal_digest_queue
with (security_invoker = true) as
with latest as (
  select distinct on (t.user_id)
    t.user_id,
    t.digest_date,
    t.state,
    t.claimed_at,
    t.completed_at,
    t.attempts,
    t.last_error
  from public.news_personal_digest_turns t
  order by t.user_id, t.claimed_at desc, t.digest_date desc, t.id desc
)
select
  p.user_id,
  p.source_ids,
  p.updated_at,
  l.state,
  l.claimed_at,
  l.completed_at,
  l.attempts,
  l.last_error,
  case
    when l.state = 'failed' then 0
    when l.state = 'claimed' then 1
    when l.user_id is null then 2
    else 3
  end as queue_rank
from public.news_source_preferences p
left join latest l on l.user_id = p.user_id
where p.personal_enabled;

comment on view public.news_personal_digest_queue is
  'Readers opted into a personal digest, ordered failed first, then unfinished, never-served, and oldest confirmed completion.';

revoke all on public.news_personal_digest_queue from anon, authenticated;
grant select on public.news_personal_digest_queue to service_role;

-- ------------------------------------------------------------
-- Claim: insert a new turn or retry the same reader-date turn
-- ------------------------------------------------------------
create or replace function public.claim_news_personal_digest_turn(
  p_user_id uuid,
  p_digest_date date
)
returns public.news_personal_digest_turns
language sql
security invoker
set search_path = 'public'
as $fn$
  insert into public.news_personal_digest_turns as t (
    user_id, digest_date, state, claimed_at, completed_at, attempts, last_error, updated_at
  )
  values (p_user_id, p_digest_date, 'claimed', now(), null, 1, null, now())
  on conflict (user_id, digest_date) do update
    set state = 'claimed',
        claimed_at = now(),
        completed_at = null,
        attempts = t.attempts + 1,
        last_error = null,
        updated_at = now()
  returning *;
$fn$;

revoke execute on function public.claim_news_personal_digest_turn(uuid, date)
  from public, anon, authenticated;
grant execute on function public.claim_news_personal_digest_turn(uuid, date)
  to service_role;

-- ------------------------------------------------------------
-- Retention: turns age out with the digests they describe
-- ------------------------------------------------------------
create or replace function public.sweep_news_user_digests()
returns void
language plpgsql
security definer
set search_path = 'public'
as $fn$
begin
  delete from public.news_user_digests
  where digest_date < (now() at time zone 'Asia/Damascus')::date - 30;

  delete from public.news_personal_digest_turns
  where digest_date < (now() at time zone 'Asia/Damascus')::date - 30;
end;
$fn$;

revoke execute on function public.sweep_news_user_digests()
  from public, anon, authenticated;
