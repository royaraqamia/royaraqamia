-- The WebView's own start inside the process span (#1639, ADR-0275).
--
-- `phase_boot_ms` runs from the process fork to the document's `timeOrigin`,
-- which only exists once the document's response has begun — so it is Android
-- start-up *and* the request to first byte, and the two need different fixes.
-- `onPageStarted` is the boundary the shell already has: the WebView beginning
-- the load, before any page code.
--
--   phase_webview_ms  process fork -> the WebView began loading the document
--
-- What is left of `phase_boot_ms` after this is the document request itself.

alter table public.perf_samples
  add column if not exists phase_webview_ms integer;

comment on column public.perf_samples.phase_webview_ms is
  'The process fork to the WebView beginning the load (#1639): the app''s own start, before the document request.';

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
  );
