# 0274 The first migration carries the base schema

Date: 2026-12-12

## Context

`20260718105449` was the first version in the project's migration history and
its whole body was a comment: the schema before it had been created on the
hosted project by hand, and the file existed "to satisfy the GitHub Action's
migration version check". Ten tables production ran on — `posts`, `users`,
`categories`, `expenses`, `habits`, `habit_logs`, `short_links`,
`analytics_events` and three more the history creates under other names — came
from no file at all, so every path that replays the directory instead of
restoring a dump began with a missing table.

The first attempt to run the 35 pgTAP files in `supabase/tests/` proved it: a
fresh `supabase start` died on the fifth file, `update public.posts set …`,
`SQLSTATE 42P01`, and the workflow that ran it (PR #2439) could not be green
(#2443). Preview branches, a staging project and a disaster that needs a replay
rather than a restore are the same failure with a later alarm. The version list
was all the pull-request gate compared, so a body of comments passed review for
five months.

A dump of the current project is not the answer, which is why this needed a
decision and not a command: a `db dump --schema-only` taken today also carries
every table, policy and index the 345 later files create, and replaying them onto
it fails on the first `create table`. The shape this file needs existed only on
2026-07-18 and no backup reaches it — the R2 dumps keep 30 days.

## Decision

**The first migration is the base schema.** `20260718105449` now carries the
schema production had before the recorded history: the eight tables that no
migration creates, with the columns, keys, indexes, policies and grants they
had then; the `post_status` enum; `handle_new_user`, `update_updated_at`,
`increment_otp_attempts` and `rls_auto_enable`; and the
`on_auth_user_created` trigger. The version is unchanged, so the project's
recorded history and the directory still list the same 346 versions and no
`migration repair` is involved.

It is a reconstruction, not a dump, and it is proved by the replay rather than
by looking like a dump: every migration applies in order onto an empty stack,
the resulting public schema matches the project's column for column,
constraint for constraint, index, policy and trigger, and a smoke asserts the
base objects are there. That job is `.github/workflows/db-replay.yml`, restored
from #2439's branch with its path triggers.

**The history is append-only from here.** This is the single file whose body was
rewritten, and only because nothing had ever depended on it. Recovery from data
loss is still a restore (`docs/supabase.md`), never a replay over a database
that holds rows.

**A version is a promise the file carries SQL.** The pull-request vet,
`scripts/check-migration-safety-pr.mjs`, now refuses a changed migration whose
body is comments only — the failure that would have caught this on the day it
landed. The one exception is the file this ADR replaces the body of, and it is
no longer empty.

## Consequences

- A developer, a preview branch and CI can rebuild the database from the
  repository; the replay runs on every pull request that touches
  `supabase/migrations/**` or `supabase/tests/**`, and on `main`.
- The 34 pgTAP files run on the same stack (#2445). They had never executed, so
  that change repairs the fixtures the FK to `auth.users` broke, the invalid SQL
  the first run parsed, and two definitions that only a first caller could find:
  `set_user_verified_on_insert` and `agent_memory_make_room`'s call to the
  dropped `private.plan_window`.
- The baseline must keep sorting first. A later file that a replayed stack needs
  before it cannot be added — new work stays additive after the newest version,
  as before.
- A base table's _pre-history_ shape is not byte-identical to what the project
  ran in July (a dropped column's type, a policy's original expression, are not
  recorded anywhere). It does not need to be: the final state after the replay
  is what the tests and production share, and that is what the workflow checks.
- `supabase/migrations/` is now the only description of the schema. Reading the
  live project is still how an acceptance criterion is checked, but a local
  reproduction no longer needs it.

## Why not the alternatives

- **Dump the project now and date the file before the baseline.** Collides with
  every later migration, as above; the replay is the same failure with more
  files to read.
- **Collapse the history into one dump and repair the remote versions.** That
  deletes the record of 345 reviewed changes and needs the destructive tooling
  this repository keeps owner-approved. It also does not rebuild a database from
  today's files any better than the reconstruction does.
- **Restore a dump in CI and run pgTAP against that.** It proves the tests
  against production's schema, not that the repository can produce one; the
  first real migration after that still cannot be replayed, and the drift
  between file and project stays invisible.
- **Leave it and document it.** docs/supabase.md, the README and
  `docs/rename-blog-to-community.md` all carried the stub as a known constraint.
  They were accurate descriptions of a defect.
