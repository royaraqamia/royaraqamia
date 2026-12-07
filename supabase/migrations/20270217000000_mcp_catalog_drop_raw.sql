-- ============================================================
-- The registry document is no longer stored (#2196), part 2
--
-- Measured 2026-12-07, before part 1: `mcp_catalog_server_raw` was 69 MB of a
-- 215 MB database, rewritten by every sync and read by one dialog. Part 1
-- (`20270214000000_mcp_catalog_picker_remotes.sql`) put the picker's answer in
-- `mcp_catalog_servers.remotes` and backfilled 56,593 of 56,595 rows from the
-- side table; the image whose sync and picker no longer touch it is now live.
-- Nothing references this table, so its 69 MB can be returned to the database.
--
-- This is deliberately a separate migration, applied after the publish rather
-- than on merge: until the deployed image changed, the 04:00 sync still wrote
-- the table and the admin picker still read it, so dropping it any earlier
-- would have broken both for the length of the deploy.
--
-- Why this file needs a human: it drops a table. The unattended apply gate is
-- meant to refuse that (docs/supabase.md), so a person reads this file and
-- applies it with `supabase db push`. `vacuum (full, analyze)` of
-- `mcp_catalog_servers` is a separate statement for the same reason as
-- `20261221000000_mcp_catalog_read_indices.sql`, and is run after the push.
--
-- Rollback:
--   recreate the side table with its registry_name primary key (references
--   mcp_catalog_servers on delete cascade) and its `raw` jsonb, with row level
--   security enabled and the service-role grant and policy, then copy each
--   row's `remotes` back under {'server': {'remotes': ...}}.
-- The rest of the document is not recoverable from here; the picker only ever
-- read the remotes list, which part 1 kept.
-- ============================================================

set statement_timeout = '10min';

drop table if exists public.mcp_catalog_server_raw;
