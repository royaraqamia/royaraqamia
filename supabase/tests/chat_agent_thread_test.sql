-- Assertions for the many-assistant-threads boundary (#2008, ADR-0113's
-- amendment). Run with `supabase test db` against the local stack - see
-- README.md.
--
-- One general thread per member is now the partial unique index, not a
-- trigger. Specialist threads are many, titled, archived by a column and
-- capped at 20 live rows on Free; the refusal is `CH001` with the cap in its
-- detail. An archived thread is out of the live read and frees its slot, and
-- clearing the column restores the same row.
--
-- `try_thread` runs each contested insert in its own subtransaction so a
-- refusal can be read as text without ending the pgTAP run. The lock the cap
-- takes is transaction-scoped, so two inserts in this one transaction are
-- serialised exactly as two POSTs in two transactions would be.
--
-- The fixtures are seeded with the new trigger live, and the whole file rolls
-- back.

begin;

create extension if not exists pgtap;

select plan(26);

create function pg_temp.try_thread(p_user uuid, p_key text)
returns text
language plpgsql
as $$
declare
  v_state  text;
  v_detail text;
begin
  begin
    with created as (
      insert into public.chat_conversations (kind, status, created_by, specialist_key, title)
      values ('agent', 'active', p_user, p_key, 'x')
      returning id
    )
    insert into public.chat_messages (conversation_id, sender_id, body)
    select id, p_user, 'x' from created;
    return 'accepted';
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_detail = pg_exception_detail;
    return v_state || ':' || coalesce(v_detail, '');
  end;
end;
$$;

set local session_replication_role = replica;
insert into public.users (id, email, username)
values
  ('00000000-0000-0000-0000-0000000f0101', 'agent-a@example.invalid', 'agent-a'),
  ('00000000-0000-0000-0000-0000000f0102', 'agent-b@example.invalid', 'agent-b'),
  ('00000000-0000-0000-0000-0000000f0103', 'agent-c@example.invalid', 'agent-c');
insert into auth.users (id, email, email_confirmed_at)
select u.id, u.email, now() from public.users u
 where not exists (select 1 from auth.users a where a.id = u.id);
