-- ============================================================
-- بطاقات الاستذكار: the foundation (ADR-0259)
--
-- The product's four halves, none of which draws a screen yet:
--
-- 1. **User-owned decks and flashcards.** Nothing is seeded: a deck is a
--    member's own grouping, a flashcard is one reviewable unit, and both are
--    soft-deleted so a delete syncs as a tombstone the way every other owned
--    product does (ADR-0027, ADR-0092). No content row exists for a deck that
--    nobody created.
-- 2. **A review log.** FSRS is only worth its log: one append-only row per
--    grade, which is what later per-member parameter optimisation, the export
--    and the statistics read. It is not a capped item, but it is owner-only.
-- 3. **Two standing caps.** `flashcard_decks` and `flashcards` join
--    `plan_limits`, including the visitor ceiling, and the create-time trigger
--    that guards every other owned item refuses the row over the ceiling
--    (ADR-0075). The numbers are a ceiling, never a monthly rate: a rate is
--    bypassed by an import, and `.apkg` import is a first-class path.
-- 4. **One label rename.** The news quota was «بطاقات أخبار في الصفحة»; the
--    word بطاقات now names a product, so it becomes «عدد الأخبار في الصفحة».
--
-- Rollback:
--   drop trigger if exists enforce_plan_cap on public.flashcards;
--   drop trigger if exists enforce_plan_cap on public.flashcard_decks;
--   drop table if exists public.flashcard_reviews;
--   drop table if exists public.flashcards;
--   drop table if exists public.flashcard_decks;
--   delete from public.plan_limits where key in ('flashcard_decks', 'flashcards');
--   update public.plan_quotas set label_ar = 'بطاقات أخبار في الصفحة'
--    where key = 'news.story.cards';
--   -- and restore private.owned_item_count from 20270205000000
-- ============================================================

-- ------------------------------------------------------------
-- Decks: one grouping a member owns
-- ------------------------------------------------------------

create table if not exists public.flashcard_decks (
  -- The device mints this (UUIDv7) and it is the row's identity on both sides,
  -- so a replayed write is an upsert rather than a second deck. The default is
  -- for rows written outside the API.
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users(id) on delete cascade,
  -- Records the last writer (ADR-0029); the identity above is already the
  -- client-minted one, so this is traceability rather than a second key.
  client_id         uuid,
  title             text not null default '' check (char_length(title) <= 200),
  description       text not null default '' check (char_length(description) <= 2000),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  server_updated_at timestamptz not null default now()
);

-- The sync pull pages on the clamped cursor; the list reads the latest edit.
create index if not exists idx_flashcard_decks_server_updated_at
  on public.flashcard_decks (user_id, server_updated_at);
create index if not exists idx_flashcard_decks_updated_at
  on public.flashcard_decks (user_id, updated_at desc)
  where deleted_at is null;

-- The composite foreign key below needs the pair to be a key. `id` alone is
-- already unique; this names the owner in the reference so a card can never
-- point at another member's deck.
alter table public.flashcard_decks
  add constraint flashcard_decks_id_user_key unique (id, user_id);

alter table public.flashcard_decks enable row level security;

drop policy if exists "Users can view their own flashcard decks" on public.flashcard_decks;
create policy "Users can view their own flashcard decks"
  on public.flashcard_decks for select
  to authenticated
  using ( (select auth.uid()) = user_id );

drop policy if exists "Users can insert their own flashcard decks" on public.flashcard_decks;
create policy "Users can insert their own flashcard decks"
  on public.flashcard_decks for insert
  to authenticated
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can update their own flashcard decks" on public.flashcard_decks;
create policy "Users can update their own flashcard decks"
  on public.flashcard_decks for update
  to authenticated
  using ( (select auth.uid()) = user_id )
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can delete their own flashcard decks" on public.flashcard_decks;
create policy "Users can delete their own flashcard decks"
  on public.flashcard_decks for delete
  to authenticated
  using ( (select auth.uid()) = user_id );

