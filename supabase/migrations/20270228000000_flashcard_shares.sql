-- ============================================================
-- Sharing a deck by a link (ADR-0259 decision 7, phase 6)
--
-- A share link is a snapshot, not a collaboration. The row holds the deck's
-- content as it was when the link was made, under a random unguessable token;
-- the sender's later edits never reach it, and adding it copies the snapshot
-- into the receiver's own account or guest store.
--
-- Three properties the design keeps:
--
-- 1. **One row per deck.** `(user_id, deck_id)` is unique, so a member cannot
--    multiply snapshots by pressing share again: creating a new link rotates
--    the token of the same row. The number of rows is therefore bounded by the
--    deck ceiling the plan already enforces, and the snapshot can never be a
--    storage or scraping bypass. A revoke keeps the row as a tombstone with the
--    content wiped, so the old token is a 404 and holds nothing.
-- 2. **The snapshot is the public object, and only it.** The table is
--    owner-only under RLS with no grant to `anon`; the preview is
--    `deck_share_preview`, a security-definer function that takes the token and
--    returns a fixed projection (title, description, count, cards) and no
--    `user_id`. A token is 24 random bytes, base64url (32 characters), so it
--    cannot be guessed or enumerated.
-- 3. **Adding spends the receiver's ceilings.** `copy_deck_share` writes the
--    deck and every card in one transaction under the caller's identity, so the
--    create-time cap trigger refuses a copy that would pass the plan, and a
--    refusal rolls the whole copy back rather than leaving a prefix of a deck.
--
-- Rollback:
--   drop function if exists public.copy_deck_share(uuid, text);
--   drop function if exists public.deck_share_preview(text);
--   drop function if exists public.save_deck_share(uuid, uuid, text);
--   drop table if exists public.deck_shares;
-- ============================================================

create table if not exists public.deck_shares (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  -- The source deck. Deleting it removes the link with it; a link has no life
  -- of its own outside the product that made it.
  deck_id     uuid not null references public.flashcard_decks(id) on delete cascade,
  -- 24 random bytes, base64url: 32 characters, unguessable, URL-safe.
  token       text not null unique check (token ~ '^[A-Za-z0-9_-]{32}$'),
  title       text not null check (char_length(title) <= 200),
  description text not null default '' check (char_length(description) <= 2000),
  -- Basic and cloze cards as `[{kind, front, back}]`; scheduling is not copied,
  -- because a receiver starts their own.
  cards       jsonb not null default '[]'::jsonb check (jsonb_typeof(cards) = 'array'),
  card_count  integer not null default 0 check (card_count between 0 and 10000),
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz,
  constraint deck_shares_one_per_deck unique (user_id, deck_id)
);

-- The deck cascade and the owner's own reads both anchor here; `user_id` is the
-- prefix of the unique pair above.
create index if not exists idx_deck_shares_deck_id
  on public.deck_shares (deck_id);

alter table public.deck_shares enable row level security;

drop policy if exists "Users can view their own deck shares" on public.deck_shares;
create policy "Users can view their own deck shares"
  on public.deck_shares for select
  to authenticated
  using ( (select auth.uid()) = user_id );

drop policy if exists "Users can insert their own deck shares" on public.deck_shares;
create policy "Users can insert their own deck shares"
  on public.deck_shares for insert
  to authenticated
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can update their own deck shares" on public.deck_shares;
create policy "Users can update their own deck shares"
  on public.deck_shares for update
  to authenticated
  using ( (select auth.uid()) = user_id )
  with check ( (select auth.uid()) = user_id );

drop policy if exists "Users can delete their own deck shares" on public.deck_shares;
create policy "Users can delete their own deck shares"
  on public.deck_shares for delete
  to authenticated
  using ( (select auth.uid()) = user_id );

-- No grant to `anon`: the preview is the function below, which returns one fixed
-- projection and never the owner's id. `service_role` needs the grant even
-- though it bypasses RLS — privileges are separate from policies.
grant select, insert, update, delete on public.deck_shares to authenticated;
grant all on public.deck_shares to service_role;

comment on table public.deck_shares is
  'A deck''s content at share time under a random token (ADR-0259); one row per deck, owner-only.';

