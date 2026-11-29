import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

/**
 * #2036 / ADR-0235: there is no local Supabase stack in CI, so these assertions
 * read the migration the same way the durable-turn test reads its own. They pin
 * the issue's acceptance: a bounded snapshot with its clock, a delta between
 * two days, a 90-day sweep with an expectation, and the origin's half in the
 * same shape. The pgTAP file supplies the behavioural assertions.
 */
function flat(name: string): string {
  return readFileSync(resolve(process.cwd(), `supabase/migrations/${name}`), 'utf8')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

const QUERY = flat('20270130000000_db_query_samples.sql');
const ORIGIN = flat('20270131000000_origin_samples.sql');
const PGTAP = readFileSync(
  resolve(process.cwd(), 'supabase/tests/query_cost_samples_test.sql'),
  'utf8'
);

describe('the query cost snapshot (ADR-0235)', () => {
  it('stores three lenses per day with the clock that produced them', () => {
    expect(QUERY).toContain('create table if not exists public.db_query_samples');
    expect(QUERY).toContain("lens text not null check (lens in ('total', 'mean', 'busy'))");
    expect(QUERY).toContain('where calls > 100');
    expect(QUERY).toContain('stats_reset timestamptz not null');
    expect(QUERY).toContain('dealloc bigint not null');
    expect(QUERY).toContain('constraint db_query_samples_rank unique (day, lens, rank_no)');
    expect(QUERY).not.toContain('pg_stat_statements_reset()');
  });

  it('reads a delta between two days, not the cumulative row', () => {
    expect(QUERY).toContain('function public.db_query_cost_delta(');
    expect(QUERY).toContain('b.mean_exec_ms - a.mean_exec_ms');
    expect(QUERY).toContain('b.stats_reset <> a.stats_reset or b.dealloc > a.dealloc');
    expect(QUERY).toContain(
      'grant execute on function public.db_query_cost_delta(text, date, date) to service_role'
    );
  });

  it('sweeps 90 days under a declared health expectation', () => {
    expect(QUERY).toContain("interval '90 days'");
    expect(QUERY).toContain("cron.schedule( 'db-query-samples-snapshot', '35 3 * * *'");
    expect(QUERY).toContain('select public.run_db_query_samples_snapshot()');
    expect(QUERY).toContain("select j.jobid, interval '26 hours', 'observability'");
    expect(QUERY).toContain("where j.jobname = 'db-query-samples-snapshot'");
    expect(QUERY).toContain('grant select on public.db_query_samples to service_role');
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
  it('asserts retention, the delta and a visible reset', () => {
    expect(PGTAP).toContain('select plan(30)');
    expect(PGTAP).toContain('a query sample past 90 days is swept');
    expect(PGTAP).toContain('an origin sample past 90 days is swept');
    expect(PGTAP).toContain('a reset between two samples is reported');
    expect(PGTAP).toContain('a named shape reads mean ms on day A vs day B');
  });
});
