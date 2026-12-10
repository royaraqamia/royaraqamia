-- ============================================================
-- A message page sends only the columns its rows draw (#2324)
--
-- The payload half of #2264. `findMessages` / `findMessagesByIds` used to
-- select every column, including `visual_svg` — a full SVG document per
-- assistant row that drew a chart, parsed into a VisualSpec for rows that
-- mostly never draw it. The page now reads the marker and the drawing's box,
-- and the row asks for the SVG only when it is about to be seen.
--
-- PostgREST cannot project `visual_svg is not null`, so the marker is a
-- generated column. The two integers are written from the sanitized SVG's root
-- `width`/`height` (or `viewBox`) on insert, which is what lets a row reserve
-- its space before the SVG arrives and keep the thread from moving when it
-- lands. Both are nullable: only the assistant's rows carry a drawing, and an
-- SVG that declares no box claims none.
--
-- Rollback:
--   alter table public.chat_messages
--     drop column if exists has_visual,
--     drop column if exists visual_width,
--     drop column if exists visual_height;
-- ============================================================

alter table public.chat_messages
  add column if not exists has_visual boolean
    generated always as (visual_svg is not null) stored;

alter table public.chat_messages
  add column if not exists visual_width integer,
  add column if not exists visual_height integer;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chat_messages_visual_size_positive'
  ) then
    alter table public.chat_messages
      add constraint chat_messages_visual_size_positive
      check (
        (visual_width is null and visual_height is null)
        or (visual_width > 0 and visual_height > 0)
      );
  end if;
end;
$$;
