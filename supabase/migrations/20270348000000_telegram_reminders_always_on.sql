-- ============================================================
-- Telegram reminders are always on for a linked chat (ADR 0308).
--
-- A linked member's chat always receives reminders and scheduled results:
-- there is no per-member delivery toggle any more. Dropping the column
-- removes the only place an "off" choice could be stored, so existing
-- rows need no backfill and no account stays opted out.
--
-- Dropping the column is destructive for the stored preference; a human
-- applies this migration after reviewing the pull request (docs/supabase.md).
--
-- Rollback (re-create the column with its original default; existing links
-- keep delivery on):
--   alter table public.telegram_links
--     add column if not exists deliver_reminders boolean not null default true;
-- ============================================================

alter table public.telegram_links drop column if exists deliver_reminders;
