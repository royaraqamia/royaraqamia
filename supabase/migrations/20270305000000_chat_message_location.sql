-- ============================================================
-- A message may carry the point its sender shared (ADR-0258)
--
-- The column holds the descriptor the card draws: the coordinates the device
-- reported, the radius it claimed, and the place name the server resolved. The
-- map image is not stored: it is drawn on demand by our own route, with the
-- mapping provider's key kept on the server, so a deleted line takes its map
-- with it and no provider URL ever reaches a browser.
--
-- Nullable and unindexed on purpose, like `media`: only the sender's own rows
-- carry it, and every read of it is already bounded by the message's own RLS.
--
-- Rollback:
--   alter table public.chat_messages drop column if exists location;
-- ============================================================

alter table public.chat_messages
  add column if not exists location jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chat_messages_location_object'
  ) then
    alter table public.chat_messages
      add constraint chat_messages_location_object
      check (location is null or jsonb_typeof(location) = 'object');
  end if;
end;
$$;
