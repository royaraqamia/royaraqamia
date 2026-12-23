-- Assertions for the hidden assistant-draft thread (#2420). Run with
-- `supabase test db` against the local stack - see README.md.
--
-- An `assistant:<key>` draft may name the conversation its first staged file
-- minted. The row may only point at the caller's own `agent` thread of the same
-- key (`new` for the general assistant), the empty-thread sweep must keep that
-- thread while the draft lives and remove it once the draft expires, and a
-- `chat:` draft still has to name its conversation. The whole file rolls back.

begin;

create extension if not exists pgtap;

select plan(11);

set local session_replication_role = replica;
insert into public.users (id, email, username)
values
  ('00000000-0000-0000-0000-0000000f0a01', 'draft-a@example.invalid', 'draft-a'),
  ('00000000-0000-0000-0000-0000000f0a02', 'draft-b@example.invalid', 'draft-b');
insert into auth.users (id, email, email_confirmed_at)
select u.id, u.email, now() from public.users u
 where not exists (select 1 from auth.users a where a.id = u.id);
set local session_replication_role = origin;
-- The general assistant's hidden thread, and a group thread of the wrong kind.
insert into public.chat_conversations (id, kind, status, created_by, title)
values
  (
    '00000000-0000-0000-0000-0000000f0b01',
    'agent', 'active', '00000000-0000-0000-0000-0000000f0a01', null
  ),
  (
    '00000000-0000-0000-0000-0000000f0b02',
    'group', 'active', '00000000-0000-0000-0000-0000000f0a01', 'مجموعة'
  );

insert into public.chat_participants (conversation_id, user_id, role, status)
values (
  '00000000-0000-0000-0000-0000000f0b01',
  '00000000-0000-0000-0000-0000000f0a01',
  'owner', 'active'
);

-- ---------------------------------------------------------------------------
-- The scope shape and the thread rule
-- ---------------------------------------------------------------------------

select lives_ok(
  $$
    insert into public.composer_drafts (user_id, scope_key, conversation_id, body)
    values (
      '00000000-0000-0000-0000-0000000f0a01',
      'assistant:new',
      '00000000-0000-0000-0000-0000000f0b01',
      'سؤال'
    )
  $$,
  'an assistant draft may name the hidden thread its first file would mint'
);

select throws_ok(
  $$
    insert into public.composer_drafts (user_id, scope_key, conversation_id, body)
    values (
      '00000000-0000-0000-0000-0000000f0a01',
      'assistant:new',
      '00000000-0000-0000-0000-0000000f0b02',
      'سؤال'
    )
  $$,
  '22023', null,
  'an assistant draft refuses a thread that is not an agent thread'
);

select throws_ok(
  $$
    insert into public.composer_drafts (user_id, scope_key, conversation_id, body)
    values (
      '00000000-0000-0000-0000-0000000f0a01',
      'chat:00000000-0000-0000-0000-0000000f0b02',
      null,
      'سؤال'
    )
  $$,
  '23514', null,
  'a chat draft still has to name its conversation'
);

-- ---------------------------------------------------------------------------
-- A file on a specialist draft, in its own hidden thread
-- ---------------------------------------------------------------------------

insert into public.chat_conversations (id, kind, status, created_by, specialist_key)
values (
  '00000000-0000-0000-0000-0000000f0b03',
  'agent', 'active', '00000000-0000-0000-0000-0000000f0a01', 'dentist'
);

insert into public.chat_participants (conversation_id, user_id, role, status)
values (
  '00000000-0000-0000-0000-0000000f0b03',
  '00000000-0000-0000-0000-0000000f0a01',
  'owner', 'active'
);

insert into storage.objects (id, bucket_id, name, owner, metadata)
values (
  '00000000-0000-0000-0000-0000000f0c01',
  'chat-attachments',
  '00000000-0000-0000-0000-0000000f0b03/abc/note.pdf',
  '00000000-0000-0000-0000-0000000f0a01',
  '{"size": 10}'::jsonb
);

select throws_ok(
  $$
    insert into public.composer_drafts (user_id, scope_key, conversation_id, body, attachments)
    values (
      '00000000-0000-0000-0000-0000000f0a01',
      'assistant:lawyer',
      '00000000-0000-0000-0000-0000000f0b03',
      '',
      jsonb_build_array(jsonb_build_object(
        'storagePath', '00000000-0000-0000-0000-0000000f0b03/abc/note.pdf',
        'fileName', 'note.pdf',
        'mimeType', 'application/pdf',
        'byteSize', 10
      ))
    )
  $$,
  '22023', null,
  'an assistant draft refuses a thread of another specialist'
);

select lives_ok(
  $$
    insert into public.composer_drafts (user_id, scope_key, conversation_id, body, attachments)
    values (
      '00000000-0000-0000-0000-0000000f0a01',
      'assistant:dentist',
      '00000000-0000-0000-0000-0000000f0b03',
      '',
      jsonb_build_array(jsonb_build_object(
        'storagePath', '00000000-0000-0000-0000-0000000f0b03/abc/note.pdf',
        'fileName', 'note.pdf',
        'mimeType', 'application/pdf',
        'byteSize', 10
      ))
    )
  $$,
  'an assistant draft in its own specialist thread accepts files'
);

select is(
  (
    select attachments -> 0 ->> 'byteSize'
      from public.composer_drafts
     where user_id = '00000000-0000-0000-0000-0000000f0a01'
       and scope_key = 'assistant:dentist'
  ),
  '10',
  'the stored size is Storage''s, as on a message'
);

-- ---------------------------------------------------------------------------
-- The sweep keeps the thread while the draft lives, and removes it after
-- ---------------------------------------------------------------------------

select is(
  (
    select deleted
      from public.chat_thread_sweep_empty(now() + interval '1 hour', 100)
  ),
  0,
  'the empty-thread sweep keeps a thread a live draft names'
);

delete from public.composer_drafts
 where user_id = '00000000-0000-0000-0000-0000000f0a01'
   and scope_key = 'assistant:new';

select is(
  (
    select deleted
      from public.chat_thread_sweep_empty(now() + interval '1 hour', 100)
  ),
  1,
  'once the draft is gone the sweep removes the empty assistant thread'
);

delete from public.composer_drafts
 where user_id = '00000000-0000-0000-0000-0000000f0a01'
   and scope_key = 'assistant:dentist';

select is(
  (
    select deleted
      from public.chat_thread_sweep_empty(now() + interval '1 hour', 100)
  ),
  1,
  'the specialist thread is removed after its draft expires too'
);

-- ---------------------------------------------------------------------------
-- The RPC returns the columns its OUT parameters share a name with
-- ---------------------------------------------------------------------------

select set_config(
  'request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000f0a01')::text,
  true
);
set local role authenticated;

select is(
  (
    select body
      from public.save_chat_draft(
        'chat:00000000-0000-0000-0000-0000000f0b02',
        '00000000-0000-0000-0000-0000000f0b02',
        'مسودة',
        null
      )
  ),
  'مسودة',
  'save_chat_draft returns the words it saved without an ambiguous column'
);

select is(
  (
    select body
      from public.save_chat_draft(
        'chat:00000000-0000-0000-0000-0000000f0b02',
        '00000000-0000-0000-0000-0000000f0b02',
        'مسودة معدلة',
        '[]'::jsonb
      )
  ),
  'مسودة معدلة',
  'a second save updates the stored row and returns it'
);

reset role;

select * from finish();

rollback;
