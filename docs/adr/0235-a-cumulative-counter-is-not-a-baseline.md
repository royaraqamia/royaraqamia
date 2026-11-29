# A cumulative counter is not a baseline

Issue #2036 found that `pg_stat_statements` had not been reset for 134 days and
had nobody snapshotting it. Its top-by-total-time list mixed a query that no
longer exists in the tree with a catalogue read whose index is newer than the
statistic and with one-off DDL from a remote session. Reading a mean from it
answers "what happened since July", not "what happens at 10x". The browser half
already had an answer in `perf_samples` (ADR-0228); the origin half only had a
workflow summary (ADR-0226).

## Decision

1. **Snapshot, never reset.** `snapshot_db_query_samples()` runs nightly at
   03:35 UTC and writes the top 20 query shapes for three lenses — total time,
   mean time, and mean time where `calls > 100` — into `public.db_query_samples`.
   `pg_stat_statements_reset()` stays untouched. An idempotent `(day, lens,
rank_no)` key makes a second run in the same day an update, not a second
   batch.
2. **The clock travels with the sample.** `stats_reset` and `dealloc` from
   `pg_stat_statements_info` are not null on any row.
   `db_query_cost_delta(shape, day A, day B)` returns the two means, their
   difference, both clocks and `reset_between`, so a reset or an eviction is a
   visible condition rather than a silently broken comparison.
3. **Ninety days, bounded and declared.** `sweep_db_query_samples()` and
   `sweep_origin_samples()` delete in 5,000-row batches at 03:35 and 03:45 UTC.
   Both jobs carry a `scheduled_job_expectation` row, so `/api/cron/job-health`
   fails when either stops. Client roles hold no grant on either table.
4. **The origin is a sibling, not a fourth kind.** `origin_samples` holds one
   request-rate, latency and memory row per `metrics.sh` window, written by
   `origin-metrics.yml` with the service role. It shares the day key, the
   90-day window and the reader with `db_query_samples`; `perf_samples` keeps
   its own 60-day window for per-beacon client marks.
5. **One reader for both.** `npm run perf:cost` prints the day A vs day B delta
   above the origin samples, and `GET /api/perf/cost` serves the same report to
   a dashboard behind `CRON_SECRET`. A number quoted from a cumulative counter
   or a workflow summary is now a diagnosis, not a record.

## Why not the alternatives

- **Reset before measuring.** It destroys the only history on a database nobody
  is benchmarking, and it makes the opposite question ("was it always this
  slow?") unanswerable.
- **Trust `mean_exec_time` as it stands.** Today that ranks a deleted query as
  the fourth-heaviest read and a superseded index path at 3.1 seconds.
- **A paid APM vendor.** It answers a different question on a different host and
  charges for the privilege; the ceilings stay in `perf/budget.json` and
  `perf/runtime-budget.json` either way.
- **A fourth `perf_samples` kind.** The origin has no platform and reports per
  window, not per beacon; fitting it into the launch/tap/vitals shape check
  would blur the contract ADR-0228 made strict.

## Consequences

- A day A vs day B query works for any day inside 90 days, and the same command
  shows the origin's cost beside it.
- A reset or an eviction between two samples is reported as
  `reset_between = true`; the reader withholds that row rather than quote the
  delta as a comparison.
- Storage is bounded: at most 60 rows per day for query samples and one per
  hourly origin window, both swept nightly.
- `origin-metrics.yml` writes only when `SUPABASE_SERVICE_ROLE_KEY` is present;
  without it the read still reaches the run summary, but no durable row lands.
- This is a monitoring series, not a pull-request gate. It does not replace the
  budgets in `perf/budget.json` or `perf/runtime-budget.json`.
