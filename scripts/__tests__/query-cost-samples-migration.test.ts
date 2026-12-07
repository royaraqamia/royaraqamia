import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * #2036 / ADR-0235, rewritten by #2192: there is no local Supabase stack in CI,
 * so these assertions read the migration the same way the durable-turn test
 * reads its own. They pin the series' shape: counters per shape and role with
 * the clock once per day, a reader that ranks the window and reports a first
 * appearance, a 90-day sweep, and the origin's half in the same shape. The
 * pgTAP file supplies the behavioural assertions.
 */
function flat(name: string): string {
  return readFileSync(resolve(process.cwd(), `supabase/migrations/${name}`), 'utf8')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

const SERIES = flat('20270216000000_query_cost_series.sql');
const LEGACY = flat('20270130000000_db_query_samples.sql');
const ORIGIN = flat('20270131000000_origin_samples.sql');
const PGTAP = readFileSync(
  resolve(process.cwd(), 'supabase/tests/query_cost_samples_test.sql'),
  'utf8'
);

describe('the query cost series (#2192, ADR-0235)', () => {
  it('stores counters per shape and role, with the clock once per day', () => {
    expect(SERIES).toContain('create table if not exists public.db_query_counters');
    expect(SERIES).toContain('primary key (day, queryid, role_name)');
    expect(SERIES).toContain('create table if not exists public.db_query_shapes');
    expect(SERIES).toContain('create table if not exists public.db_query_snapshot_days');
    expect(SERIES).toContain('stats_reset timestamptz not null');
    expect(SERIES).toContain('dealloc bigint not null');
    expect(SERIES).toContain('shared_blks_read bigint not null');
    expect(SERIES).toContain('wal_bytes numeric not null');
    expect(SERIES).not.toContain('pg_stat_statements_reset()');
  });

  it('ranks the window instead of the lifetime totals', () => {
    expect(SERIES).toContain('over (order by f.window_total desc');
    expect(SERIES).toContain('window_total / nullif(f.window_calls, 0)');
    expect(SERIES).toContain('f.window_calls > 100');
    expect(SERIES).not.toContain('order by total_exec_time desc');
    expect(SERIES).not.toContain('where rank_no <= 20');
  });

  it('reports a shape that is new on day B instead of dropping it', () => {
    expect(SERIES).toContain('left join a on a.queryid = b.queryid');
    expect(SERIES).toContain('(o.queryid is null) as is_new');
    expect(SERIES).toContain('when l.is_new then null');
    expect(SERIES).toContain('l.rank_no <= 20');
  });

  it('keeps the member-facing lens apart from the platform', () => {
    expect(SERIES).toContain("c.role_name in ('anon', 'authenticated', 'service_role')");
    expect(SERIES).toContain("'app'");
  });

  it('freezes the retired lens table rather than rewriting it', () => {
    expect(SERIES).toContain('comment on table public.db_query_samples is');
    expect(SERIES).toContain('retired lens snapshot');
    expect(LEGACY).toContain('create table if not exists public.db_query_samples');
  });

  it('sweeps 90 days under the existing health expectation', () => {
    expect(SERIES).toContain("interval '90 days'");
    expect(SERIES).toContain('delete from public.db_query_snapshot_days');
    expect(SERIES).toContain('grant select on public.db_query_counters to service_role');
    expect(LEGACY).toContain("cron.schedule( 'db-query-samples-snapshot', '35 3 * * *'");
  });
});

describe('the origin half (ADR-0235, ADR-0226)', () => {
  it('stores rate, latency and memory per window, service-role only', () => {
    expect(ORIGIN).toContain('create table if not exists public.origin_samples');
    expect(ORIGIN).toContain('window_seconds integer not null check (window_seconds > 0)');
    expect(ORIGIN).toContain('hour integer not null default extract(hour from');
    expect(ORIGIN).toContain('unique (day, window_seconds, hour)');
    expect(ORIGIN).toContain('p95_ms numeric(10, 1) not null');
    expect(ORIGIN).toContain('memory_mb integer check (memory_mb >= 0)');
    expect(ORIGIN).toContain('grant select, insert on public.origin_samples to service_role');
    expect(ORIGIN).toContain('alter table public.origin_samples enable row level security');
  });

  it('shares the 90-day window and the health fleet', () => {
    expect(ORIGIN).toContain("interval '90 days'");
    expect(ORIGIN).toContain("cron.schedule( 'origin-samples-sweep', '45 3 * * *'");
    expect(ORIGIN).toContain("where j.jobname = 'origin-samples-sweep'");
  });
});

describe('the pgTAP contract', () => {
  it('asserts the window, the new shape and the four lenses', () => {
    expect(PGTAP).toContain('select plan(35)');
    expect(PGTAP).toContain('a shape absent yesterday is reported as new, not dropped');
    expect(PGTAP).toContain('a shape that did not run holds no slot');
    expect(PGTAP).toContain('the total lens is twenty shapes, whatever the day holds');
    expect(PGTAP).toContain('the app lens keeps platform plumbing out');
  });
});
