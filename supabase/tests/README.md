# RLS tests

Policy assertions for the authorization model, written as [pgTAP](https://pgtap.org/)
tests so `supabase test db` can run them.

## Running

```bash
supabase start     # local stack (needs Docker)
supabase test db   # runs every *.sql in this directory
```

These run against the **local stack only**. `pgtap` is available on the hosted project
but not installed there, and these tests deliberately assume `auth.uid()` and
`auth.jwt()` behave as they do locally. CI replays every migration onto an empty
stack on each pull request that touches `supabase/migrations/**` or this directory
(`.github/workflows/db-replay.yml`, #2443) and runs this suite on it (#2445),
so a policy or trigger assertion fails the pull request, not a preview branch.

## Why this exists

Nothing in the repo asserted policy behaviour, which is how a client-writable
`users.is_admin` column gated certificate writes for six weeks without anyone noticing.
Treat any change to a policy, a grant, or an `is_admin`-adjacent function as needing a
test here.

## What is covered

`scheduled_job_health_test.sql` (#1744):

- The health view returns one row per active `cron.job` row, and every active job has a
  `scheduled_job_expectation` row. A sentinel job inserted without an expectation proves the
  gap check reports it rather than passing on an empty table.
- The run-log retention job is scheduled and its 60-day window outlives every declared
  interval, including the monthly one.
- The view and the expectation table are readable by `service_role` and not by a member.

`notifications_retention_test.sql` (#1652):

- The retention sweep is scheduled, declares a health expectation, has a `created_at` index,
  and drains every batch: read rows past 90 days and unread rows past 365 go, the fresh ones
  stay. Machine notices are swept by their own day, not the inbox windows: an unread
  `habit_reminder` whose Damascus day has passed goes, and one from today stays.
- `notification_unread_count` is executable by `authenticated` and not by `anon`, returns the
  exact number below the cap, and stops at 100 for a 150-row backlog.
- Tombstoning a habit removes its `habit_reminder` and `recovery_nudge` rows (but not other
  notifications that name the same habit), and a hard delete does the same.

`rls_authorization_test.sql`:

- `is_admin()` is false with no email claim, false for a non-allowlisted email, and true
  for an allowlisted one.
- A signed-in non-admin cannot insert a certificate. The role holds the table-level
  `INSERT` grant, so the admin-only policy is what has to refuse it.
- A user cannot set their own `users.is_admin`, nor rewrite their own `users.email`.
- `project_requests` and `retainers` are service-role only: a signed-in user cannot insert,
  and `anon` cannot read.
- `short_links` writes are service-role only: neither `anon` nor `authenticated` holds
  `INSERT`/`UPDATE`/`DELETE`, no write policy is left, and `upsert_short_link` refuses both
  roles while `service_role` keeps execute. The owner-scoped `short_links_read` stays.
- The capability layer beside RLS (#1741): neither public role holds TRUNCATE/REFERENCES/
  TRIGGER/MAINTAIN on a public table, no stale default ACL grants them on future objects,
  and no `net.*` function is executable by them while the owner keeps EXECUTE. The public
  REST projections keep their grants (`posts` readable to anon, `users` not).

`community_follows_test.sql` (#1379):

- Neither `authenticated` nor `anon` holds INSERT, UPDATE or DELETE on
  `public.follows`; `authenticated` keeps SELECT for the `security_invoker` feed and
  `anon` holds none. `service_role` keeps INSERT and DELETE, and is the only caller of
  `public.follow_edge`.
- The insert and delete policies stay as defence in depth.
- A signed-in client cannot POST or DELETE a follow through the Data API (`42501`).
- `follow_edge` writes one edge, a second follow writes nothing, and an unfollow removes
  it; the feed shows the followee's post only while the edge exists.
- A hidden or unconfirmed member answers `not_found`, a block answers `blocked`, and a
  self-follow answers `self`, none of them writing a row.

`counter_rpc_visibility_test.sql` (#1690):

- `anon` keeps `EXECUTE` on both aggregate RPCs; the predicates are the boundary, not a
  revocation.
- `post_engagement_counts` answers live like and comment numbers for a published,
  community-visible, non-tombstoned post whose `published_at` has passed, and answers no
  row for a draft, a community-hidden post, a future post or a tombstone - including when
  every kind is asked for in one call.
- `follow_counts` answers the profile's numbers for a listed member (verified, not hidden)
  and no row for a hidden or unconfirmed one, in one call too.

`plan_cap_enforcement_test.sql` (#526):

- The count a cap reads excludes tombstones.
- A sixth habit is refused at the free cap, editing an existing row is not a new slot,
  reviving a tombstone at the cap is refused, deleting still works, and the freed slot
  accepts a revival.
- The Admin exemption holds at the cap, and a non-admin at the cap is refused.
- A sixth published post is refused at the free cap.
- The connected-app pool refuses a second live outbound connection at the free cap, a
  revoked row takes no slot, deleting frees the slot for the next one, and an account
  already over the cap keeps its rows (#1266).
- A free reader cannot save more than five news sources, and a visitor cannot create a
  second live anonymous link (ADR-0093).
- The 51st memory is refused by the same `PL001` trigger on Free and accepted on Pro;
  the generated `fact_key` agrees with the indexed duplicate lookup (including a different
  scope finding nothing), and `agent_memory_make_room` tombstones exactly one oldest fact so
  the retry fits (#1936).
- A client cannot write `status`, `published_at`, `community_visible`, `view_count` or
  `featured`; it keeps writing the editor-owned columns.
- `publish_post`, `unpublish_post`, `set_post_featured` and `bulk_publish_posts` move the
  server-owned columns for the owning author, refuse another account's post, and a batch
  that publishes an already published row takes no new slot.
- A visitor with no cookie is counted by their salted address alone (#701): the first
  request records one event, the second is refused by the visitor cap rather than raising
  `22023`, the row carries the hash and no cookie, an IP-only replay dedupes, and a subject
  with neither a user, a cookie nor an address is still refused.
- A re-publish keeps the post's original `published_at` — the feed orders by it, so a fresh
  date would float an old post back to the top — while a draft stamped into published gets
  one, and a mixed bulk batch stamps only the drafts (#552).
- `anon` cannot execute `publish_post`.

`plan_reads_test.sql`:

- `get_owned_item_states` answers for a Free member, one row per `plan_limits` row, and every
  `plan_limits` key has a branch in `private.owned_item_count` — the read that broke
  `/account/plan` for every account when the switch lost `mcp_connected_apps`.
- An Admin's owned-item caps read as the unlimited placeholder and `get_usage_counters` reports
  `unlimited`.
- `chat_agent_allowance` answers an Admin as `pro` with the 300-turn cap, a live Pro activation as
  `pro`, and a Free member as `free` against thirty turns a month (ADR 0238).
- `record_usage` lets an Admin's assistant turn through and lets a Free member's first turn of the
  day through too, inside that allowance.

`mcp_call_counter_test.sql` (#1226, ADR-0155 as amended by ADR 0238):

- `mcp.call` is a lifetime ledger row with no member cap and no visitor allowance; the executor's
  five-call-per-turn ceiling is the only bound.
- Member calls are recorded without a daily refusal, a visitor is refused, and an Admin is let
  through.

`turn_windows_and_topups_test.sql` (ADR 0238):

- `chat.agent.turn` carries two windows: 5 a day and 30 a month on Free, 300 a month on Pro, and the
  monthly window is read beside the daily one on the account card.
- A sixth turn in a day is refused until a top-up is drawn; two operator grants stack into a
  balance, and the turn that uses one reports it.

`usage_counters_test.sql` (#2528):

- A recorded turn writes the member and project counter rows for both windows, and
  both agree with the ledger.
- A duplicate replay changes neither the ledger nor the counters; a release returns
  both to zero.
- `chat_agent_allowance` reads the counters and never mentions `usage_events`.
- `rebuild_usage_counters` repairs a drifted counter from the ledger, and the project
  cap trigger refuses from the project counter row.

`mcp_catalog_search_test.sql` (#1268):

- A new catalogue row carries its registry title in `search_text`, and a row with no override does
  not carry the name it will later be drawn under.
- Writing `title_override` puts the drawn name in the text and keeps the registry's title beside it.
- A changed description, a filled `name_ar` and a direct write of `search_text` all leave the column
  as the trigger computed it.
- The column is a base column rather than a stored generated column, and the store's partial trigram
  index survived the conversion.

In `rls_authorization_test.sql` every write attempt is expected to be _refused_, so a failed
rollback cannot leave data behind. `plan_cap_enforcement_test.sql` also writes rows to reach a
cap; it seeds them with `session_replication_role = replica` and rolls the whole file back.

`chats_test.sql` (#843, ADR-0113):

- A message older than the twenty-four-hour edit window can be tombstoned: the window bounds an
  edit, not a delete.
- The tombstone clears the body in the same write and does not stamp `edited_at`.
- A second tombstone changes no row, so the repository tells the client no row changed instead
  of reporting a success the refresh undoes.
- A body change past twenty-four hours raises `42501`; one inside it is stored and stamps
  `edited_at`.
- A tombstone is final: the body cannot come back and `deleted_at` cannot be cleared.
- A member can neither edit nor tombstone the other side of the thread, and a message keeps its
  identity.

`chat_reports_test.sql` (#886, #1378):

- `authenticated` holds no table-wide write on `chat_reports`: the RPC is the one writer and a direct
  POST is refused `42501`, while the reporter, the trimmed reason and the frozen snapshot all come
  from the function.
- A report naming an account outside the conversation is refused `22023` and writes no row; the peer
  a direct-thread caller names is stored as the reported side.
- A null reported id on a direct thread stores the other participant; a null id on a group thread
  stays null.
- The fixtures seed with `session_replication_role = replica` and the whole file rolls back.

`chat_direct_key_test.sql` (#841, ADR-0113):

- A direct thread with two roster rows is keyed by the sorted pair, and one with a single row
  carries no key — the guard that keeps `startDirect`'s intermediate state and a thread missing a
  roster row out of the unique index.
- A decline keeps the pair as the key, the pair lookup still answers the declined thread, and a
  second direct thread for the pair is refused (`23505`).
- A withdrawal (`left` on both rows) keeps the pair as the key and the index still refuses a second
  thread; reopening either status keeps the same conversation and the same key.
- The fixtures run with the status and pair-key triggers live, which is why this file does not seed
  with `session_replication_role = replica`.

`chat_agent_thread_test.sql` (#890, #2008, ADR-0113's amendment):

- The first general `kind = 'agent'` conversation for a member is accepted and a second one is
  refused with `23505`, leaving the first in place — now the partial unique index, with the old
  trigger and function gone.
- Many specialist threads under one key are accepted and carry the key on the row.
- Twenty live specialist threads fit on Free; the twenty-first is refused with `CH001` and the cap
  in `detail`, and a second contested insert cannot slip past the per-member lock.
- Archiving one thread drops the live count to nineteen and frees exactly one slot; restoring clears
  the column on the same row instead of creating a second one.
- The archived row is absent from `list_chat_threads()` while a live specialist row carries its key.
- A group and a direct thread by the same member, and a general thread for another member, are
  unaffected.
- The fixtures run with the new trigger live; the file rolls back.

`chat_participants_test.sql` (#840, ADR-0113):

- The creator of a direct thread adds their one peer as `requested`; a second add, or a third
  participant, is refused by the database, and the refusal leaves the same two rows.
- An active member cannot move their own row back to `requested` (which would freeze the thread for
  both sides), cannot answer a request they already accepted, and cannot grant themselves `owner`.
- `joined_at` only moves with a legal status change, and `last_read_at` still moves on its own at
  any status.
- A `declined` participant cannot rejoin without consent; an agent thread admits nobody but its
  owner; an invited member cannot invite anyone else.
- The SECURITY DEFINER `request_chat_conversation` and `withdraw_chat_request` still reopen and
  close a thread, including one whose rows are `left`.
- A member who left reads their own roster row and the thread, but none of their peers' rows or
  read watermarks (#888); a `requested` recipient and an active member still read the whole roster.
- `chat_direct_peer()` answers the other side of a two-row direct thread, `null` for a group, a
  stranger or an unanswered row, and only `authenticated` may execute it; the private roster helper
  is not executable by `anon`.
- A client cannot DELETE a roster row.

`permissive_select_policies_test.sql` (#1188):

- `certificates` and `chat_conversations` each carry exactly one permissive `SELECT` policy for
  `authenticated`, which is the advisor lint the merge closes.
- A recipient reads their own certificate and no other recipient's, an Admin reads every certificate,
  a signed-in non-recipient reads none, and `anon` still verifies one by code.
- A creator reads the thread they opened before anyone joined, a participant reads theirs through
  `chat_has_conversation_access`, and a non-participant reads neither.

`chat_groups_test.sql` (#814, ADR-0113):

- The owned-item cap: three groups are allowed on Free, a fourth raises `PL001`, and a direct thread
  opened while at the cap is not refused — a group is the only kind that takes a group slot.
- Leaving is the exit that frees the slot: a `left` roster row drops the count back, and the freed
  slot accepts the next group.
- The member ceiling: thirty-two live roster rows fit in a group, the thirty-third invite raises
  `CH001`, and a declined row frees the seat the next invite takes.
- A member cannot add somebody else as `active`, a non-member cannot invite at all, and a
  non-member reads no roster row.

`chat_attachments_test.sql` (#815, #887, ADR-0113):

- A row whose `storage_path` names another conversation, or skips the thread folder, is refused
  with `42501` — the path guard, so a signed URL can never be minted for a path the row invented.
- A member reads and uploads inside their own thread's folder; a non-member reads nothing there
  and cannot upload into it.
- The row is deletable by its uploader only, which is what a tombstone needs.
- The object is deletable by its uploader only too (#887): another member's delete removes nothing
  and the peer's object is still there to sign, while an uploader removes their own object —
  including one whose row was never written, the failed-send cleanup's path.
- The composer's allowance (`chat_attachment_bytes_used()`) answers the caller's own bytes.

`chat_attachment_allowances_test.sql` (#852, ADR-0113):

- The four caps each refuse with their own text: the file above the configured size, the day
  (Damascus midnight), the member's total, and the project's wall.
- The caps are values in `app_settings`, so the file shrinks them to bytes and asserts the
  arithmetic instead of megabytes; a row dated two days ago counts against the total and not
  against today, which is what separates the two refusals.
- The bucket's own limit is the configured file cap, so Storage refuses an oversized object
  before the trigger is reached.
- The number the caps sum is Storage's, not the request's (#1077): a 10 MB object declared as
  one byte is refused by the file cap, and a low or high declaration is recorded as the stored
  bytes. Every fixture here therefore seeds `storage.objects.metadata->>'size'`.
- `chat_attachment_allowance()` answers the caller's day and total plus the project's, which is
  what the composer draws.

`chat_drafts_test.sql` (#2420):

- An `assistant:<key>` draft may name the hidden `agent` thread its first file minted; a thread of
  the wrong kind or another specialist's key is refused with `22023`, and a `chat:` draft still has
  to name its conversation (`23514`).
- A file on a specialist draft in its own hidden thread is accepted, and the stored size is
  Storage's rather than the client's declared number.
- The empty-thread sweep keeps a thread a live draft names and removes it once the draft is gone.

`chat_attachment_sweep_test.sql` (#1701):

- A keyset page starts strictly after the persisted name, so a resumed run cannot walk the same
  object twice.
- The stats read the bucket's own object count and bytes beside the row-summed bytes the quota
  counts, which is the divergence the sweep exists to report.
- The cursor survives an upsert between runs.
- The page is executable by `service_role` alone and the cursor is not writable by a member.

`habit_reminders_damascus_test.sql` (#604, #1678):

- The reminder window on the Damascus clock: 08:00 is due at 08:00:00 and 08:14:59, not at
  07:59:59 and not again at 08:15:00. An unset reminder opts out at every time of day.
- The shared audience: a habit with no reminder time or a `deleted_at` tombstone is in neither
  selection, and a live daily habit with a time is in both.
- The Damascus day starts at 21:00 UTC the day before, so a 01:00 reminder on the 27th is
  judged against a UTC date of the 26th.
- A completed log dated today in Damascus suppresses the reminder; one dated the previous
  Damascus day does not.
- The once-per-day dedupe reads the Damascus day: a second run in the same day sends nothing,
  and a reminder from the previous Damascus day does not suppress today's.
- The dedupe is a unique index on the stored Damascus day: a second insert for the same
  member, habit and day raises `23505` and leaves the first reminder in place (#2035).
- `anon` cannot call either selection and `authenticated` cannot trigger the run.

It asserts through `habit_reminder_is_due` / `habit_reminders_due` and
`habit_recovery_nudges_due` with a pinned `p_now`, because the cron functions themselves insert
notifications and post to the push webhook.

`agent_tasks_test.sql` (#1443, ADR-0184):

- A task row is owner-only in all four directions: the member creates and reads their
  own, another member reads nothing and cannot create or change one, and the tier
  ceiling refuses a row above 1.
- A task cannot be created without its zone or its next run, so no reminder exists
  without the zone it means.
- `public.users.timezone` defaults to `Asia/Damascus`; a member changes their own zone
  through the new column grant, cannot widen the profile row, and a task created
  before the change keeps the zone it snapshotted.
- Deleting the account removes its tasks (`auth.users` cascade).
- The file rolls back.

`agent_console_test.sql` (#1450, ADR-0184 decision 7):

- The deployment-wide run stop is a column on the config row, defaulting to off.
- A signed-in member has no update privilege on that column; the console writes it through the
  service-role repository behind the Admin adapter.
- The file rolls back.

`publish_news_digest_test.sql` (#602):

- A fresh day stores the stories the function was given, and the digest row carries that count.
- A run whose second story the table refuses rolls back the digest upsert, the delete of the previous
  stories and the count, so the day keeps exactly the digest a reader could see before it started.
- A successful re-run keeps the day's digest id, replaces its stories rather than appending, and sets
  `story_count` to what it stored.
- `anon` and `authenticated` cannot execute `publish_news_digest`; `service_role` can. It is
  `security definer` with a pinned `search_path`.

Its body was checked against the linked project inside a rolled-back transaction (the function, the
rollback path and the privileges), so only the pgTAP harness around it is unrehearsed.

`news_personal_digest_turns_test.sql` (#2253):

- The personal digest turn table, queue view and claim function are `service_role` only; neither a
  member nor `anon` can read them or call the claim RPC.
- The queue order puts a failed turn first, then a never-served reader, then the oldest confirmed
  completion (`generated` or `skipped`).
- Claiming the same reader-date twice increments `attempts` on one row, and a confirmed state
  without `completed_at` is refused.

`recurring_materialization_test.sql` (#618):

- Two recurring expenses with the same category, amount and day are two materialized rows, each
  carrying its own `client_id`.
- A hand-typed expense with the same user, category, amount and date does not suppress the
  recurring one.
- A second run in the same month adds nothing, and moving the recurring expense to another day of
  the same month does not either — the rows keep the date the first run gave them.
- An account on the free expense cap raises `PL001` and is skipped; the run returns normally and
  the next account in the loop is still materialized.
- A 31st-day recurring expense lands on the last day the month has.
- `anon` and `authenticated` cannot execute the materializer.

The `current_date` the function reads cannot be pinned, so the fixtures are anchored to whatever
month the suite runs in; the clamp assertion is a no-op arithmetic check in a 31-day month and a
real one in a shorter month.

## Status

Scaffolded 2026-09-17 and **not yet executed** — the CLI and a local stack were not
available when it was written. Expect the first run to need small adjustments. The
`is_admin()` assertions reflect behaviour verified directly against the project; the
certificate and `users` write assertions do not.

`plan_cap_enforcement_test.sql` was written the same way (2026-10-23, no Docker on the
writing machine), so treat its first run the same: the SQL it exercises is deployed by the
drift workflow on merge, but the assertions themselves are unrehearsed. Its #701 block is the
exception: the migration and those assertions ran against the linked project inside a
rolled-back transaction, so only the pgTAP harness around them is unrehearsed. The
news-source pair added on 2026-11-05 (the digest flag beside a grandfathered selection
succeeds, a seventh source on that row is still `PL001`) is in the same position: both
statements ran against the linked project's over-cap row inside a rolled-back transaction,
and `20261115120000` applied in full there the same way.

`habit_reminders_damascus_test.sql` (#604) is in the same position, with one difference: its
helper boundaries, its selection body and every fixture's statement shape were run against the
linked project as read-only queries (`db query`, `explain`), so the arithmetic and the columns are
verified. The pgTAP harness around them still needs `supabase test db`.

`recurring_materialization_test.sql` (#618) is the same: the migration's function body was created
and its `insert … on conflict (user_id, client_id)` planned against the linked project inside a
rolled-back transaction, and the deterministic `client_id` expression was evaluated there. The
fixtures (an `auth.users` row per owner, an expense list at the cap) still need a local stack.

`plan_reads_test.sql` was rehearsed against the linked project inside a rolled-back transaction
(the two function bodies, every assertion's arithmetic and the Admin exemption), so only the
pgTAP harness around it needs `supabase test db`.

`mcp_call_counter_test.sql` (#1226) is unrun like the rest: its fixtures mirror `plan_reads_test.sql`
(no Auth rows, the role switcher only around the seeding), and the only new shape is the
`generate_series` loop that spends the five free calls — if `plan(7)` and the run disagree, look
at that loop first, because `record_usage` is volatile and the subquery's evaluation order is what
the fifth call depends on.`chats_test.sql` (#843) is in the same position: no Docker on the writing machine, so the guard, the
policy and the fixtures are unrun. Its shapes mirror `plan_cap_enforcement_test.sql` (replica-role
fixtures, a rolled-back file, one `set local role authenticated` block), which is the closest
available rehearsal.

`chat_attachments_test.sql` (#815) is unrun for the same reason. It is the first assertion here
against `storage.objects`, so expect its first real run to need the storage triggers' own `NOT NULL`
columns filled in.

The #1378 cases in `chat_reports_test.sql` were rehearsed against the linked project inside a
rolled-back transaction: the replaced `report_chat_conversation` body, the outsider refusal with no
row, the stored peer, the direct-thread default and the group-thread null all ran, and a DO block
that raises does abort the same run, so a failed assertion would have shown. Only the pgTAP harness
around them is unrun.

`chat_attachment_allowances_test.sql` (#852) is unrun too. Its arithmetic is checked by hand in the
comments beside each assertion; the risk is the settings update between role switches, not the caps.
Its fixtures now carry `metadata->>'size'` for every object (#1077), which is the one thing the
trigger reads instead of the row's declared number — if a first run refuses with
`chat attachment size is unknown`, that is the fixture to look at.

`chat_drafts_test.sql` (#2420) is unrun for the same reason (no Docker). Its fixtures mirror
`chat_attachment_allowances_test.sql` (`metadata->>'size'` and the bucket's own object row); the parts
most likely to need a first-run adjustment are the storage object's imposed columns and the
`chat_thread_sweep_empty` scalar read.

`chat_attachment_sweep_test.sql` (#1701) is unrun for the same reason (no Docker). Its fixtures
mirror `chat_attachment_allowances_test.sql` (replica-role seeding, `metadata->>'size'`, a rolled-back
file); the parts most likely to need a first-run adjustment are the `set local role service_role`
block and the storage triggers' own `NOT NULL` columns on the two seeded objects.

`chat_participants_test.sql` (#840) is unrun for the same reason. The parts most likely to need a
first-run adjustment are the `current_user` owner check inside the guard (it compares against
`pg_class.relowner`, not a literal role name) and the direct pair keys the triggers write while the
file runs.

`community_follows_test.sql` (#1379) is unrun for the same reason (no Docker on the
writing machine). Its fixtures mirror `chat_reports_test.sql` (replica-role seeding, one
rolled-back file, assertions that name a role), and the grant assertions are the live
project's own `has_table_privilege` answers after the migration. If `plan(29)` and the
run disagree, the policy count and the two `following_feed` reads are the first places
to look.

`chat_direct_key_test.sql` (#841) is unrun too, and it seeds with the status trigger live instead of
`replica`, so the trigger writes the keys the file is about: if `plan(17)` and the run disagree, the
fixture order (two rows before the first assertion) is the place to look first.

`chat_groups_test.sql` (#814) is unrun for the same reason. The parts most likely to need a first-run
adjustment are the `generate_series` user fixtures (a `users` column the local stack fills that this
file does not) and the thirty-row invite loop, which relies on the advisory lock being transaction
scoped.

`agent_tasks_test.sql` (#1443) is unrun like the rest (no Docker on the writing
machine). Its fixtures mirror `recurring_materialization_test.sql` (an `auth.users` row per
owner, replica-role seeding, a rolled-back file). The two places a first run is most
likely to need an adjustment are the live `delete from auth.users` at the end, if the
local stack's own Auth tables make it heavier than a cascade, and the `users` UPDATE
policy, which is the live project's and not in this migration corpus.

`chat_agent_thread_test.sql` (#890, #2008) is unrun too, and it seeds with the cap trigger live. If
`plan(26)` and the run disagree, look first at the `try_thread` helper's stacked diagnostics — the
`CH001` assertions compare `state:detail` — and at the two role switches around the list read.

`permissive_select_policies_test.sql` (#1188) is in the same position: no Docker on the writing
machine, so the catalog counts and the read matrix are unrun. The expressions it asserts are the two
the merge in `20261116130000` writes, and the Admin assertion reads `app_settings.admin_emails` the
same way `rls_authorization_test.sql` does.

`mcp_catalog_search_test.sql` (#1268) is the first file here whose subject was rehearsed on the
linked project inside a rolled-back transaction: `drop expression` left the table's relfilenode
unchanged (25990) across 40,809 rows, the trigger wrote `vercel acme labs ...` for an overridden
row, the eleven existing overrides were backfilled, and the partial trigram index survived. The
pgTAP harness itself is unrun.

The #2035 additions to `habit_reminders_damascus_test.sql` and
`notifications_retention_test.sql` are unrun too (no Docker daemon on the writing machine). The
unique index, the `on conflict` target and the sweep's day predicates were checked against the
migration corpus and the drift/safety gates, but the new assertions in each file need
`supabase test db` to confirm their `plan()` counts and SQL state.

`deck_shares_test.sql` (#2317) covers the share link's access model: `anon` cannot read the table
or call the copy, the preview returns the snapshot without the owner, a second share rotates the
deck's single token, a revoked or rotated token answers nothing, a copy brings the live cards and
refuses a receiver already at the card ceiling, and the owner's revoke wipes the snapshot. It is
unrun too (no Docker daemon on the writing machine); its `plan()` count and the `PL001` refusal
need `supabase test db` to confirm.

`agent_turn_events_policy_test.sql` (#2635) covers the turn event buffer and its tail wake: the
table is published to `supabase_realtime`, a member reads events of a turn in their own thread, a
non-member reads none, a signed-in member cannot write the buffer, and `read_agent_turn_tail` is
service-role only and returns the event and turn state in one call. It is unrun locally like the
rest; its `plan(13)` count needs `supabase test db` on the replay stack to confirm.

`avatar_storage_references_server_owned_test.sql` (#2683) covers the server-owned `avatar_url`
columns: `authenticated` cannot write either storage reference, the member's other profile and
assistant columns stay writable, and `service_role` keeps the server's write path. It is unrun
locally like the rest; its `plan(23)` count needs `supabase test db` on the replay stack to confirm.

`profile_column_bounds_test.sql` (#2733) covers the database boundary for the member-writable
profile columns: `authenticated` has no UPDATE on `username` or `last_seen_at`, the profile
constraints refuse an invalid handle, an over-long name or bio, a valid name and bio still save,
the heartbeat RPC stamps `now()` for `auth.uid()` only, and `service_role` still writes a valid
handle. Its `plan(32)` count needs `supabase test db` on the replay stack to confirm.

## Worth adding next

- Positive paths: an allowlisted Admin can insert, update and delete a certificate
  (needs a disposable stack, since these write).
- A non-admin cannot update or delete an existing certificate.
- Consultation booking policies, which currently have RLS enabled with no policies.