-- ------------------------------------------------------------
-- Creating (or rotating) the owner's link
-- ------------------------------------------------------------
--
-- The snapshot is read here, inside the write's transaction, from the caller's
-- own rows: the request carries the deck id and a minted token, never the
-- content. The token is minted in the route (24 random bytes), because
-- `gen_random_bytes` is not part of this project's search path, and the pattern
-- is repeated here so a malformed value cannot reach the row.
--
-- The upsert is the "one row per deck" rule: pressing share again rotates the
-- same row's token and refreshes the snapshot, so the previous link dies with
-- the rotation and no storage accumulates. Invoker, not definer: every read is
-- the caller's own row under RLS.
create or replace function public.save_deck_share(p_user_id uuid, p_deck_id uuid, p_token text)
returns jsonb
language plpgsql
security invoker
set search_path = 'public'
as $$
declare
  v_deck  public.flashcard_decks;
  v_cards jsonb := '[]'::jsonb;
  v_count integer := 0;
  v_share public.deck_shares;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_token !~ '^[A-Za-z0-9_-]{32}$' then
    raise exception 'bad token' using errcode = '22023';
  end if;

  select * into v_deck
    from public.flashcard_decks
   where id = p_deck_id
     and user_id = p_user_id
     and deleted_at is null;

  if v_deck.id is null then
    return null;
  end if;

  select coalesce(
           jsonb_agg(
             jsonb_build_object('kind', c.kind, 'front', c.front, 'back', c.back)
             order by c.created_at, c.id
           ),
           '[]'::jsonb
         ),
         count(*)::integer
    into v_cards, v_count
    from public.flashcards c
   where c.deck_id = p_deck_id
     and c.user_id = p_user_id
     and c.deleted_at is null;

  insert into public.deck_shares (user_id, deck_id, token, title, description, cards, card_count)
  values (p_user_id, p_deck_id, p_token, v_deck.title, v_deck.description, v_cards, v_count)
  on conflict (user_id, deck_id) do update
     set token       = excluded.token,
         title       = excluded.title,
         description = excluded.description,
         cards       = excluded.cards,
         card_count  = excluded.card_count,
         created_at  = now(),
         revoked_at  = null
  returning * into v_share;

  return jsonb_build_object('token', v_share.token, 'createdAt', v_share.created_at);
end;
$$;

comment on function public.save_deck_share(uuid, uuid, text) is
  'Snapshots one of the caller''s decks under a fresh token, one row per deck (ADR-0259).';

revoke all on function public.save_deck_share(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.save_deck_share(uuid, uuid, text) to authenticated, service_role;

-- ------------------------------------------------------------
-- The public preview: token in, fixed projection out
-- ------------------------------------------------------------
--
-- A security-definer function is the access control here, not a policy: RLS
-- cannot express "this row, because the caller already knows its token", and a
-- policy that admitted every unrevoked row would let `anon` list all shares.
-- The body is the one read, it never returns `user_id`, and the token is the
-- only key it accepts.
create or replace function public.deck_share_preview(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = 'public'
as $$
  select jsonb_build_object(
    'title', s.title,
    'description', s.description,
    'cardCount', s.card_count,
    'cards', s.cards,
    'createdAt', s.created_at
  )
  from public.deck_shares s
  where s.token = p_token
    and s.revoked_at is null
$$;

comment on function public.deck_share_preview(text) is
  'A revoked or unknown token answers null; the projection never carries the owner (ADR-0259).';

-- ------------------------------------------------------------
-- Adding a shared deck to the receiver's account
-- ------------------------------------------------------------
--
-- One transaction, so the deck and its cards land together or not at all. The
-- deck is the caller's (auth.uid()), and the create-time trigger on both tables
-- refuses a copy over the plan; a refusal aborts the statement and the deck with
-- it. The title is de-duplicated the same way an import is, because a second
-- copy of a link is a second deck, never a silent merge.
create or replace function public.copy_deck_share(p_user_id uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_share    public.deck_shares;
  v_deck_id  uuid := gen_random_uuid();
  v_base     text;
  v_title    text;
  v_suffix   integer := 1;
  v_cards    integer := 0;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_share
    from public.deck_shares
   where token = p_token
     and revoked_at is null;

  if v_share.id is null then
    return null;
  end if;

  v_base := left(coalesce(nullif(btrim(v_share.title), ''), 'مجموعة مستوردة'), 190);
  v_title := v_base;
  while exists (
    select 1
      from public.flashcard_decks
     where user_id = p_user_id
       and deleted_at is null
       and title = v_title
  ) loop
    v_suffix := v_suffix + 1;
    v_title := v_base || ' (' || v_suffix::text || ')';
  end loop;

  insert into public.flashcard_decks (id, user_id, client_id, title, description)
  values (
    v_deck_id,
    p_user_id,
    v_deck_id,
    v_title,
    left(coalesce(v_share.description, ''), 2000)
  );

  insert into public.flashcards (user_id, deck_id, kind, front, back)
  select p_user_id, v_deck_id, c.kind, c.front, c.back
    from jsonb_to_recordset(v_share.cards) as c(kind text, front text, back text);

  get diagnostics v_cards = row_count;

  return jsonb_build_object('deckId', v_deck_id, 'title', v_title, 'cards', v_cards);
end;
$$;

comment on function public.copy_deck_share(uuid, text) is
  'Copies one shared deck into the caller''s account in one transaction (ADR-0259); a revoked token answers null.';

revoke all on function public.deck_share_preview(text) from public, anon, authenticated;
grant execute on function public.deck_share_preview(text) to anon, authenticated, service_role;

revoke all on function public.copy_deck_share(uuid, text) from public, anon, authenticated;
grant execute on function public.copy_deck_share(uuid, text) to authenticated, service_role;
