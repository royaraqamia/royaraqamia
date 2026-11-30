-- The operator's run switch is a config row, not a member's task (#1450,
-- ADR-0184 decision 7). Run with `supabase test db` against the local stack -
-- see README.md. The file rolls back.

begin;

create extension if not exists pgtap;

select plan(3);

select has_column(
  'public', 'app_settings', 'agent_runs_paused',
  'the deployment-wide run stop is stored on the config row'
);

select is(
  (
    select column_default
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'app_settings'
       and column_name = 'agent_runs_paused'
  ),
  'false',
  'runs start when nobody has stopped them'
);

select is(
  has_column_privilege('authenticated', 'public.app_settings', 'agent_runs_paused', 'UPDATE'),
  false,
  'a signed-in member cannot reach the operator switch'
);

rollback;
