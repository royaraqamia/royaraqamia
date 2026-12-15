-- Assertions for the set-based unread count (#2547).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- The old `chat_thread_unread(conversation_id, last_read_at)` helper was a
-- SECURITY DEFINER call per participant row. The badge aggregate
-- (`chat_unread_totals()`), the `chat_unread_threads()` helper and
-- `list_chat_threads()` now share the same semantics in one set-based pass:
-- active participant in an active conversation, message not deleted, created
-- strictly after the caller's `last_read_at` (null means all), sender distinct
-- from the caller. Requested, invited and declined rows count zero, as do
-- inactive conversations. The whole file rolls back.

begin;

create extension if not exists pgtap;

select plan(35);

set local session_replication_role = replica;

insert into public.users (id, email, username)
values
  ('00000000-0000-0000-0000-0000000d0101', 'unread-me@example.invalid', 'unread-me'),
  ('00000000-0000-0000-0000-0000000d0102', 'unread-them@example.invalid', 'unread-them');
insert into auth.users (id, email, email_confirmed_at)
select u.id, u.email, now() from public.users u
 where not exists (select 1 from auth.users a where a.id = u.id);

-- One conversation per status combination under test.
insert into public.chat_conversations (id, kind, status, created_by)
values
  ('00000000-0000-0000-0000-0000000d0201', 'direct', 'active', '00000000-0000-0000-0000-0000000d0101'),
  ('00000000-0000-0000-0000-0000000d0202', 'direct', 'active', '00000000-0000-0000-0000-0000000d0101'),
  ('00000000-0000-0000-0000-0000000d0203', 'direct', 'requested', '00000000-0000-0000-0000-0000000d0101'),
  ('00000000-0000-0000-0000-0000000d0204', 'direct', 'requested', '00000000-0000-0000-0000-0000000d0101'),
  ('00000000-0000-0000-0000-0000000d0205', 'direct', 'declined', '00000000-0000-0000-0000-0000000d0101'),
  ('00000000-0000-0000-0000-0000000d0206', 'direct', 'declined', '00000000-0000-0000-0000-0000000d0101'),
  ('00000000-0000-0000-0000-0000000d0207', 'direct', 'active', '00000000-0000-0000-0000-0000000d0101');

insert into public.chat_conversations (id, kind, status, created_by, archived_at)
values (
  '00000000-0000-0000-0000-0000000d0208',
  'direct',
  'active',
  '00000000-0000-0000-0000-0000000d0101',
  '2026-01-02 00:00:00+00'
);

insert into public.chat_participants (conversation_id, user_id, role, status, last_read_at)
values
  ('00000000-0000-0000-0000-0000000d0201', '00000000-0000-0000-0000-0000000d0101', 'owner', 'active', '2026-01-01 12:00:00+00'),
  ('00000000-0000-0000-0000-0000000d0201', '00000000-0000-0000-0000-0000000d0102', 'member', 'active', null),
  ('00000000-0000-0000-0000-0000000d0202', '00000000-0000-0000-0000-0000000d0101', 'owner', 'active', null),
  ('00000000-0000-0000-0000-0000000d0202', '00000000-0000-0000-0000-0000000d0102', 'member', 'active', null),
  ('00000000-0000-0000-0000-0000000d0203', '00000000-0000-0000-0000-0000000d0101', 'owner', 'requested', null),
  ('00000000-0000-0000-0000-0000000d0203', '00000000-0000-0000-0000-0000000d0102', 'member', 'active', null),
  ('00000000-0000-0000-0000-0000000d0204', '00000000-0000-0000-0000-0000000d0101', 'owner', 'invited', null),
  ('00000000-0000-0000-0000-0000000d0204', '00000000-0000-0000-0000-0000000d0102', 'member', 'active', null),
  ('00000000-0000-0000-0000-0000000d0205', '00000000-0000-0000-0000-0000000d0101', 'owner', 'declined', null),
  ('00000000-0000-0000-0000-0000000d0205', '00000000-0000-0000-0000-0000000d0102', 'member', 'active', null),
  ('00000000-0000-0000-0000-0000000d0206', '00000000-0000-0000-0000-0000000d0101', 'owner', 'active', null),
  ('00000000-0000-0000-0000-0000000d0206', '00000000-0000-0000-0000-0000000d0102', 'member', 'active', null),
  ('00000000-0000-0000-0000-0000000d0207', '00000000-0000-0000-0000-0000000d0101', 'owner', 'left', null),
  ('00000000-0000-0000-0000-0000000d0207', '00000000-0000-0000-0000-0000000d0102', 'member', 'active', null),
  ('00000000-0000-0000-0000-0000000d0208', '00000000-0000-0000-0000-0000000d0101', 'owner', 'active', '2026-01-02 00:00:00+00'),
  ('00000000-0000-0000-0000-0000000d0208', '00000000-0000-0000-0000-0000000d0102', 'member', 'active', null);

-- c1: one counted new message, plus old, at-watermark, deleted, own and agent
-- messages that must not count. c2: null watermark counts every non-deleted
-- message from the other side (old one included).
insert into public.chat_messages
  (id, conversation_id, sender_id, sender_kind, body, created_at, deleted_at)
values
  ('00000000-0000-0000-0000-0000000d0301', '00000000-0000-0000-0000-0000000d0201', '00000000-0000-0000-0000-0000000d0102', 'user', 'old', '2026-01-01 11:00:00+00', null),
  ('00000000-0000-0000-0000-0000000d0302', '00000000-0000-0000-0000-0000000d0201', '00000000-0000-0000-0000-0000000d0102', 'user', 'at watermark', '2026-01-01 12:00:00+00', null),
  ('00000000-0000-0000-0000-0000000d0303', '00000000-0000-0000-0000-0000000d0201', '00000000-0000-0000-0000-0000000d0102', 'user', 'new other', '2026-01-01 13:00:00+00', null),
  ('00000000-0000-0000-0000-0000000d0304', '00000000-0000-0000-0000-0000000d0201', '00000000-0000-0000-0000-0000000d0102', 'user', null, '2026-01-01 13:10:00+00', '2026-01-01 13:20:00+00'),
  ('00000000-0000-0000-0000-0000000d0305', '00000000-0000-0000-0000-0000000d0201', '00000000-0000-0000-0000-0000000d0101', 'user', 'own new', '2026-01-01 13:30:00+00', null),
  ('00000000-0000-0000-0000-0000000d0306', '00000000-0000-0000-0000-0000000d0201', null, 'agent', 'agent new', '2026-01-01 13:40:00+00', null),
  ('00000000-0000-0000-0000-0000000d0307', '00000000-0000-0000-0000-0000000d0202', '00000000-0000-0000-0000-0000000d0102', 'user', 'old unread with no watermark', '2026-01-01 11:00:00+00', null),
  ('00000000-0000-0000-0000-0000000d0308', '00000000-0000-0000-0000-0000000d0202', '00000000-0000-0000-0000-0000000d0102', 'user', null, '2026-01-01 13:00:00+00', '2026-01-01 13:10:00+00'),
  ('00000000-0000-0000-0000-0000000d0309', '00000000-0000-0000-0000-0000000d0202', '00000000-0000-0000-0000-0000000d0101', 'user', 'own', '2026-01-01 14:00:00+00', null),
  ('00000000-0000-0000-0000-0000000d0310', '00000000-0000-0000-0000-0000000d0203', '00000000-0000-0000-0000-0000000d0102', 'user', 'requested', '2026-01-01 13:00:00+00', null),
  ('00000000-0000-0000-0000-0000000d0311', '00000000-0000-0000-0000-0000000d0204', '00000000-0000-0000-0000-0000000d0102', 'user', 'invited', '2026-01-01 13:00:00+00', null),
  ('00000000-0000-0000-0000-0000000d0312', '00000000-0000-0000-0000-0000000d0205', '00000000-0000-0000-0000-0000000d0102', 'user', 'declined participant', '2026-01-01 13:00:00+00', null),
  ('00000000-0000-0000-0000-0000000d0313', '00000000-0000-0000-0000-0000000d0206', '00000000-0000-0000-0000-0000000d0102', 'user', 'inactive conversation', '2026-01-01 13:00:00+00', null),
  ('00000000-0000-0000-0000-0000000d0314', '00000000-0000-0000-0000-0000000d0207', '00000000-0000-0000-0000-0000000d0102', 'user', 'left participant', '2026-01-01 13:00:00+00', null),
  ('00000000-0000-0000-0000-0000000d0315', '00000000-0000-0000-0000-0000000d0208', '00000000-0000-0000-0000-0000000d0102', 'user', 'archived unread', '2026-01-01 13:00:00+00', null);

set local session_replication_role = origin;

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000d0101')::text,
  true
);
set local role authenticated;

