-- The page's own sub-marks inside a launch (#1639, ADR-0275).
--
-- `phase_commit_ms` ends at the document's first committed frame and
-- `content_ms` at the owned rows, and that after-commit span was one number
-- nobody could divide: the selected app's chunk being fetched and parsed, the
-- store opening, the first read. These two name the halves:
--
--   phase_chunk_ms  timeOrigin -> the selected app's surface chunk resolved
--   phase_store_ms  timeOrigin -> the Local Store finished opening
--
-- Every platform reports them (the mark lives in the page, not the shell), so
-- unlike the boot/commit phases they also arrive from the web and the PWA, which
-- is what makes the shell's after-commit span comparable.

alter table public.perf_samples
  add column if not exists phase_chunk_ms integer,
  add column if not exists phase_store_ms integer;

comment on column public.perf_samples.phase_chunk_ms is
  'The document''s timeOrigin to the selected app''s surface chunk resolving (#1639).';
comment on column public.perf_samples.phase_store_ms is
  'The document''s timeOrigin to the Local Store finishing its open (#1639).';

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
  );
