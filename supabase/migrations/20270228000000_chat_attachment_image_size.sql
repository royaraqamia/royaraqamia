-- ============================================================
-- A picture's row can reserve its space before its bytes arrive (#2326)
--
-- A chat picture arrived with no shape of its own, so its row grew when the
-- bytes landed and the lines under it moved. The size is in the file's header,
-- and the upload is the one place that holds the bytes, so it records them
-- here. `ChatImage` then draws `<img width height>` and the browser reserves
-- the true ratio — a tall screenshot, a wide panorama and a square each keep
-- their own shape rather than being fitted to one guessed frame.
--
-- Both columns are nullable and written together: a row stored before this
-- migration, or a file whose header claims nothing (a GIF, a HEIC), keeps the
-- behaviour it had — the row grows when the bytes land.
--
-- Rollback:
--   alter table public.chat_attachments
--     drop column if exists width,
--     drop column if exists height;
-- ============================================================

alter table public.chat_attachments
  add column if not exists width integer,
  add column if not exists height integer;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chat_attachments_size_positive'
  ) then
    alter table public.chat_attachments
      add constraint chat_attachments_size_positive
      check (
        (width is null and height is null)
        or (width > 0 and height > 0)
      );
  end if;
end;
$$;