-- ---------------------------------------------------------------------------
-- The badge aggregate
-- ---------------------------------------------------------------------------

select is(
  (select messages from public.chat_unread_totals()),
  3,
  'badge messages count only active threads past the watermark, not deleted or own'
);

select is(
  (select conversations from public.chat_unread_totals()),
  2,
  'badge conversations count the two active threads with unread'
);

-- ---------------------------------------------------------------------------
-- The per-thread read and the list projection
-- ---------------------------------------------------------------------------

select is(
  (select count(*)::integer from public.chat_unread_threads()),
  2,
  'the helper returns only the active threads with unread'
);

select is(
  (select unread from public.chat_unread_threads() where conversation_id = '00000000-0000-0000-0000-0000000d0201'),
  2,
  'a watermark excludes old, equal, deleted and own messages but not the agent line'
);

select is(
  (select unread from public.chat_unread_threads() where conversation_id = '00000000-0000-0000-0000-0000000d0202'),
  1,
  'a null watermark counts every non-deleted message from the other side'
);

select is(
  (select count(*)::integer from public.list_chat_threads(20, null, null)),
  4,
  'the list keeps active and requested rows and drops declined, inactive and left ones'
);

select is(
  (select unread_count from public.list_chat_threads(20, null, null) where id = '00000000-0000-0000-0000-0000000d0201'),
  2,
  'the list row carries the same count as the helper'
);

