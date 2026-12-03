-- Retire the Product Audit (ADR-0208 amendment).
--
-- Its workflow and prompt are gone, so the punctual pg_cron dispatch would only
-- start a workflow that no longer exists. Unschedule the job and remove its
-- health expectation in the same file: the expectation is keyed by the pg_cron
-- jobid, which disappears with the job, so the id has to be read first or the
-- row becomes a permanently missing-job alert.
--
-- Rollback: restore .github/workflows/audit-product.yml and its prompt, then
-- select cron.schedule('dispatch-audit-product', '10 15 * * *',
--   $$select public.dispatch_github_workflow('audit-product.yml', 'main')$$);
-- and re-seed the expectation row for the new jobid, owner 'platform', interval
-- 26 hours.

do $do$
declare
  v_jobid bigint;
begin
  select jobid
    into v_jobid
    from cron.job
   where jobname = 'dispatch-audit-product';

  if v_jobid is not null then
    delete from public.scheduled_job_expectation where jobid = v_jobid;
    perform cron.unschedule('dispatch-audit-product');
  end if;
end;
$do$;
