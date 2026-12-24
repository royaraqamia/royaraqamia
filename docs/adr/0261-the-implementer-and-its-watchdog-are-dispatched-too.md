# 0261. The implementer and its watchdog are dispatched by pg_cron too

## Status

Accepted (2026-12-10). Amends [ADR-0208](0208-six-specialised-audits-replace-the-planner.md)
(decision 3: the implementer is woken by "its own schedule and the health monitor only")
and completes decision 9's split. The evidence is issue #2329.

_Retired (2026-12-24) by [ADR 0305](0305-retire-the-github-workflow-auditors.md): the
implementer, its health monitor and their pg_cron dispatches are removed; the decisions
below are historical._

## Context

ADR-0208 moved the five audits onto a punctual pg_cron dispatch because GitHub's
`schedule` is best-effort, and left two workflows on it: the Issue Implementer and
`issue-automation-health.yml`, the monitor that re-dispatches a missed day. The
implementer is the workflow that lands work, and the monitor is the only thing that
notices the implementer being silent, so both spent their trust on the one clock the
repository already knew it could not trust.

On 2026-12-10 the health check opened #2329 with the implementer the one lapsed target
listed. The 12:45 UTC slot on 2026-12-09 had produced no run, no bot pull request had
merged since #2104 on 2026-12-01, and the run list holds two days (`prune-runs`,
ADR-0204) so it could not hold an older success either: "no heartbeat on record" was
literally "no run in 48h". The catch-up then worked — a dispatch at 01:16 whose Round 2
died on a browser-install failure, then a successful three-round run at 03:41 that
correctly implemented nothing, because the one `ready-for-agent` issue (#2316) was
labelled at 09:14, after it.

The watchdog itself is no better off. `Issue Automation Health` (workflow 380450115,
created 2026-10-10) has **one** run in the record GitHub returns; with a six-hourly cron
and a two-day prune window, a working schedule would leave about eight. It missed the
05:00 tick on the day it filed #2329 — so the answer to a dropped implementer run was
itself a dropped monitor run. `Prune Runs` shows the same shape: one run, at 14:58 for a
02:20 slot.

A monitor on a best-effort clock cannot be the backstop for a workflow on a best-effort
clock. That is one assumption, not two.

## Decision

**Both get a pg_cron dispatch; GitHub's `schedule` stays as the backstop.**

1. `dispatch-issue-implementer` fires `45 12 * * *` — the implementer's own slot, inside
   ADR-0133's off-peak stretch (10:00-01:00 UTC), so the day's three rounds still start
   at half price.
2. `dispatch-issue-automation-health` fires `0 5,11,17,23 * * *` — the monitor's own
   ticks. 05:00 is in the 04:00-06:00 gap ADR-0133 opens for exactly this kind of cheap
   job, and no tick spends a model token.
3. **A redundant trigger stays free.** The implementer's `Daily guard` already skips a
   run when a successful run exists for the UTC day, so the GitHub schedule firing late
   is a skipped round, not a second day of work. The health monitor is a read-only
   check of run history and merge history; running it twice costs an `actions/github-script`
   step.
4. **Both jobs carry a `scheduled_job_expectation` row** (26 hours and seven hours,
   owner `platform`), because `/api/cron/job-health` reports a live pg_cron job with no
   expectation as `no_expectation`. The rows are seeded by job name in the same
   migration, since pg_cron assigns the id.
5. **The audits' arrangement is unchanged.** This does not chain the audits to the
   implementer (ADR-0208 decision 3 stands: only a human applies `ready-for-agent`).

## Why not the alternatives

- **Rely on the health monitor's catch-up.** Rejected by the evidence above: the catch-up
  fired because the monitor happened to run, and the monitor's own delivery is what
  dropped. A backstop with the same failure mode as the thing it backs up is a backup in
  name only.
- **Raise the 26-hour heartbeat window.** Rejected: it turns a one-day outage into two
  days of silence before anyone is told, and it does not make the implementer run.
- **Move the implementer's work to a GitHub `schedule` plus a longer workflow timeout.**
  The problem is not the run, it is that the run never starts.
- **Have the audits dispatch the implementer.** Rejected: it re-creates the handoff
  ADR-0208 removed, and an audit that files a finding would spend the day's implementer
  rounds on work a human never chose.

## Consequences

- The implementer starts at 12:45 UTC whether or not GitHub's scheduler is keeping up;
  the day is no longer lost to a dropped trigger.
- The dead-man's switch now ticks punctually, so a real silence is reported within hours
  instead of whenever GitHub next delivers the monitor.
- Two more pg_cron jobs (28 → 30) and two expectation rows; `/api/cron/job-health` gains
  two entries, and a future edit that unschedules either job has to remove its row.
- The GitHub `schedule` entries stay in both workflows. They are the no-config backstop
  on a fresh clone or a fork, and their redundancy is already idempotent.
