-- Phase 2 of the member Telegram door (ADR 0301): write proposals become
-- inline-button cards in the chat, and a button tap is stored as a callback
-- the worker resolves through the same ChatAgentActionService the site uses.
--
-- A callback is stored before it is answered, keyed by Telegram's callback id,
-- so a redelivered tap can never apply a write twice; the action row's own
-- `proposed -> confirmed` claim is the second guard.

alter table public.telegram_outbox
  add column if not exists reply_markup jsonb,
  add column if not exists telegram_message_id bigint;

create table if not exists public.telegram_member_callbacks (
  callback_id text primary key,
  chat_id bigint not null,
  telegram_user_id bigint not null,
  message_id bigint,
  data text not null,
  claimed_at timestamptz,
  processed_at timestamptz,
  received_at timestamptz not null default now()
);

create index if not exists telegram_member_callbacks_pending_idx
  on public.telegram_member_callbacks (received_at)
  where processed_at is null;

alter table public.telegram_member_callbacks enable row level security;
revoke all on table public.telegram_member_callbacks from public, anon, authenticated;
grant select, insert, update, delete on table public.telegram_member_callbacks to service_role;

create or replace function public.claim_telegram_member_callback()
returns setof public.telegram_member_callbacks
language sql
security definer
set search_path = 'public'
as $$
  update public.telegram_member_callbacks c
     set claimed_at = now()
   where c.callback_id = (
     select callback_id
       from public.telegram_member_callbacks
      where processed_at is null
        and (claimed_at is null or claimed_at < now() - interval '2 minutes')
      order by received_at, callback_id
      for update skip locked
      limit 1
   )
  returning c.*;
$$;

revoke all on function public.claim_telegram_member_callback() from public, anon, authenticated;
grant execute on function public.claim_telegram_member_callback() to service_role;

create or replace function public.wake_telegram_door()
returns void
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_url   text;
  v_token text;
begin
  if not exists (select 1 from public.telegram_updates where processed_at is null)
     and not exists (select 1 from public.telegram_member_callbacks where processed_at is null)
     and not exists (
       select 1
         from public.telegram_outbox
        where status = 'pending'
          and next_attempt_at <= now()
     ) then
    return;
  end if;

  select decrypted_secret into v_url
    from vault.decrypted_secrets
   where name = 'agent_turn_worker_url'
   limit 1;

  select decrypted_secret into v_token
    from vault.decrypted_secrets
   where name = 'agent_turn_worker_token'
   limit 1;

  if v_url is null or v_token is null or v_url = '' or v_token = '' then
    return;
  end if;

  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'authorization', 'Bearer ' || v_token
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
end;
$$;

revoke all on function public.wake_telegram_door() from public, anon, authenticated;
grant execute on function public.wake_telegram_door() to service_role;
