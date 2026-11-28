-- ============================================================
-- A task is a row, and the clock it runs on is the member's (ADR-0184
-- decisions 1 and 10, #1443)
--
-- The assistant may be asked to remember something for later. "Later" is not a
-- habit's reminder field or a post's schedule: it is a row the member owns, with
-- its own schedule, its own ceiling and its own budget, that a scheduler outside
-- the turn may run without a witness.
--
-- Three things this file decides, and each is enforced here rather than in the
-- runner that will read it:
--
-- 1. **The clock is the member's.** `public.users.timezone` is the member's IANA
--    zone (`Asia/Damascus` until they choose another). The issue calls that row
--    the profile; in this schema it is `public.users`. A task *snapshots* the
--    zone on its own row (`agent_tasks.timezone`), so a later profile change
--    cannot silently move a 06:00 reminder: the settings screen that changes the
--    profile is the place that offers to shift pending tasks instead.
--    `agent_tasks.timezone` deliberately has **no default** - a task cannot be
--    created without the zone it means.
--
--    `Intl.supportedValuesOf('timeZone')` is the list the contract validates
--    against (`shared/contracts/agent-tasks.ts`); Postgres has no ICU list a
--    CHECK can read, so the constraint here pins the IANA *shape* and the
--    contract refuses a name the engine does not know. A zone is a name, never
--    a stored UTC offset: the Telegram bridge's offset is not converted, because
--    guessing DST is how a reminder lands an hour off.
--
-- 2. **The ceiling cannot rise.** `tier_ceiling` defaults to 1 and the check
--    refuses anything above it, whatever writer reaches the table. A run is the
--    turn loop without a witness, so it may not publish, pay, delete or message a
--    third party; the executor refuses a tier 2 or 3 call as well, and this is
--    the row-level half of that rule (ADR-0184 decision 4).
--
-- 3. **Only the member reaches their rows, and the account takes them.** RLS is
--    owner-only in all four directions, with no admin door. `user_id` references
--    `auth.users` directly, so deleting the account removes its tasks without
--    depending on a profile row. The service role keeps its grant because the
--    scheduled drain claims rows across members; it bypasses RLS, not
--    privileges.
--
-- `budget` is one JSON object of three non-negative integers - `tokens`,
-- `toolCalls`, `remoteCalls` - the per-run half of decision 6. The per-day and
-- per-member ceilings live with the runner's own accounting, and no default is
-- written here: a creator names the budget rather than inheriting a number
-- nobody measured.
--
-- Rollback:
--   drop table if exists public.agent_tasks;
--   revoke update (timezone) on public.users from authenticated;
--   alter table public.users drop constraint if exists users_timezone_shape;
--   alter table public.users drop column if exists timezone;
-- ============================================================

-- ============================================================
-- The member's zone
-- ============================================================

alter table public.users
  add column if not exists timezone text not null default 'Asia/Damascus';

comment on column public.users.timezone is
  'The member''s IANA time zone (ADR-0184 decision 10). A task snapshots this at creation; a later change here does not move an existing reminder.';

-- Postgres cannot read Intl's list in a CHECK, so the constraint keeps the value
-- a well-formed IANA name and the contract refuses a name the engine does not
-- know. The shape accepts `Area/Location`, nested names (`America/Argentina/...`)
-- and the two punctuation marks IANA uses (`+`, `-`, `_`). UTC is a name.
alter table public.users drop constraint if exists users_timezone_shape;
alter table public.users add constraint users_timezone_shape check (
  timezone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$'
  and char_length(timezone) <= 64
);

-- A member owns the zone their own reminders run on. The column grant is
-- additive to the profile editor's (`20260917074407`): nothing else on the row
-- becomes writable from a session.
grant update (timezone) on public.users to authenticated;

-- ============================================================
-- The task row
-- ============================================================

