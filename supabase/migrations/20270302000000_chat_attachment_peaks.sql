-- ============================================================
-- A clip's shape travels with the row
--
-- The bubble could only draw a waveform after the file had been fetched and
-- decoded, so a member saw a flat line until the first play. The sender already
-- has the bytes: it computes the bars once and stores them here, and every
-- reader — the bubble, the floating bar, another device — draws the same shape
-- without touching the audio. Nullable on purpose: a row stored before this
-- migration, or a clip too long to decode at send time, keeps the old lazy path.
--
-- Rollback:
--   alter table public.chat_attachments drop column if exists peaks;
-- ============================================================

alter table public.chat_attachments
  add column if not exists peaks smallint[];

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chat_attachments_peaks_shape'
  ) then
    alter table public.chat_attachments
      add constraint chat_attachments_peaks_shape
      check (
        peaks is null
        or (
          array_length(peaks, 1) between 1 and 64
          and 0 <= all (peaks)
          and 100 >= all (peaks)
        )
      );
  end if;
end;
$$;
