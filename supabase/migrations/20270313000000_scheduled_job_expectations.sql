-- ============================================================
-- Two scheduled jobs declare their health expectation
--
-- `scheduled_job_health` (#1744) asserts one expectation row per active
-- `cron.job` row. Two jobs fell outside it:
--
--   * `agent-turn-events-prune` was scheduled by 20270121000000 after the
--     expectation list was written, and the project has no row for it either —
--     the one live gap the pgTAP assertion found on the replayed stack;
--   * `visual-renders-wake` is scheduled by 20261128003415, whose expectation
--     insert is guarded by `to_regclass('public.scheduled_job_expectation')`
--     because the table is created later in the history. On the project the
--     table already existed, so the row landed; on a replay from empty it did
--     not.
--
-- Both rows go in here, idempotently: a replay ends with every active job
-- declaring an expectation, and the project gains the one it was missing.
--
-- Rollback: delete both rows from public.scheduled_job_expectation by jobid.
-- ============================================================

insert into public.scheduled_job_expectation (jobid, expected_interval, owner)
select j.jobid, v.expected_interval, v.owner
  from cron.job j
  join (
    values
      ('agent-turn-events-prune', interval '26 hours', 'platform'),
      ('visual-renders-wake', interval '5 minutes', 'platform')
  ) as v(jobname, expected_interval, owner) on v.jobname = j.jobname
on conflict (jobid) do update
   set expected_interval = excluded.expected_interval,
       owner = excluded.owner;
