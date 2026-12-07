# The cost series stores counters; the lens is a query

Issue #2192 measured what storing a ranking costs. `db_query_samples` kept the
top 20 shapes per lens, ordered by the _lifetime_ `pg_stat_statements` totals.
Five of the twenty total-lens slots were queries that had not executed since the
counter's clock started on 2026-07-18; the lifetime price of admission had
risen to ~155 s of database time; and a shape that entered the lens late had no
day-A row, so the reader's inner join dropped it. That included
`get_usage_counters`, the highest-call member-facing read, which arrived with
311,282 calls accumulated over five months and read as if it had never run.
ADR-0235's decision 1 — the stored lens — is what produced all four symptoms.

## Decision

1. **The series is the counters, not the answer.** `db_query_counters` stores
   every shape's cumulative `pg_stat_statements` figures each night, split by
   the role that executed it; `db_query_shapes` holds the normalised text once
   per shape; `db_query_snapshot_days` holds the day key, `stats_reset` and
   `dealloc` once per day. That is about 5,000 rows a night instead of 60, and
   ~430k rows across the 90-day window.
2. **The window is a subtraction, not a sample.** For any two stored days the
   reader subtracts the counters per shape. A shape with no day-A row is
   genuinely new and is reported with `is_new = true` instead of being dropped;
   a shape that did not run has a window of zero and cannot hold a slot. The
   clock check is a property of the day pair: a moved `stats_reset`, a grown
   `dealloc` or a missing day withholds the window.
3. **The lens is derived at read time.** `total` (window database time),
   `mean` (window time per call), `busy` (the same above 100 window calls) and
   `app` (only `anon`, `authenticated`, `service_role`) are `row_number()` over
   the window. Changing the depth or adding a lens is a query change, not a
   migration, and the writer no longer needs yesterday's rows to do its job.
4. **Two axes, because time alone misleads.** The fact table also carries
   `shared_blks_hit`, `shared_blks_read` and `wal_bytes`. The measured top of
   the whole database is realtime's WAL reader — 5.5M calls, 34.8M ms, 9.6
   hours of database time — which a time-only, app-only lens would hide.
5. **Ninety days, one writer, one sweep.** The existing
   `db-query-samples-snapshot` job keeps its name, schedule and expectation; it
   now writes the series and sweeps day headers (counters cascade). The retired
   lens table is frozen, not rewritten, and expires on its own.

## Why not the alternatives

- **Deepen the stored lens.** A 200-row baseline makes the previous counter
  exist for the shapes that enter, but it is still a stored answer with a depth
  guess, and the writer still joins yesterday to be useful. The next audit
  finds the next depth.
- **Read `pg_stat_statements` live.** It holds one cumulative window since the
  last reset and cannot be reset (ADR-0235), so it cannot answer "this week vs
  last week" at all.
- **Sample hourly.** 24x the rows for a question no current report asks. The
  day is the budget's unit; add hours when a measurement needs them.

## Consequences

- The first window exists two nights after the change lands; the retired
  table's eight days are a sample and are not backfilled.
- `npm run perf:cost` and `GET /api/perf/cost` gain `window_calls`,
  `window_mean_ms`, `window_total_ms` and `is_new`; `delta_ms` is null for a new
  shape instead of a fabricated zero.
- `docs/performance.md` names the window as the ordering, and says what the
  lenses actually do: one-off DDL appears in `mean` by design, and only `busy`
  and `app` are member-facing.
