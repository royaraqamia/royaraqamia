-- ============================================================
-- The agent console's kill switch (#1450, ADR-0184 decision 7)
--
-- ADR-0184 gives the operator one stop for every scheduled run in the
-- deployment. Until now that stop lived only in `AGENT_TASKS_DISABLED`, which
-- needs a redeploy to change. This row is the same stop, read by the runner at
-- the start of each sweep, so the Admin Console can set it without touching a
-- member's task row (the console has no write into a member's data).
--
-- `app_settings` is config-only: anon and authenticated already have every
-- privilege revoked on it, and a new column inherits that. Only a service-role
-- repository, behind the Admin adapter, writes this value.
--
-- Rollback:
--   alter table public.app_settings drop column if exists agent_runs_paused;
-- ============================================================

alter table public.app_settings
  add column if not exists agent_runs_paused boolean not null default false;

comment on column public.app_settings.agent_runs_paused is
  'Operator stop for every scheduled run in the deployment. The runner reads it before claiming a task; the Admin Console is the only surface that writes it.';