set local session_replication_role = origin;
-- ---------------------------------------------------------------------------
-- The general assistant is many chats (#2445, ADR-0242)
-- ---------------------------------------------------------------------------

select lives_ok(
  $$
    insert into public.chat_conversations (id, kind, status, created_by)
    values (
      '00000000-0000-0000-0000-0000000f0201',
      'agent', 'active', '00000000-0000-0000-0000-0000000f0101'
    )
  $$,
  'the first general assistant thread for a member is accepted'
);

select lives_ok(
  $$
    insert into public.chat_conversations (id, kind, status, created_by)
    values (
      '00000000-0000-0000-0000-0000000f0210',
      'agent', 'active', '00000000-0000-0000-0000-0000000f0101'
    )
  $$,
  'a second general chat for a member is accepted: many are the front door'
);

select is(
  (
    select count(*)::integer
      from public.chat_conversations
     where kind = 'agent'
       and specialist_key is null
       and created_by = '00000000-0000-0000-0000-0000000f0101'
  ),
  2,
  'both general chats are kept'
);

select is(
  (
    select count(*)::integer
      from pg_trigger
     where tgname = 'trg_chat_conversations_one_agent_thread'
       and tgrelid = 'public.chat_conversations'::regclass
       and not tgisinternal
  ),
  0,
  'the one-thread trigger is gone'
);

select is(
  (
    select count(*)::integer
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'private'
       and p.proname = 'enforce_one_agent_thread'
  ),
  0,
  'the one-thread function is gone'
);

select is(
  (
    select count(*)::integer
      from pg_indexes
     where schemaname = 'public'
       and tablename = 'chat_conversations'
       and indexname = 'chat_agent_general_thread_idx'
  ),
  0,
  'the one-thread index is gone; the cap is what bounds the directory'
);

-- ---------------------------------------------------------------------------
-- Specialist threads are many and carry their key
-- ---------------------------------------------------------------------------

select lives_ok(
  $$
    insert into public.chat_conversations (id, kind, status, created_by, specialist_key, title)
    values (
      '00000000-0000-0000-0000-0000000f0202',
      'agent', 'active', '00000000-0000-0000-0000-0000000f0101', 'dentist', 'طبيب أسنان'
    )
  $$,
  'a specialist thread by the same member is accepted'
);

select lives_ok(
  $$
    insert into public.chat_conversations (id, kind, status, created_by, specialist_key, title)
    values (
      '00000000-0000-0000-0000-0000000f0203',
      'agent', 'active', '00000000-0000-0000-0000-0000000f0101', 'dentist', 'طبيب أسنان — 2'
    )
  $$,
  'a second thread under the same specialist key is accepted'
);

select is(
  (
    select count(*)::integer
      from public.chat_conversations
     where kind = 'agent'
       and specialist_key = 'dentist'
       and created_by = '00000000-0000-0000-0000-0000000f0101'
  ),
  2,
  'specialist threads are instances, not one per key'
);

select is(
  (
    select specialist_key
      from public.chat_conversations
     where id = '00000000-0000-0000-0000-0000000f0203'
  ),
  'dentist',
  'the thread stores the catalogue key, with no snapshot column'
);

-- ---------------------------------------------------------------------------
-- The cap, under the per-member lock
-- ---------------------------------------------------------------------------

do $$
declare
  n integer;
begin
  for n in 1..20 loop
    insert into public.chat_conversations (id, kind, status, created_by, specialist_key, title)
    values (
      ('00000000-0000-0000-0000-0000001b' || lpad(n::text, 4, '0'))::uuid,
      'agent', 'active', '00000000-0000-0000-0000-0000000f0102', 'teacher', 'x'
    );
  end loop;
end;
$$;

-- A thread is live when it holds a message: the cap counts the chats a member
-- can return to, and an empty row is not one (20270210000000).
insert into public.chat_messages (conversation_id, sender_id, body)
select c.id, c.created_by, 'x'
  from public.chat_conversations c
 where c.kind = 'agent' and c.specialist_key = 'teacher'
   and c.created_by = '00000000-0000-0000-0000-0000000f0102';

select is(
  pg_temp.try_thread('00000000-0000-0000-0000-0000000f0102', 'teacher'),
  'CH001:20',
  'the twenty-first live specialist thread is refused with CH001 and the cap in detail'
);

select is(
  (
    select count(*)::integer
      from public.chat_conversations
     where kind = 'agent' and specialist_key = 'teacher'
       and created_by = '00000000-0000-0000-0000-0000000f0102'
       and archived_at is null
  ),
  20,
  'the refused insert left the twenty live threads in place'
);

select is(
  pg_temp.try_thread('00000000-0000-0000-0000-0000000f0102', 'teacher'),
  'CH001:20',
  'a second contested insert at the cap is refused too: two cannot both win'
);

select is(
  (
    select count(*)::integer
      from public.chat_conversations
     where kind = 'agent' and specialist_key = 'teacher'
       and created_by = '00000000-0000-0000-0000-0000000f0102'
  ),
  20,
  'a refusal never leaves a partial row behind'
);

-- ---------------------------------------------------------------------------
-- Archive is a column, and it frees the slot
-- ---------------------------------------------------------------------------

update public.chat_conversations
   set archived_at = now()
 where id = '00000000-0000-0000-0000-0000001b0001';

select is(
  (
    select count(*)::integer
      from public.chat_conversations
     where kind = 'agent' and specialist_key = 'teacher'
       and created_by = '00000000-0000-0000-0000-0000000f0102'
       and archived_at is null
  ),
  19,
  'archiving one thread takes it out of the live count'
);

select is(
  pg_temp.try_thread('00000000-0000-0000-0000-0000000f0102', 'teacher'),
  'accepted',
  'the freed slot accepts the next thread'
);

select is(
  (
    select count(*)::integer
      from public.chat_conversations
     where kind = 'agent' and specialist_key = 'teacher'
       and created_by = '00000000-0000-0000-0000-0000000f0102'
       and archived_at is null
  ),
  20,
  'the archive did not raise the ceiling: the freed slot held exactly one row'
);

select is(
  pg_temp.try_thread('00000000-0000-0000-0000-0000000f0102', 'teacher'),
  'CH001:20',
  'the cap is back at twenty after the slot was taken'
);

select is(
  (
    select count(*)::integer
      from public.chat_conversations
     where kind = 'agent' and specialist_key = 'teacher'
       and created_by = '00000000-0000-0000-0000-0000000f0102'
  ),
  21,
  'the archived thread is still stored, not deleted'
);

update public.chat_conversations
   set archived_at = null
 where id = '00000000-0000-0000-0000-0000001b0001';

select is(
  (
    select count(*)::integer
      from public.chat_conversations
     where kind = 'agent' and specialist_key = 'teacher'
       and created_by = '00000000-0000-0000-0000-0000000f0102'
  ),
  21,
  'restoring clears the column rather than creating a second row'
);

select is(
  (
    select count(*)::integer
      from public.chat_conversations
     where kind = 'agent' and specialist_key = 'teacher'
       and created_by = '00000000-0000-0000-0000-0000000f0102'
       and archived_at is null
  ),
  21,
  'the restored row is live again'
);

-- ---------------------------------------------------------------------------
-- Nothing else changed
-- ---------------------------------------------------------------------------

select lives_ok(
  $$
    insert into public.chat_conversations (kind, title, status, created_by)
    values ('group', 'فريق', 'active', '00000000-0000-0000-0000-0000000f0101')
  $$,
  'a group by a member at the cap is accepted'
);

select lives_ok(
  $$
    insert into public.chat_conversations (kind, status, created_by)
    values ('direct', 'requested', '00000000-0000-0000-0000-0000000f0101')
  $$,
  'a direct thread by a member at the cap is accepted'
);

select lives_ok(
  $$
    insert into public.chat_conversations (id, kind, status, created_by)
    values (
      '00000000-0000-0000-0000-0000000f0204',
      'agent', 'active', '00000000-0000-0000-0000-0000000f0103'
    )
  $$,
  'another member still gets their own general assistant thread'
);

-- ---------------------------------------------------------------------------
-- The live read: archived rows are out, the key is projected
-- ---------------------------------------------------------------------------

insert into public.chat_conversations (id, kind, status, created_by, specialist_key, title)
values ('00000000-0000-0000-0000-0000000f0302',
        'agent', 'active', '00000000-0000-0000-0000-0000000f0103', 'archived-key', 'x');
insert into public.chat_conversations (id, kind, status, created_by, specialist_key, title)
values ('00000000-0000-0000-0000-0000000f0303',
        'agent', 'active', '00000000-0000-0000-0000-0000000f0103', 'live-key', 'x');

insert into public.chat_participants (conversation_id, user_id, role, status)
values
  ('00000000-0000-0000-0000-0000000f0204', '00000000-0000-0000-0000-0000000f0103', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000f0302', '00000000-0000-0000-0000-0000000f0103', 'owner', 'active'),
  ('00000000-0000-0000-0000-0000000f0303', '00000000-0000-0000-0000-0000000f0103', 'owner', 'active');

-- A live thread holds a message; an archived twin holds one too, so the only
-- difference the list can see is the archive column.
insert into public.chat_messages (conversation_id, sender_id, body)
values
  ('00000000-0000-0000-0000-0000000f0302', '00000000-0000-0000-0000-0000000f0103', 'x'),
  ('00000000-0000-0000-0000-0000000f0303', '00000000-0000-0000-0000-0000000f0103', 'x');

update public.chat_conversations
   set archived_at = now()
 where id = '00000000-0000-0000-0000-0000000f0302';

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000f0103')::text,
  true
);
set local role authenticated;

select is(
  (
    select count(*)::integer
      from public.list_chat_threads(100) t
     where t.specialist_key = 'archived-key'
  ),
  0,
  'an archived thread has no row in the live list'
);

select is(
  (
    select count(*)::integer
      from public.list_chat_threads(100) t
     where t.specialist_key = 'live-key'
  ),
  1,
  'a live specialist thread is in the list with its key projected'
);

reset role;

select * from finish();

rollback;
