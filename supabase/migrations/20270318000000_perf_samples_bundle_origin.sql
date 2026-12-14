-- The document's origin and the device copy's age (#2503, ADR-0284)
--
-- The bundled app serves its document from `https://localhost` instead of the
-- site, so two questions phase 6 is written on need a column rather than a
-- judgement:
--
--   worker_start  the navigation entry's own worker start; 0 means no worker
--                 answered the launch. A crossing is a full document navigation
--                 in the same WebView, and this is how the diagnostics screen
--                 proves whether the site's worker served it.
--   local_origin  the document came from the bundle's own origin, not the site.
--                 A boolean on purpose: a hostname in a permanent table is how a
--                 duration table becomes a page-history table (ADR-0074/0075).
--
-- And the read cache's first paint (#2406, #2407), on the same launch row:
--
--   cache_hit      the first paint came from a device tier, not the network.
--   cache_age_ms   how old the painted copy was.
--   cache_entries  the durable tier's entry count, when the launch read it.
--   cache_bytes    the durable tier's bytes, same condition.
--
-- All six are nullable because every kind but `launch` has none of them, and a
-- launch still reports honestly when a browser exposes no navigation entry.
--
-- Rollback:
--   alter table public.perf_samples
--     drop column if exists worker_start, drop column if exists local_origin,
--     drop column if exists cache_hit, drop column if exists cache_age_ms,
--     drop column if exists cache_entries, drop column if exists cache_bytes;
--   (then restore the previous perf_samples_durations constraint)

alter table public.perf_samples
  add column if not exists worker_start integer,
  add column if not exists local_origin boolean,
  add column if not exists cache_hit boolean,
  add column if not exists cache_age_ms integer,
  add column if not exists cache_entries integer,
  add column if not exists cache_bytes bigint;

comment on column public.perf_samples.worker_start is
  'The launch navigation entry''s workerStart; 0 means no worker answered (ADR-0284).';
comment on column public.perf_samples.local_origin is
  'The document came from the bundle''s own origin, not the site (ADR-0284).';
comment on column public.perf_samples.cache_hit is
  'The first paint came from a device tier rather than the network (#2406).';
comment on column public.perf_samples.cache_age_ms is
  'How old the painted device copy was, in milliseconds (#2406).';
comment on column public.perf_samples.cache_entries is
  'The durable read cache''s entry count, when the launch could read it (#2407).';
comment on column public.perf_samples.cache_bytes is
  'The durable read cache''s bytes, when the launch could read it (#2407).';

alter table public.perf_samples
  drop constraint if exists perf_samples_durations;

alter table public.perf_samples
  add constraint perf_samples_durations check (
    coalesce(shell_ms, 0) >= 0
    and coalesce(content_ms, 0) >= 0
    and coalesce(paint_ms, 0) >= 0
    and coalesce(lcp_ms, 0) >= 0
    and coalesce(inp_ms, 0) >= 0
    and coalesce(ttfb_ms, 0) >= 0
    and coalesce(cls, 0) >= 0
    and coalesce(phase_boot_ms, 0) >= 0
    and coalesce(phase_commit_ms, 0) >= 0
    and coalesce(phase_load_ms, 0) >= 0
    and coalesce(phase_chunk_ms, 0) >= 0
    and coalesce(phase_store_ms, 0) >= 0
    and coalesce(phase_webview_ms, 0) >= 0
    and coalesce(worker_start, 0) >= 0
    and coalesce(cache_age_ms, 0) >= 0
    and coalesce(cache_entries, 0) >= 0
    and coalesce(cache_bytes, 0) >= 0
  );