select is(
  (select unread_count from public.list_chat_threads(20, null, null) where id = '00000000-0000-0000-0000-0000000d0202'),
  1,
  'the list row with a null watermark carries the same count too'
);

select is(
  (select sum(unread_count)::integer from public.list_chat_threads(20, null, null)),
  3,
  'the list’s unread sum agrees with the badge aggregate'
);

select is(
  (select count(*)::integer from public.list_chat_threads(20, null, null) where unread_count > 0),
  2,
  'the list agrees with the badge about how many conversations are unread'
);

select is(
  (select count(*)::integer
     from public.list_chat_threads(20, null, null)
    where id in (
      '00000000-0000-0000-0000-0000000d0203',
      '00000000-0000-0000-0000-0000000d0204'
    )
      and unread_count = 0),
  2,
  'requested and invited participants read zero unread on visible list rows'
);

select is(
  (select count(*)::integer
     from public.list_chat_threads(20, null, null)
    where id in (
      '00000000-0000-0000-0000-0000000d0205',
      '00000000-0000-0000-0000-0000000d0206',
      '00000000-0000-0000-0000-0000000d0207'
    )),
  0,
  'declined, inactive-conversation and left rows are out of the list'
);

-- ---------------------------------------------------------------------------
-- The remaining unread readers (#2550)
-- ---------------------------------------------------------------------------

select is(
  public.chat_unread_count(),
  3,
  'the legacy unread total agrees with the badge aggregate'
);

select is(
  (select unread_count from public.get_chat_thread('00000000-0000-0000-0000-0000000d0201')),
  2,
  'the thread header counts unread after the watermark'
);

select is(
  (select unread_count from public.get_chat_thread('00000000-0000-0000-0000-0000000d0202')),
  1,
  'the thread header counts all unread when the watermark is null'
);

select is(
  (select unread_count from public.get_chat_thread('00000000-0000-0000-0000-0000000d0203')),
  0,
  'a requested participant reads zero unread in the thread header'
);

select is(
  (select count(*)::integer from public.get_chat_thread('00000000-0000-0000-0000-0000000d0208')),
  0,
  'the thread header hides an archived thread'
);

select is(
  (select count(*)::integer from public.list_archived_chat_threads(20)),
  1,
  'the archive list returns only the archived thread'
);

select is(
  (select unread_count from public.list_archived_chat_threads(20) where id = '00000000-0000-0000-0000-0000000d0208'),
  0,
  'the archived row carries the same bounded unread count'
);

-- ---------------------------------------------------------------------------
-- Grants and the retired per-thread helper
-- ---------------------------------------------------------------------------

select ok(
  has_function_privilege('authenticated', 'public.chat_unread_totals()', 'execute'),
  'a member can execute the badge aggregate'
);

select ok(
  has_function_privilege('authenticated', 'public.chat_unread_threads()', 'execute'),
  'a member can execute the set-based unread helper'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.list_chat_threads(integer, timestamptz, uuid)',
    'execute'
  ),
  'a member can execute the thread list'
);

select ok(
  not has_function_privilege('anon', 'public.chat_unread_totals()', 'execute'),
  'anon cannot execute the badge aggregate'
);

select ok(
  not has_function_privilege('anon', 'public.chat_unread_threads()', 'execute'),
  'anon cannot execute the set-based unread helper'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.list_chat_threads(integer, timestamptz, uuid)',
    'execute'
  ),
  'anon cannot execute the thread list'
);

select ok(
  to_regprocedure('public.chat_thread_unread(uuid, timestamptz)') is null,
  'the per-thread SECURITY DEFINER helper is retired'
);

select ok(
  has_function_privilege('authenticated', 'public.get_chat_thread(uuid)', 'execute'),
  'a member can execute the thread header read'
);

select ok(
  has_function_privilege(
    'authenticated',
    'public.list_archived_chat_threads(integer)',
    'execute'
  ),
  'a member can execute the archive list'
);

select ok(
  has_function_privilege('authenticated', 'public.chat_unread_count()', 'execute'),
  'a member can execute the legacy unread total'
);

select ok(
  not has_function_privilege('anon', 'public.get_chat_thread(uuid)', 'execute'),
  'anon cannot execute the thread header read'
);

select ok(
  not has_function_privilege('anon', 'public.list_archived_chat_threads(integer)', 'execute'),
  'anon cannot execute the archive list'
);

select ok(
  not has_function_privilege('anon', 'public.chat_unread_count()', 'execute'),
  'anon cannot execute the legacy unread total'
);

-- ---------------------------------------------------------------------------
-- A signed-in non-member sees nothing through the definer gate
-- ---------------------------------------------------------------------------

reset role;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000d0199')::text,
  true
);
set local role authenticated;

select is(
  (select messages from public.chat_unread_totals()),
  0,
  'a non-member reads zero badge messages'
);

select is(
  (select conversations from public.chat_unread_totals()),
  0,
  'a non-member reads zero badge conversations'
);

select is(
  (select count(*)::integer from public.list_chat_threads(20, null, null)),
  0,
  'a non-member has no list rows'
);

select * from finish();

rollback;
