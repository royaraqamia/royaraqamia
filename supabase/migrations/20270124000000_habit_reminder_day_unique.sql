-- One habit reminder per member, habit and Damascus day, by constraint (#2035).
--
-- `habit_reminders_due(p_now)` used to ask whether a reminder had already been
-- sent by reading every same-day `habit_reminder` row a member owned and throwing
-- all of them away in a `(metadata ->> 'habit_id')` filter. The measured guard
-- removed 325 rows per habit, and the 15-minute cron paid it 10,779 times.
--
-- The rule is now a partial unique index over a stored day, so the insert
-- conflicts instead of the reader scanning. The guard reads the same key and
-- becomes an index condition rather than a filter.
--
-- The day has to be a column: `created_at AT TIME ZONE` is STABLE, so a computed
-- day cannot be an index expression. The producer writes it once, from the very
-- instant it hands to the selection function, so the two can never disagree.
--
-- Machine notices are also no longer held to the inbox's `is_read` rule: a
-- reminder whose day has passed can never be needed by the guard again.
--
-- Rollback:
--   alter table public.notifications drop column if exists reminder_day;
--   drop index if exists public.idx_notifications_recovery_nudge_habit_date;
--   drop index if exists public.idx_notifications_habit_reminder_day_unique;
-- ============================================================

alter table public.notifications
  add column if not exists reminder_day date;

comment on column public.notifications.reminder_day is
  'The Damascus calendar day a machine notice belongs to, written by its producer so the once-a-day rule is an indexable constraint (#2035).';

-- Existing rows only carry the day in created_at. Backfill it before the index,
-- then collapse any duplicate the old read-then-filter guard let through,
-- keeping the first row of each (member, habit, Damascus day) group.
update public.notifications
   set reminder_day = (created_at at time zone 'Asia/Damascus')::date
 where type = 'habit_reminder'
   and reminder_day is null;

delete from public.notifications n
 using public.notifications d
 where n.type = 'habit_reminder'
   and d.type = 'habit_reminder'
   and d.user_id = n.user_id
   and d.reminder_day is not null
   and d.reminder_day = n.reminder_day
   and (d.metadata ->> 'habit_id') = (n.metadata ->> 'habit_id')
   and (d.created_at < n.created_at
        or (d.created_at = n.created_at and d.id::text < n.id::text));

-- The constraint: one reminder per member, per habit, per Damascus day. A bare
-- expression index on metadata->>'habit_id' cannot encode the day boundary.
create unique index if not exists idx_notifications_habit_reminder_day_unique
  on public.notifications (user_id, reminder_day, (metadata ->> 'habit_id'))
  where type = 'habit_reminder';

-- The recovery guard already filters on all three of these keys by equality;
-- this index turns those filters into index conditions too (the producer's
-- 198 ms mean was the other half of the same problem).
create index if not exists idx_notifications_recovery_nudge_habit_date
  on public.notifications (user_id, (metadata ->> 'habit_id'), (metadata ->> 'date'))
  where type = 'recovery_nudge';

-- The guard reads the stored day instead of scanning a day's worth of rows.
create or replace function public.habit_reminders_due(p_now timestamptz)
returns table (user_id uuid, habit_id uuid, habit_name text)
language sql
stable
set search_path = 'public'
as $fn$
  select h.user_id, h.id, h.name
  from private.habits_remindable h
  where public.habit_reminder_is_due(h.reminder_time, p_now)
    and not exists (
      select 1
      from public.habit_logs l
      where l.habit_id = h.id
        and l.user_id = h.user_id
        and l.date = (public.habit_damascus_day_start(p_now) at time zone 'Asia/Damascus')::date
        and l.completed = true
    )
    and not exists (
      select 1
      from public.notifications n
      where n.user_id = h.user_id
        and n.type = 'habit_reminder'
        and n.reminder_day = (p_now at time zone 'Asia/Damascus')::date
        and (n.metadata ->> 'habit_id') = h.id::text
    );
$fn$;

comment on function public.habit_reminders_due(timestamptz) is
  'The habits due for a reminder at p_now: the shared remindable audience, the Damascus clock, and the completed/already-reminded guards, the latter now a unique-index lookup.';

-- One clock read for both the selection and the stored day, and an `on conflict`
-- so two cron runs that cross between the read and the write still send once.
create or replace function public.send_daily_habit_reminders()
returns void
language plpgsql
security definer
set search_path = 'public'
as $fn$
declare
  v_now timestamptz;
  v_day date;
  v_ids text[];
  v_url text;
  v_token text;
begin
  v_now := clock_timestamp();
  v_day := (v_now at time zone 'Asia/Damascus')::date;

  with ins as (
    insert into public.notifications (user_id, type, title, body, metadata, reminder_day)
    select
      d.user_id,
      'habit_reminder',
      'تذكير بعادتك اليومية',
      'لا تنسَ إنجاز عادتك اليوم: ' || d.habit_name,
      jsonb_build_object('habit_id', d.habit_id, 'habit_name', d.habit_name),
      v_day
    from public.habit_reminders_due(v_now) d
    on conflict (user_id, reminder_day, (metadata ->> 'habit_id'))
      where type = 'habit_reminder'
    do nothing
    returning id
  )
  select array_agg(distinct id::text) into v_ids from ins;

  if v_ids is null or cardinality(v_ids) = 0 then
    return;
  end if;

  select decrypted_secret into v_url
  from vault.decrypted_secrets
  where name = 'push_webhook_url'
  limit 1;

  select decrypted_secret into v_token
  from vault.decrypted_secrets
  where name = 'push_webhook_token'
  limit 1;

  if v_url is null or v_token is null or v_url = '' or v_token = '' then
    return;
  end if;

  -- async POST; the returned request_id is intentionally discarded
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('notification_ids', to_jsonb(v_ids)),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_token
    ),
    timeout_milliseconds := 5000
  );
end;
$fn$;

-- `create or replace` keeps the ACL of an existing signature; stay explicit so
-- a fresh install never exposes the producers to PUBLIC.
revoke all on function public.habit_reminders_due(timestamptz)
  from public, anon, authenticated;
revoke all on function public.send_daily_habit_reminders()
  from public, anon, authenticated;

-- Machine notices are not a member's inbox. A habit reminder's day is over as
-- soon as the Damascus calendar moves on, and a recovery nudge's missed UTC day
-- is over the day after it was written; neither can be needed by its guard
-- again, read or unread. Keep the batches bounded like the inbox windows.
create or replace function public.sweep_notifications()
returns void
language plpgsql
security definer
set search_path = 'public'
as $fn$
declare
  removed integer;
begin
  loop
    with expired as (
      select id
        from public.notifications
       where (is_read and created_at < now() - interval '90 days')
          or (not is_read and created_at < now() - interval '365 days')
       order by created_at
       limit 5000
    )
    delete from public.notifications n
     using expired
      where n.id = expired.id;

    get diagnostics removed = row_count;
    exit when removed < 5000;
  end loop;

  loop
    with expired as (
      select id
        from public.notifications
       where (type = 'habit_reminder'
              and reminder_day < (now() at time zone 'Asia/Damascus')::date)
          or (type = 'recovery_nudge'
              and case
                    when metadata ->> 'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                    then (metadata ->> 'date')::date < (now() at time zone 'UTC')::date - 1
                    else false
                  end)
       order by created_at
       limit 5000
    )
    delete from public.notifications n
     using expired
      where n.id = expired.id;

    get diagnostics removed = row_count;
    exit when removed < 5000;
  end loop;
end;
$fn$;

revoke all on function public.sweep_notifications() from public, anon, authenticated;
