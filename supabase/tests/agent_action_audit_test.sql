-- The member's audit page is their own rows only (#1439, ADR-0180 consequences).
-- Run with `supabase test db` against the local stack - see README.md.
--
-- `chat_agent_actions` has no user_id: the page's boundary is a function that
-- checks auth.uid(), owns the thread, owns the resolution and owns the grant.
-- These assertions are that boundary; the projection's words are tested in
-- `shared/contracts/__tests__/agent-action-audit.test.ts`.
--
-- The fixtures seed with `session_replication_role = replica` so the chat
-- participant triggers do not fight the rows; the whole file rolls back.

begin;

create extension if not exists pgtap;

select plan(8);

select set_config('test.a', '00000000-0000-0000-0000-0000000e1201', true);
select set_config('test.b', '00000000-0000-0000-0000-0000000e1202', true);

set local session_replication_role = replica;

insert into auth.users (id, email)
values
  ('00000000-0000-0000-0000-0000000e1201', 'audit-a@example.invalid'),
  ('00000000-0000-0000-0000-0000000e1202', 'audit-b@example.invalid');

insert into public.users (id, email, username)
values
  ('00000000-0000-0000-0000-0000000e1201', 'audit-a@example.invalid', 'audit-a'),
  ('00000000-0000-0000-0000-0000000e1202', 'audit-b@example.invalid', 'audit-b');

insert into public.chat_conversations (id, kind, created_by, status)
values
  ('00000000-0000-0000-0000-0000000e1301', 'agent', current_setting('test.a')::uuid, 'active'),
  ('00000000-0000-0000-0000-0000000e1302', 'agent', current_setting('test.b')::uuid, 'active');

insert into public.chat_messages (id, conversation_id, sender_kind, body)
values
  ('00000000-0000-0000-0000-0000000e1401', '00000000-0000-0000-0000-0000000e1301', 'agent', 'proposal'),
  ('00000000-0000-0000-0000-0000000e1402', '00000000-0000-0000-0000-0000000e1302', 'agent', 'proposal');

insert into public.agent_tool_grants (id, user_id, tool_id)
values
  ('00000000-0000-0000-0000-0000000e1501', current_setting('test.a')::uuid, 'record_expense'),
  ('00000000-0000-0000-0000-0000000e1502', current_setting('test.b')::uuid, 'record_expense');

insert into public.chat_agent_actions
  (id, conversation_id, message_id, tool, status, grant_id, resolved_by, created_at)
values
  ('00000000-0000-0000-0000-0000000e1601', '00000000-0000-0000-0000-0000000e1301', '00000000-0000-0000-0000-0000000e1401', 'record_expense', 'applied', null, current_setting('test.a')::uuid, '2026-11-30T08:00:00Z'),
  ('00000000-0000-0000-0000-0000000e1602', '00000000-0000-0000-0000-0000000e1301', '00000000-0000-0000-0000-0000000e1401', 'record_expense', 'applied', '00000000-0000-0000-0000-0000000e1501', current_setting('test.a')::uuid, '2026-11-30T08:01:00Z'),
  ('00000000-0000-0000-0000-0000000e1603', '00000000-0000-0000-0000-0000000e1301', '00000000-0000-0000-0000-0000000e1401', 'get_expenses_summary', 'proposed', null, null, '2026-11-30T08:02:00Z'),
  -- A's thread, but the answer and the grant belong to somebody else.
  ('00000000-0000-0000-0000-0000000e1604', '00000000-0000-0000-0000-0000000e1301', '00000000-0000-0000-0000-0000000e1401', 'record_expense', 'applied', null, current_setting('test.b')::uuid, '2026-11-30T08:03:00Z'),
  ('00000000-0000-0000-0000-0000000e1605', '00000000-0000-0000-0000-0000000e1301', '00000000-0000-0000-0000-0000000e1401', 'record_expense', 'applied', '00000000-0000-0000-0000-0000000e1502', current_setting('test.a')::uuid, '2026-11-30T08:04:00Z'),
  -- A remote app action is the store's, without a product column.
  ('00000000-0000-0000-0000-0000000e1606', '00000000-0000-0000-0000-0000000e1301', '00000000-0000-0000-0000-0000000e1401', 'app:conn-1:search', 'applied', null, current_setting('test.a')::uuid, '2026-11-30T08:05:00Z'),
  ('00000000-0000-0000-0000-0000000e1607', '00000000-0000-0000-0000-0000000e1302', '00000000-0000-0000-0000-0000000e1402', 'record_expense', 'applied', null, current_setting('test.b')::uuid, '2026-11-30T08:06:00Z');

set local session_replication_role = origin;

select ok(
  has_function_privilege(
    'authenticated',
    'public.agent_action_audit_page(uuid, text, text, jsonb, timestamptz, uuid, integer)',
    'EXECUTE'
  ),
  'a signed-in member may call the audit page'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.agent_action_audit_page(uuid, text, text, jsonb, timestamptz, uuid, integer)',
    'EXECUTE'
  ),
  'a guest may not'
);

select set_config('request.jwt.claims', json_build_object('sub', current_setting('test.a'))::text, true);
set local role authenticated;

select is(
  (select count(*)::integer from public.agent_action_audit_page(
    current_setting('test.a')::uuid, null, null, null, null, null, 50
  )),
  4,
  'the member reads their own actions, including the proposed and the granted one'
);

select is(
  (select count(*)::integer from public.agent_action_audit_page(
    current_setting('test.b')::uuid, null, null, null, null, null, 50
  )),
  0,
  'naming somebody else as the member returns nothing'
);

select is(
  (select count(*)::integer from public.agent_action_audit_page(
    current_setting('test.a')::uuid, null, 'proposed', null, null, null, 50
  )),
  1,
  'the outcome filter selects one status'
);

select is(
  (select count(*)::integer from public.agent_action_audit_page(
    current_setting('test.a')::uuid, 'spendtrack', null,
    '{"record_expense": "spendtrack"}'::jsonb, null, null, 50
  )),
  2,
  'the product filter reads the registry map the service supplies'
);

select is(
  (select count(*)::integer from public.agent_action_audit_page(
    current_setting('test.a')::uuid, 'mcp-store', null, '{}'::jsonb, null, null, 50
  )),
  1,
  'a remote app action is the store''s product without a stored column'
);

select is(
  (select count(*)::integer from public.agent_action_audit_page(
    current_setting('test.a')::uuid, null, null, null, null, null, 1
  )),
  1,
  'a page size is bounded to the rows asked for'
);

reset role;
rollback;
