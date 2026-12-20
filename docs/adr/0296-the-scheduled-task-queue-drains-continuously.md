# The scheduled task queue drains continuously

**Status:** accepted 2026-12-20. Amends [ADR-0184](0184-a-scheduled-run-is-a-turn-without-a-witness.md) decision 2. Related: [ADR-0221](0221-the-origin-runs-on-a-self-managed-vps.md), [ADR-0233](0233-a-turn-outlives-its-request.md).

## Context

ADR-0184 decision 2 chose one daily cron sweep because the Hobby deployment's cron
budget allowed one call a day. The runner claimed at most five rows per call, and
neither the claim nor the result measured what was still due. Six reminders due on
one day already left one late, and nothing turned red while the backlog grew. The
constraint that justified the daily sweep is gone: the origin runs on a VPS with
pg_cron and a long-lived turn worker (ADR-0221), and the worker already owns
durable model work (ADR-0233).

The HTTP cron call also caps a request at 60 seconds. A model-bearing run inside it
consumes most of that window, so a slow provider call could starve reminders that
only needed a thread write and a push.

## Decision

**Treat the queue as a continuous drain with two lanes and a measured backlog.**

1. **The long-lived turn worker drains `agent_tasks`.** `scripts/turn-worker.ts`
   starts an `AgentTaskWorkerService` beside the turn runner. The reminder lane
   claims only `reminder` rows and loops in bounded batches until the due set is
   empty or a 100-row tick budget is spent. A small pool of model lanes claims
   only `digest` and `task` rows, each with its own worker deadline under the
   task lease. A slow model run therefore cannot hold a due reminder behind it.
2. **The HTTP cron stays a fallback and health check.** `GET /api/cron/agent-tasks`
   runs the same drain for at most its request deadline, with reminders ordered
   before model-bearing rows in the claim. The daily workflow turns red when due
   rows remain after the tick unless the deployment is paused or its day budget
   is spent, not only when the HTTP call fails.
3. **The backlog is a first-class measurement.** `agent_task_backlog()` returns
   the due count and the oldest due `next_run_at` over the same predicate the
   claim uses. Every tick reports `dueAtStart`, `dueAfter`, `oldestDueAt` and
   `oldestDueAgeSeconds`, and `job-health` reports any remaining backlog as an
   `agent-backlog` problem.
4. **The lease and dead-letter path do not change.** `claim_agent_tasks` keeps
   `for update skip locked`, the three-attempt ceiling and the lease token; it
   gains an optional kind filter and orders reminders first. A row that fails
   three times still becomes `failed` with `next_run_at = null`.

## Considered options

- **Raise the sweep limit from 5 to 25.** Rejected: it only moves the ceiling and
  leaves the 60-second request deadline and invisible backlog in place.
- **Add another daily cron.** Rejected: two blind sweeps still leave due rows
  uncounted and model runs coupled to an HTTP timeout.
- **Route model runs through `agent_turns` as queued member-style turns.**
  Rejected for this change: the scheduled run already owns a task lease and a run
  record, and its synthetic context differs from a member turn. The turn worker
  process is the durable seam; the two lanes keep reminders independent without
  duplicating the turn queue's allowancing and event buffer.
- **A second worker container.** Rejected: the existing turn worker has the same
  code, environment and database, and the task lanes are unserved when it is
  stopped either way.

## Consequences

- A reminder due at a given minute is claimed by the reminder lane on its next
  poll, minutes rather than up to a day late; a burst of 50 due reminders drains
  in one tick instead of ten days.
- Model-bearing runs use the worker's lifetime and a 240-second ceiling under the
  300-second lease, so they cannot consume the reminder drain's deadline.
- The fallback route, the workflow and `job-health` all expose the same due count
  and oldest due age; a growing backlog is visible before a member reports a late
  reminder.
- The database adds one RPC and widens the existing claim signature; no table or
  column changes and no data migration.
