-- ============================================================
-- One calendar choice for the whole account
--
-- Dates are Hijri across the site and the app today, with a handful of
-- Gregorian exceptions. The setting lives on `user_settings`: the table is
-- already one row per member, RLS-guarded and owned by the member, so a
-- choice made on the web is the choice the app reads from `/api/me` too.
--
-- The default is the behavior that ships today. A member who never touches
-- the switch sees exactly what they saw before; there is no backfill.
--
-- Rollback:
--   alter table public.user_settings drop column if exists date_calendar;
-- ============================================================

alter table public.user_settings
  add column if not exists date_calendar text not null default 'hijri'
    check (date_calendar in ('hijri', 'gregorian'));

comment on column public.user_settings.date_calendar is
  'The calendar the member reads everywhere: Hijri (Umm al-Qura) or Gregorian. Stored on user_settings so the web and the app resolve the same choice from /api/me.';