grant select, insert, update, delete on public.flashcard_decks to authenticated;

create or replace trigger trg_flashcard_decks_server_updated_at
  before insert or update on public.flashcard_decks
  for each row execute function public.touch_server_updated_at();

comment on table public.flashcard_decks is
  'A member''s own deck (ADR-0259): client-minted id, tombstones, LWW on updated_at.';

-- ------------------------------------------------------------
-- Flashcards: one reviewable unit, with its scheduling state
-- ------------------------------------------------------------

create table if not exists public.flashcards (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users(id) on delete cascade,
  -- The owner travels in the reference, so the database itself refuses a card
  -- filed under a deck that belongs to someone else.
  deck_id           uuid not null,
  client_id         uuid,
  -- `basic` is a front and a back; `cloze` holds {{c1::...}} markers in `front`
  -- and may keep an explanation in `back` (ADR-0259).
  kind              text not null default 'basic' check (kind in ('basic', 'cloze')),
  front             text not null default '' check (char_length(front) <= 10000),
  back              text not null default '' check (char_length(back) <= 10000),
  -- FSRS state. `new` has never been reviewed; the three graded states follow
  -- the algorithm. Stability is in days, difficulty on the algorithm's own
  -- 1..10 scale; both stay null until the first grade.
  state             text not null default 'new'
                      check (state in ('new', 'learning', 'review', 'relearning')),
  due_at            timestamptz,
  stability         double precision check (stability is null or stability >= 0),
  difficulty        double precision check (difficulty is null or difficulty >= 0),
  reps              integer not null default 0 check (reps >= 0),
  lapses            integer not null default 0 check (lapses >= 0),
  last_reviewed_at  timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  server_updated_at timestamptz not null default now(),
  constraint flashcards_deck_owner_fkey
    foreign key (deck_id, user_id)
    references public.flashcard_decks (id, user_id) on delete cascade
);

-- The review queue: a member's due cards, soonest first. The partial predicate
-- is the queue itself, so an empty deck costs no scan.
create index if not exists idx_flashcards_due
  on public.flashcards (user_id, due_at)
  where deleted_at is null and due_at is not null;
-- The sync pull and the deck page.
create index if not exists idx_flashcards_server_updated_at
  on public.flashcards (user_id, server_updated_at);
create index if not exists idx_flashcards_deck
  on public.flashcards (deck_id, updated_at desc)
  where deleted_at is null;

-- The review log references the card by (id, user_id) too.
alter table public.flashcards
  add constraint flashcards_id_user_key unique (id, user_id);

alter table public.flashcards enable row level security;

drop policy if exists "Users can view their own flashcards" on public.flashcards;
create policy "Users can view their own flashcards"
  on public.flashcards for select
  to authenticated
  using ( (select auth.uid()) = user_id );

drop policy if exists "Users can insert their own flashcards" on public.flashcards;
create policy "Users can insert their own flashcards"
  on public.flashcards for insert
  to authenticated
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can update their own flashcards" on public.flashcards;
create policy "Users can update their own flashcards"
  on public.flashcards for update
  to authenticated
  using ( (select auth.uid()) = user_id )
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can delete their own flashcards" on public.flashcards;
create policy "Users can delete their own flashcards"
  on public.flashcards for delete
  to authenticated
  using ( (select auth.uid()) = user_id );

grant select, insert, update, delete on public.flashcards to authenticated;

create or replace trigger trg_flashcards_server_updated_at
  before insert or update on public.flashcards
  for each row execute function public.touch_server_updated_at();

comment on table public.flashcards is
  'One reviewable card with its FSRS state (ADR-0259); client-minted, tombstoned, owner-only.';

-- ------------------------------------------------------------
-- The review log: append-only, the scheduler's evidence
-- ------------------------------------------------------------

