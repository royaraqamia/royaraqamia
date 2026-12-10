-- The implementer and its watchdog get punctual triggers (ADR 0261).
--
-- ADR 0208 gave the five audits a pg_cron dispatch and left the Issue Implementer on
-- GitHub's `schedule` plus the health monitor's catch-up. GitHub's scheduler is
-- best-effort everywhere, and on this repository it is worse than that: the 12:45 slot
-- on 2026-12-09 produced no run at all, so the 2026-12-10 check read "no heartbeat on
-- record" and opened #2329 (runs are pruned after two days, ADR 0204, so the record
-- could not hold an older success either).
--
-- The watchdog meant to answer that is on the same trigger and every bit as droppable.
-- `issue-automation-health.yml` has one run in the whole two-day window the run list
-- still holds, and it missed its own 05:00 tick on the day #2329 was filed; `prune-runs`
-- shows the same shape, one run at 14:58 for a 02:20 slot.
--
-- So both get what the audits already had: a punctual pg_cron dispatch, with GitHub's
-- `schedule` left in place as the no-config backstop. A redundant trigger is cheap — the
-- implementer's `Daily guard` finds a successful run for the UTC day and skips, and the
-- health monitor is a read-only check — and neither dispatch spends a model token.
--
-- 12:45 is the implementer's own slot, inside ADR 0133's off-peak stretch
-- (10:00-01:00 UTC). The health monitor keeps its 05/11/17/23 ticks; 05:00 sits in the
-- 04:00-06:00 gap the same ADR opens.
--
-- Rollback:
--   delete from public.scheduled_job_expectation
--    where jobid in (select jobid from cron.job
--                     where jobname in ('dispatch-issue-implementer',
--                                       'dispatch-issue-automation-health'));
--   select cron.unschedule('dispatch-issue-implementer');
--   select cron.unschedule('dispatch-issue-automation-health');

select cron.schedule(
  'dispatch-issue-implementer',
  '45 12 * * *',
  $$select public.dispatch_github_workflow('issue-implementer.yml', 'main')$$
);

select cron.schedule(
  'dispatch-issue-automation-health',
  '0 5,11,17,23 * * *',
  $$select public.dispatch_github_workflow('issue-automation-health.yml', 'main')$$
);

-- A live pg_cron job with no expectation row is a `no_expectation` failure on
-- /api/cron/job-health (20261223), so both rows are planted here, by name: pg_cron
-- assigns the jobid and a migration cannot know it ahead of time. The watchdog is
-- declared at seven hours against its six-hour cadence, the same hour of slack the
-- daily jobs get.
insert into public.scheduled_job_expectation (jobid, expected_interval, owner)
select j.jobid, v.expected_interval, v.owner
  from cron.job j
  join (
    values
      ('dispatch-issue-implementer', interval '26 hours', 'platform'),
      ('dispatch-issue-automation-health', interval '7 hours', 'platform')
  ) as v(jobname, expected_interval, owner) on v.jobname = j.jobname
on conflict (jobid) do update
   set expected_interval = excluded.expected_interval,
       owner = excluded.owner;
