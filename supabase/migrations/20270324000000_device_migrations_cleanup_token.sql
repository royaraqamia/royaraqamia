-- ============================================================
-- The device cleanup proof for device_migrations (#2571)
--
-- A migration id is a pull capability for one payload, not a cleanup
-- capability for whatever browser visits the old origin. The upload now issues
-- a separate random cleanup token once, the device keeps it beside the id, and
-- the row stores only its SHA-256 hash. Every confirmation — guest or member —
-- must present the token before it can answer `consumed: true` or be marked
-- confirmed.
--
-- Existing rows are left alone: rows uploaded before this column existed carry
-- no hash and therefore never confirm, so their old-origin copy stays the
-- rollback's safety net until the thirty-day sweep removes the row.
--
-- Rollback:
--   alter table public.device_migrations drop column if exists cleanup_token_hash;
-- ============================================================

alter table public.device_migrations
  add column if not exists cleanup_token_hash text;

comment on column public.device_migrations.cleanup_token_hash is
  'SHA-256 hex of the device-held cleanup token returned once at upload (#2571). Null on rows uploaded before the cleanup proof existed.';