create table if not exists public.flashcard_reviews (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  card_id        uuid not null,
  -- The device mints this id, so a replayed grade is the same row (ADR-0029).
  client_id      uuid,
  -- 1 Again, 2 Hard, 3 Good, 4 Easy: the four grades FSRS reads.
  rating         smallint not null check (rating between 1 and 4),
  state_before   text not null
                   check (state_before in ('new', 'learning', 'review', 'relearning')),
  state_after    text not null
                   check (state_after in ('new', 'learning', 'review', 'relearning')),
  elapsed_days   integer not null default 0 check (elapsed_days >= 0),
  scheduled_days integer not null default 0 check (scheduled_days >= 0),
  stability      double precision,
  difficulty     double precision,
  reviewed_at    timestamptz not null default now(),
  constraint flashcard_reviews_card_owner_fkey
    foreign key (card_id, user_id)
    references public.flashcards (id, user_id) on delete cascade
);

create index if not exists idx_flashcard_reviews_card
  on public.flashcard_reviews (card_id, reviewed_at);
create index if not exists idx_flashcard_reviews_user
  on public.flashcard_reviews (user_id, reviewed_at desc);

alter table public.flashcard_reviews enable row level security;

drop policy if exists "Users can view their own flashcard reviews" on public.flashcard_reviews;
create policy "Users can view their own flashcard reviews"
  on public.flashcard_reviews for select
  to authenticated
  using ( (select auth.uid()) = user_id );

drop policy if exists "Users can insert their own flashcard reviews" on public.flashcard_reviews;
create policy "Users can insert their own flashcard reviews"
  on public.flashcard_reviews for insert
  to authenticated
  with check ( (select auth.uid()) = user_id );

-- Append-only: a grade is evidence, not an editable row. A hard delete of the
-- card cascades it; there is no update path.
grant select, insert on public.flashcard_reviews to authenticated;

comment on table public.flashcard_reviews is
  'One graded review, append-only (ADR-0259): the FSRS optimisation and .apkg history read this.';

-- ------------------------------------------------------------
-- The standing caps
-- ------------------------------------------------------------

-- A ceiling, not a rate. Guest 1 deck and 5 cards; Free 5 and 100; Pro 50 and
-- 10,000. The card ceiling is deliberately ten times the deck ceiling's spread:
-- five decks of twenty cards is a real starter deck, and ten thousand is an
-- Anki-sized collection.
insert into public.plan_limits (key, label_ar, visitor_cap, free_cap, pro_cap, sort_order)
values
  ('flashcard_decks', 'مجموعات الاستذكار', 1, 5, 50, 150),
  ('flashcards', 'بطاقات الاستذكار', 5, 100, 10000, 160)
on conflict (key) do update
   set label_ar = excluded.label_ar,
       visitor_cap = excluded.visitor_cap,
       free_cap = excluded.free_cap,
       pro_cap = excluded.pro_cap,
       sort_order = excluded.sort_order,
       updated_at = now();

