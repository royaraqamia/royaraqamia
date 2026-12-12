-- The shell's own half of a launch (#1639).
--
-- A shell launch could not be divided: the page reports `shell_ms` and
-- `content_ms` from its own `performance.timeOrigin`, and the seconds before
-- that document existed were invisible, so "the shell takes 6.8 s to paint
-- rows" was one number nobody could attribute. These three put the shell's
-- process and the document's callbacks on the page's clock:
--
--   phase_boot_ms    process fork -> the document's timeOrigin
--   phase_commit_ms  timeOrigin   -> the document's first committed frame
--   phase_load_ms    timeOrigin   -> the document's `load`
--
-- Only the installed shell can report them (the page reads them back from
-- `RoyShellPerf`), so they are nullable and belong to `kind = 'launch'`.

alter table public.perf_samples
  add column if not exists phase_boot_ms integer,
  add column if not exists phase_commit_ms integer,
  add column if not exists phase_load_ms integer;

comment on column public.perf_samples.phase_boot_ms is
  'Process fork to the document''s timeOrigin: the shell''s own cost before page code (ADR-0075, #1639).';
comment on column public.perf_samples.phase_commit_ms is
  'The document''s timeOrigin to its first committed frame (#1639).';
comment on column public.perf_samples.phase_load_ms is
  'The document''s timeOrigin to its load event; null when the rows painted first (#1639).';

-- The durations constraint is one list of non-negative columns; the new three
-- join it rather than arriving with their sign unchecked.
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
  );