create table if not exists public.agent_tasks (
  id           uuid primary key default gen_random_uuid(),
  -- The member whose task this is, and the whole audience of the row.
  user_id      uuid not null references auth.users (id) on delete cascade,
  kind         text not null,
  -- The member's own sentence, or the agent's own instruction. It is data the
  -- run reads, never a grant: the ceiling below is what a prompt cannot raise.
  prompt       text not null,
  -- A five-field cron expression (`0 6 * * *`) or one ISO-8601 instant that
  -- carries `Z` or an offset. An instant without an offset is not a schedule.
  schedule     text not null,
  -- The zone snapshotted at creation, not a foreign key to users.timezone.
  timezone     text not null,
  -- When the drain should claim it. Null once the row is paused, done or failed;
  -- an active row always names a time.
  next_run_at  timestamptz,
  tier_ceiling smallint not null default 1,
  budget       jsonb not null,
  status       text not null default 'active',
  last_run_at  timestamptz,
  -- What the run did, in one line, for the digest and the console. The digest
  -- itself is an assistant message; this is the row's own account.
  last_result  text,
  created_by   text not null default 'member',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint agent_tasks_kind check (kind in ('reminder', 'digest', 'task')),
  constraint agent_tasks_prompt check (char_length(btrim(prompt)) between 1 and 4000),
  constraint agent_tasks_schedule check (char_length(btrim(schedule)) between 1 and 120),
  constraint agent_tasks_timezone_shape check (
    timezone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$'
    and char_length(timezone) <= 64
  ),
  -- The ceiling is a control, not a hint (ADR-0184 decision 4).
  constraint agent_tasks_tier_ceiling check (tier_ceiling between 0 and 1),
  -- Three non-negative integers, and only those keys are required: a creator
  -- names all three, and may add nothing that looks like a budget and is not.
  constraint agent_tasks_budget check (
    jsonb_typeof(budget) = 'object'
    and budget ? 'tokens'
    and budget ? 'toolCalls'
    and budget ? 'remoteCalls'
    and jsonb_typeof(budget -> 'tokens') = 'number'
    and jsonb_typeof(budget -> 'toolCalls') = 'number'
    and jsonb_typeof(budget -> 'remoteCalls') = 'number'
    and (budget ->> 'tokens') ~ '^[0-9]+$'
    and (budget ->> 'toolCalls') ~ '^[0-9]+$'
    and (budget ->> 'remoteCalls') ~ '^[0-9]+$'
  ),
  constraint agent_tasks_status check (
    status in ('active', 'paused', 'running', 'failed', 'done')
  ),
  constraint agent_tasks_last_result check (
    last_result is null or char_length(last_result) <= 2000
  ),
  constraint agent_tasks_created_by check (
    created_by in ('member', 'assistant', 'operator')
  ),
  -- An active row is one the drain can find; the other states are what a pause,
  -- a death or a finished one-shot look like.
  constraint agent_tasks_next_run_at check (
    status <> 'active' or next_run_at is not null
  )
);

comment on table public.agent_tasks is
  'A scheduled run the member owns (ADR-0184): its prompt, its zone, its ceiling and its budget. Owner-only by RLS and deleted with the account.';
comment on column public.agent_tasks.timezone is
  'The member''s IANA zone snapshotted when the task was created. A later change to users.timezone does not move this task.';
comment on column public.agent_tasks.next_run_at is
  'When the daily drain may claim the row. Null for a paused, failed or finished task; an active row always names one.';
comment on column public.agent_tasks.tier_ceiling is
  'The highest tool tier this run may reach. Never above 1: an unwitnessed run does not publish, pay, delete or message a third party.';
comment on column public.agent_tasks.budget is
  'Per-run budget: {"tokens": n, "toolCalls": n, "remoteCalls": n}. Per-day and per-member ceilings live with the runner.';
comment on column public.agent_tasks.created_by is
  'member | assistant | operator - who asked for the row. The row still belongs to user_id.';

alter table public.agent_tasks enable row level security;

-- What the drain reads: the due rows only, so a member with thousands of paused
-- tasks does not widen the claim. The runner adds `for update skip locked`.
create index if not exists idx_agent_tasks_due
  on public.agent_tasks (next_run_at)
  where status = 'active';

-- What the member's page reads, and the foreign key's own index: landing an
-- account deletion must not scan the table.
create index if not exists idx_agent_tasks_user
  on public.agent_tasks (user_id, created_at desc);

drop policy if exists "Members read their own tasks" on public.agent_tasks;
create policy "Members read their own tasks"
  on public.agent_tasks for select
  to authenticated
  using ( user_id = (select auth.uid()) );

drop policy if exists "Members create their own tasks" on public.agent_tasks;
create policy "Members create their own tasks"
  on public.agent_tasks for insert
  to authenticated
  with check ( user_id = (select auth.uid()) );

-- `using` decides which row the caller may change, `with check` decides what it
-- may become: an update may not hand the task to another member.
drop policy if exists "Members change their own tasks" on public.agent_tasks;
create policy "Members change their own tasks"
  on public.agent_tasks for update
  to authenticated
  using ( user_id = (select auth.uid()) )
  with check ( user_id = (select auth.uid()) );

drop policy if exists "Members delete their own tasks" on public.agent_tasks;
create policy "Members delete their own tasks"
  on public.agent_tasks for delete
  to authenticated
  using ( user_id = (select auth.uid()) );

-- Someone signed out reads nothing, and no role reaches the table by default.
revoke all on public.agent_tasks from anon, authenticated;
grant select, insert, update, delete on public.agent_tasks to authenticated;
-- The drain claims and finishes rows across members. It bypasses RLS, not
-- privileges.
grant all on public.agent_tasks to service_role;

drop trigger if exists trg_agent_tasks_updated_at on public.agent_tasks;
create trigger trg_agent_tasks_updated_at
  before update on public.agent_tasks
  for each row execute function public.update_updated_at();