-- `private.owned_item_count` is one switch over every capped item, so a new
-- key means replacing the whole function: a key with no branch raises 22023 in
-- get_owned_item_states and fails the plan page for every account. This is the
-- 20270205000000 body plus the two flashcard cases.
create or replace function private.owned_item_count(p_user_id uuid, p_item text)
returns integer
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_count integer;
begin
  case p_item
    when 'habits' then
      select count(*)::integer into v_count
        from public.habits
       where user_id = p_user_id and deleted_at is null;
    when 'expenses' then
      select count(*)::integer into v_count
        from public.expenses
       where user_id = p_user_id and deleted_at is null;
    when 'expense_categories' then
      select count(*)::integer into v_count
        from public.categories
       where user_id = p_user_id and deleted_at is null;
    when 'budgets' then
      select count(*)::integer into v_count
        from public.budgets
       where user_id = p_user_id and deleted_at is null;
    when 'short_links' then
      select count(*)::integer into v_count
        from public.short_links
       where user_id = p_user_id and deleted_at is null;
    when 'community_drafts' then
      select count(*)::integer into v_count
        from public.posts
       where author_id = p_user_id
         and deleted_at is null
         and status in ('draft', 'scheduled');
    when 'community_published' then
      select count(*)::integer into v_count
        from public.posts
       where author_id = p_user_id and deleted_at is null and status = 'published';
    when 'community_tags' then
      select count(*)::integer into v_count
        from public.community_tags
       where user_id = p_user_id;
    when 'community_categories' then
      select count(*)::integer into v_count
        from public.community_categories
       where user_id = p_user_id;
    when 'quran_bookmarks' then
      select count(*)::integer into v_count
        from public.quran_bookmarks
       where user_id = p_user_id and deleted_at is null;
    when 'notes' then
      select count(*)::integer into v_count
        from public.notes
       where user_id = p_user_id and deleted_at is null;
    when 'mcp_inbound_apps' then
      -- One grant may hold an access and a refresh row for the same app, so the
      -- inbound half counts the app, not the token.
      select count(distinct t.client_id)::integer into v_count
        from public.mcp_oauth_tokens t
       where t.user_id = p_user_id
         and t.revoked_at is null
         and t.expires_at > now();
    when 'mcp_outbound_apps' then
      select count(*)::integer into v_count
        from public.mcp_connections c
       where c.user_id = p_user_id and c.status <> 'revoked';
    when 'mcp_connected_apps' then
      -- Compatibility branch: the old combined pool is no longer capped.
      select count(distinct t.client_id)::integer into v_count
        from public.mcp_oauth_tokens t
       where t.user_id = p_user_id
         and t.revoked_at is null
         and t.expires_at > now();
      select v_count + coalesce(count(*), 0)::integer into v_count
        from public.mcp_connections c
       where c.user_id = p_user_id
         and c.status <> 'revoked';
    when 'chat_groups' then
      select count(*)::integer into v_count
        from public.chat_conversations c
       where c.created_by = p_user_id
         and c.kind = 'group'
         and not exists (
           select 1
             from public.chat_participants p
            where p.conversation_id = c.id
              and p.user_id = p_user_id
              and p.status = 'left'
         );
    when 'memories' then
      select count(*)::integer into v_count
        from public.agent_memories
       where user_id = p_user_id and deleted_at is null;
    when 'chat_assistant_threads' then
      select count(*)::integer into v_count
        from public.chat_conversations c
       where c.created_by = p_user_id
         and c.kind = 'agent'
         and c.specialist_key is not null
         and c.archived_at is null;
    when 'flashcard_decks' then
      select count(*)::integer into v_count
        from public.flashcard_decks
       where user_id = p_user_id and deleted_at is null;
    when 'flashcards' then
      select count(*)::integer into v_count
        from public.flashcards
       where user_id = p_user_id and deleted_at is null;
    else
      raise exception 'unknown owned item: %', p_item using errcode = '22023';
  end case;

  return v_count;
end;
$$;

revoke all on function private.owned_item_count(uuid, text) from public, anon, authenticated;

-- The shared trigger reads tg_argv[0] as the item key and tg_argv[1] as the
-- owner column; the flashcard tables need only their own triggers.
drop trigger if exists enforce_plan_cap on public.flashcard_decks;
create trigger enforce_plan_cap
  before insert or update on public.flashcard_decks
  for each row execute function private.enforce_owned_item_cap('flashcard_decks', 'user_id');

drop trigger if exists enforce_plan_cap on public.flashcards;
create trigger enforce_plan_cap
  before insert or update on public.flashcards
  for each row execute function private.enforce_owned_item_cap('flashcards', 'user_id');

-- ------------------------------------------------------------
-- One word, one product
-- ------------------------------------------------------------

update public.plan_quotas
   set label_ar = 'عدد الأخبار في الصفحة',
       updated_at = now()
 where key = 'news.story.cards';
