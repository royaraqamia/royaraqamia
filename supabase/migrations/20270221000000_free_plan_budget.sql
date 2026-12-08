-- Free-plan budget: stop spending the Disk IO budget on spilled sorts,
-- and keep the cron history to the window the health check actually reads.
--
-- Both statements are database settings, not schema: a revert is the same
-- statement with the old value, and no row changes shape.
--
-- * `work_mem` 2.1 MB is the small-compute default and smaller than the app's
--   ordinary sorts. Every one of them spills to a temp file — 618 GB of them
--   since July, which is what the Disk IO warning is about. 8 MB removes the
--   spill from the app's queries without putting a 1 GB instance at risk:
--   work_mem is per sort node, and the pool holds a few dozen sessions.
--   Existing pooled sessions keep the old value until they reconnect.
-- * `cron.job_run_details` kept 60 days. At roughly 2,900 rows a day from the
--   two every-minute jobs that is 17 MB the health read never looks past a day
--   of. Seven days keeps `scheduled_job_expectation` honest and the table small.
--   The health read only asks for the newest run per job, so a shorter window
--   cannot make a stale job look fresh.
--
-- The retention job's definition lives in 20261223000000_scheduled_job_health.sql;
-- this alters the job that migration scheduled rather than editing that file.

alter database postgres set work_mem = '8MB';

do $$
begin
  if exists (select 1 from cron.job where jobid = 32) then
    perform cron.alter_job(
      32,
      command := $c$delete from cron.job_run_details where start_time < now() - interval '7 days'$c$
    );
  end if;
end
$$;
