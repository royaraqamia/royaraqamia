-- Retire the five specialised audits, the Issue Implementer, the health monitor and
-- their pg_cron dispatches (ADR 0305).
--
-- Their workflow files, audit runner, prompts and scripts are removed from the
-- repository and the workflows were disabled on GitHub. The pg_cron jobs would
-- otherwise keep calling the Actions `workflow_dispatch` API for workflows that no
-- longer exist. Remove each expectation row in the same file: the expectation is
-- keyed by the pg_cron jobid, which disappears with the job, so the id has to be
-- read first or the row becomes a permanently missing-job alert on
-- /api/cron/job-health.
--
-- The deterministic `perf-weight-audit.yml` and the interactive `opencode.yml` stay;
-- their clocks are not touched. PR Landing had no pg_cron job (only GitHub's
-- schedule), so nothing is unscheduled for it here.
--
-- Rollback: restore the workflow files, prompts and actions, recreate the jobs with
-- cron.schedule (or re-run 20261215000000_dispatch_audit_workflows.sql and
-- 20270301000000_dispatch_the_implementer_and_its_watchdog.sql), and re-seed the
-- expectation rows for the new jobids, owner 'platform'.

do $do$
declare
  v_jobid bigint;
  v_name text;
begin
  foreach v_name in array array[
    'dispatch-audit-performance',
    'dispatch-audit-security',
    'dispatch-audit-ui-ux',
    'dispatch-audit-scalability',
    'dispatch-audit-maintainability',
    'dispatch-issue-implementer',
    'dispatch-issue-automation-health'
  ]
  loop
    select jobid
      into v_jobid
      from cron.job
     where jobname = v_name;

    if v_jobid is not null then
      delete from public.scheduled_job_expectation where jobid = v_jobid;
      perform cron.unschedule(v_name);
    end if;
  end loop;
end;
$do$;
