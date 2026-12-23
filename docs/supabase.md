# Supabase & Migrations

## Local development workflow

```bash
supabase start          # Start local stack
supabase db push        # Push local changes
supabase migration new  # Create new migration
```

## CI agent workflow (MCP connected)

When the agent has Supabase MCP access:

- Inspect live project: `list_tables`, `list_migrations`, `get_advisors`, logs
- Apply schema changes **only** through `apply_migration`
- **Mirror discipline:** `apply_migration` assigns the version timestamp itself — you cannot choose it, so the `name` you pass is only a suffix. Apply first, read the version back (`list_migrations`, or `select version, name from supabase_migrations.schema_migrations order by version desc limit 1`), then name the local file `<version>_<name>.sql`. The recorded `statements` contain only the SQL you passed, not the file's comment header, so the repo file is deliberately richer than the remote history. Drift here is silent — compare the two lists by version.

## Agent verification (local CLI)

MCP is not required for the live checks. `supabase` is a devDependency, so `npx supabase` works from the repo root, and the project is already linked (`supabase/.temp/project-ref` holds the ref; the whole `.temp/` is gitignored):

```bash
npx supabase migration list --linked        # repo files vs the project's recorded versions
npx supabase db push --linked --dry-run     # exactly what a merge would apply
npx supabase db query --linked "select ..." # or -f <file.sql>; runs through the Management API
npx supabase db advisors --linked           # security + performance, the `get_advisors` equivalent
```

`db query` is how an acceptance criterion gets checked against reality — a function's `prosecdef`/`proconfig`/`proacl`, a `cron.job` row, row counts — and `db advisors --type security` is the advisor run. Use `npx supabase` rather than a global install: it runs the version pinned in `package.json`, which is the version CI pins too.

A merged migration needs no hand-applying: the merge **is** the apply. The Supabase GitHub integration applies it on the push to `main`; the drift workflow is ordered plan → vet → wait → verify (see "Applying" below), so what is left to the agent after a merge is the verification, not the apply.

## Migrations convention

- Incremental timestamped files in `supabase/migrations/`, applied in filename order
- **Never edit an applied migration**
- **A new file takes a version after every one already recorded.** The stamps are a sequence, not a
  calendar — `20261115120000` was applied on 2026-11-10 — so the number to beat is the project's
  newest, not the hour you are writing in. `supabase db push` refuses a file that sorts behind it
  ("inserted before the last migration on remote database") and names it with `--include-all`, which
  is not the answer: renumber the file. `scripts/check-migration-drift.mjs` fails a pull request that
  adds one (`outOfOrderPending`), so it is caught before the merge.
- The first migration (`20260718105449`) carries the base schema — `posts`, `users`, `categories`, `expenses`, `habits`, `habit_logs`, `short_links`, `analytics_events`, the `post_status` enum and `handle_new_user` — so replaying the directory onto an empty stack rebuilds a database (`.github/workflows/db-replay.yml`). Its body was the one rewrite the history got, once; from here the history is append-only and a new change is a new file (ADR-0274)
- Prefer additive, reversible migrations; include a rollback note in the PR body
- A migration that creates a table, view or sequence in `public` grants the roles that need it in the
  same file — see [New public objects need explicit grants](#new-public-objects-need-explicit-grants)

## New public objects need explicit grants

Since **2026-10-30** Supabase no longer applies its default grants to objects created in the `public`
schema. A new table, view or sequence is reachable through the Data API only if the migration grants
the role itself; without one, every request — including through the service-role client — fails with
`42501 permission denied`. Existing tables keep the grants they already have, so nothing needs to be
backfilled. A from-scratch replay is how CI proves the history
(`.github/workflows/db-replay.yml`), so a grant is asserted by replaying the file, not inherited from
the project's defaults.

- **RLS is not access control.** Policies choose rows; grants decide whether the role reaches the
  object at all. A table with perfect policies and no grant is invisible. The stale default ACL
  rows from before 2026-10-30 are cleared by 20261224000000, and the same migration strips
  TRUNCATE, REFERENCES, TRIGGER and MAINTAIN from `anon`/`authenticated` on the existing tables:
  RLS does not apply to TRUNCATE, so the privilege itself has to go (#1741). The platform owner's
  (`supabase_admin`) default-ACL row is the one a migration may not be able to change; where the
  grantor is not manageable the migration reports it instead of failing.
- **A function a policy calls needs `execute` for the calling role.** A policy expression runs with
  the privileges of whoever queries the table, so `security definer` on the helper decides whose
  rights its body runs with, not who may call it. Revoking execute from `authenticated` leaves the
  policy — and every read or write it guards — failing with
  `42501 permission denied for function ...` before RLS decides anything (the chats #811 regression).
- **`service_role` needs a grant too.** It bypasses row level security, not privileges. A server-written
  table without `grant all ... to service_role` fails on its first write from the admin client, a cron
  job or a workflow.
- Grant only what the object serves:

```sql
-- public read, server writes (the news digest)
grant select on public.news_digests to anon, authenticated;
grant all on public.news_digests to service_role;

-- signed-in users read and write their own rows
grant select, insert, update, delete on public.quran_bookmarks to authenticated;

-- views read like tables; sequences have their own grant (only `serial`, not `identity`)
grant select on public.widget_summary to anon, authenticated;
grant usage, select on sequence public.widgets_id_seq to authenticated;
```

The gate runs in three places: `scripts/check-migration-grants.mjs` and
`scripts/check-migration-safety-pr.mjs` vet the migrations a pull request adds or edits (grants and
destructive statements respectively), and `scripts/check-migration-safety.mjs` applies the same
rules to the pending migrations before anything is applied unattended. All three read files only.
An `apply_migration` through MCP bypasses them, so the grant and any replacement declaration belong
in the statement list applied there **and** in the mirrored file.

## Drift check and apply

`supabase/migrations/` and the linked project's `supabase_migrations.schema_migrations` are compared
in CI: `.github/workflows/migration-drift.yml` runs `scripts/check-migration-drift.mjs` on pull
requests and pushes that touch migrations, nightly, and on demand. A pull-request run is only a
check; every other run also reconciles one `opencode:alert` tracking issue — it opens when the job
fails (an out-of-band `apply_migration` has no pull request here to comment on) and closes it as soon
as the two sides agree again. Run it by hand with the two variables the agent workflows already use:

```bash
SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=... npm run check:migrations
```

A version two files claim is refused before anything is compared, but that check sees one tree: two
branches can each be clean and still add different files under one version, which is what happened on
#2432 and #2424 — the integration recorded the version once, skipped the other file, and the merged
deploy wrote columns production never had (#2435). The pull request's workflow therefore also runs
`npm run check:migrations:collisions`, which reads the other open pull requests and fails on a shared
version with a different file name.

It fails in both directions, and says which one it found:

| Finding                                                | What it means                                                                                                                                                                                | What to do                                                                                                                                                              |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A file the project has no version for                  | Production is behind the repo, so deployed code may expect schema that is not there. On a pull request this is a notice — the integration applies what the pull request adds after the merge | On `main` the integration applies it and the job waits for that check; to recover, dispatch with `apply: true` or run `supabase db push` by hand, then re-run the check |
| A pending file that sorts before the project's newest  | `supabase db push` will not insert history in the middle of the list it has written past, so the file never applies — on a pull request this is a failure, not a notice                      | Rename the file to a version after the project's newest and push; nothing else applies it                                                                               |
| A recorded version with no file                        | Production is ahead: schema or a policy was applied out of band, unreviewed, with no migration file to roll it back                                                                          | Add the file the project is missing, or, once you have decided production is wrong, revert the record with `supabase migration repair --status reverted <version>`      |
| It cannot read the history (non-2xx, or an empty list) | Wrong `SUPABASE_PROJECT_REF`, an expired token, or a changed API shape                                                                                                                       | Fix the credential. The check deliberately refuses to report "in sync" when it cannot look                                                                              |

### Applying

On `main` the job is ordered plan → vet → wait → verify, so a migration that was merged (and
therefore reviewed) still lands in production without anyone driving it:

- **Plan:** `supabase db push --linked --dry-run` prints exactly what a merge would apply. It needs
  nothing but `SUPABASE_ACCESS_TOKEN`, and it reports rather than gates.
- **Vet:** `scripts/check-migration-safety.mjs` reads the pending files and refuses the whole run if
  any of them drops a table or column, truncates, turns row level security off, writes to `auth.users`
  or Storage, drops an object it does not recreate, or deletes rows without a `WHERE`. A dropped
  policy counts as recreated when the same file creates a policy on the same table — the shape of a
  merge that folds two permissive policies into one. A drop replaced by a _different kind_ of object
  is declared in the file (below) rather than guessed. Those are the entries in "Forbidden without
  explicit human approval" below; they stay pending, and a person reads the file and applies it with
  `supabase db push` after approving it. `scripts/check-migration-safety-pr.mjs` runs the same rules
  on the pull request's changed files, and a refusal here is published in the drift alert instead of
  hiding the drift check — the job still verifies, so the alert says whether the files landed.
- **Apply:** the Supabase GitHub integration applies the pending files on the push to `main` and is
  the only applier there. This workflow used to run `supabase db push --linked --yes` on that push
  too; two appliers raced on `supabase_migrations.schema_migrations` and the loser died with
  `23505 duplicate key value violates unique constraint "schema_migrations_pkey"`. The Supabase
  Preview check on commit `97f39d4` (2026-11-22) lost that race to `20261225000000` after CI's
  apply had recorded the version. Applying from this workflow is now a manual recovery
  (`workflow_dispatch` with `apply: true`), still with `SUPABASE_ACCESS_TOKEN` — enough for the CLI
  to mint a login role — and `SUPABASE_DB_PASSWORD` when the repository has one.
- **Wait:** on a push the workflow waits for the integration's `Supabase Preview` check to finish,
  so the verify step never reads a history the applier has yet to write. A failed or missing check
  is not papered over: it leaves the migration pending and the strict verify fails.
- **Verify:** the drift check runs strictly afterwards, so "it applied" is not a claim: the project's
  recorded versions are read back and compared.

**A branch that reads a new column is red until the project has it.** The build prerenders routes
that read through the admin client (`/community`, for one), so a pull request whose code filters on a
column the linked project does not have yet fails `Build` — and the offline suite too, on the pages
those reads feed — with `column users.<name> does not exist` (`42703`). A pull-request drift run only
notices the pending file. Apply it by hand before expecting green:

```bash
npx supabase db push --linked --dry-run   # what a merge would apply
npx supabase db push --linked --yes
```

The merge is still what applies a migration nobody applied early; doing it on the branch only moves
the same reviewed file earlier, and the `main` run finds nothing left to do.

`workflow_dispatch` takes `project-ref` (compare against another project) and `apply` (apply now
rather than wait for the next push). The alert path is drillable without touching production:
`gh workflow run 'Migration Drift' -f project-ref=<a ref that does not exist>` opens the tracking
issue, and a second dispatch with no input closes it.

A file the project must never have goes into `KNOWN_LOCAL_ONLY`, and an
intentional project-only version into `KNOWN_REMOTE_ONLY` — both at the top of the
drift script, next to the reason. Neither list holds anything today. One caveat
learned the hard way: `supabase db push` refuses to run at all when the project
records a version the repo has no file for, so the answer to an orphaned version
is a file at that version rather than an entry in `KNOWN_REMOTE_ONLY`. The lists
are for the detector, and the CLI has its own opinion. The first run (PR #217,
2026-10-14) compared 108 repo files against 108 recorded versions and found no
asymmetry, the base-schema stub included. The check compares version ids
only, so editing an applied migration stays invisible to it: this is a detector,
not a review. See ADR 0040 (the check) and ADR 0041 (the apply).

## Forbidden without explicit human approval

- Destructive DDL (`DROP TABLE/COLUMN`, `TRUNCATE`)
- Disabling or weakening RLS
- Modifying `auth.users` data
- Storage bucket changes
- Data backfills over user tables

A drop that removes one kind of object because a different kind now enforces the same rule — ADR-0113
retires a trigger and its function in favour of a partial unique index — declares that replacement
directly above the drop:

```sql
-- @safety-replace: private.enforce_one_agent_thread() -> chat_agent_general_thread_idx (ADR-0113)
drop function if exists private.enforce_one_agent_thread();
```

The vet honours the declaration only when it names the exact dropped object, carries a reason, and
the replacement is created by the same file. A vague, misplaced or mismatched declaration leaves the
refusal in place; the gate does not try to judge SQL equivalence on its own (ADR-0236).

## Attachment allowances (Free-plan period)

Chat attachments are capped on the server while both providers are on Free: Supabase gives a
project **1 GB of file storage in total** and Vercel Hobby caps CPU at 4 hours, and one 24 MB file
would be 2.4% of that storage. Text is not the pressure point (~1 KB per message with its indexes),
so the caps are on files (ADR-0113, #852).

| Lever              | Free                                  | After Pro |
| ------------------ | ------------------------------------- | --------- |
| Per file           | 10 MB                                 | 25 MB     |
| Per member per day | 50 MB, reset at Damascus midnight     | none      |
| Per member total   | 100 MB                                | 1 GB      |
| Project total      | 500 MB — files refuse, text continues | —         |

- The four numbers are columns on the `app_settings` singleton (`chat_attachment_file_bytes`,
  `…_daily_bytes`, `…_member_bytes`, `…_project_bytes`), so raising them after Pro is one `update`
  — no deploy, no migration. `private.enforce_chat_attachment_quota` reads them on every insert and
  answers `53400` with a distinct sentence per cap; `public.chat_attachment_allowance()` is what the
  composer draws.
- **The bucket is the exception**: Storage enforces `file_size_limit` from the bucket row, which
  cannot read `app_settings`. Raising the per-file cap therefore needs a migration that updates
  `storage.buckets` alongside the setting.
- The 25 MB in `shared/contracts/chat.ts` (`CHAT_ATTACHMENT_MAX_BYTES`) is the absolute ceiling a
  deployment may configure, not the effective cap.

## Storage allowances

Each bucket the product writes has two storage meters: 100 MB per member and
500 MB project-wide (issue #1691 for `post-images`, #2028 for the other two). The numbers are
columns on `app_settings` (`avatar_*`, `post_image_*`, `chat_attachment_*_member_bytes` and
`*_project_bytes`); the bucket's `file_size_limit` still bounds one file, these bound the count.
`private.storage_bucket_quotas` is the row-per-bucket registry of which pair a bucket reads, and
`npm run check:storage-quotas` fails a pull request that adds a writable bucket without a row.

One trigger, `private.enforce_storage_quota`, fires on `storage.objects` when Storage records an
object's size (insert, metadata update and delete), so the bytes it counts are the ones Storage kept
rather than the upload's declared size. It keeps `public.storage_bucket_usage(bucket_id, owner_key,
bytes)` in step in the same transaction, with one atomic upsert per counter row — no full-bucket sum
and no bucket-wide advisory lock (#2618). `public.chat_attachment_usage` is the matching meter for
`public.chat_attachments`, so `public.chat_attachment_allowance()` reads three counter rows instead
of summing the table. An over-ceiling write raises errcode `53400`, and the service's own check is
the preflight that turns that refusal into the member's sentence: `public.post_image_allowance()`
for images, and the chat allowance for attachments.

`public.reconcile_storage_quotas()` compares both counters with `storage.objects` and
`chat_attachments` and returns a `mismatch_count` plus detail rows; the nightly
`storage-quota-reconcile` cron runs `public.sweep_storage_quota_counters()`, which prunes old daily
counter rows and returns the same count. `public.rebuild_storage_usage_counters()` recomputes the
counters from the ledgers (the cutover migration calls it to seed existing rows).

`chat-attachments` is the one bucket the browser uploads into directly, so for it the trigger —
not the route — is the boundary. `avatars` and `post-images` have no permissive INSERT policy
since #2357: their services bound the pixels and write with the service role, because a 12 MP
ceiling that lives only in a route is skipped by the same client that can reach the bucket. A
restrictive INSERT policy refuses those two bucket ids to `authenticated` even if a permissive
policy is added back. The byte trigger still fires for the server's writes. `post-images` objects
are removed when the post that referenced them is tombstoned or its cover changes.

## Operations

- **pgvector:** `agent_memory_embeddings_1024` holds one vector per saved fact, in
  `extensions.vector(1024)` (20261210120000, ADR-0185 decision 6, ADR-0200). The
  width is the generation: a model of another width is a new table and
  `npm run embeddings:backfill`, never an in-place reindex, and until the new
  table exists the embedding path stays off with one operator warning. The
  pending view, `agent_embedding_pending`, is the one definition of "waiting",
  including a fact edited after its vector was built. The 1536 generation
  (`agent_memory_embeddings`) and its function are gone, dropped by
  20261211120000 once the backfill reported `done` and a person approved it
  (#1554); `agent_memory_forget` and `agent_memory_forget_thread` were rewritten
  in the same file, because a body that still named the old table would have
  failed at the forget buttons.

- **Advisors:** Run `supabase_get_advisors` (security + performance) after schema changes
- **Deliberate advisor findings:** `unindexed_foreign_keys` names the `user_id` columns on `training_applications`, `consultation_bookings`, `project_requests` and `retainers`. They carry no index on purpose — nothing reads them yet (ADR-0005), and an index only pays for reads. `training_applications` dedupes on its own `user_id`, so if that ever becomes slow, index all four together rather than only the newest two. `rate_sync_runs.snapshot_id`
  was listed here for the same reason — written once per sync, read by status and recency, never by
  snapshot — and 20261031180000 indexed it with the rest of the list (#738): a parent-side scan is a
  scan whether or not a read orders by the column. No read filters on it and nothing deletes a
  snapshot today, so it is write-only cost; drop it if that ever matters more than covering the whole
  advisor list. `idx_rate_sync_runs_started_at` is the one deliberate `unused_index`: the health read
  (`getLastSuccessfulRun`) filters on `status` and orders by `finished_at`, which
  `idx_rate_sync_runs_status_finished` now serves, but `started_at` is still selected and mapped into
  `RateSyncRun`, and dropping the index alone is a destructive statement the apply gate keeps behind
  a human (20261019130000).
- **Deliberate security advisories:**
  - `extension_in_public` for `pg_trgm` — fixed by moving it to the non-exposed `extensions`
    schema (20261011110000); relocatable, and the ILIKE GIN indexes reference `gin_trgm_ops`
    by OID so they are unaffected.
  - `extension_in_public` for `pg_net` — **not** relocatable (`extrelocatable = false`; its
    functions already live in the non-exposed `net` schema), so an `ALTER EXTENSION ... SET SCHEMA`
    move fails and the issue's proposed relocation is not an option. Moving it would also risk the
    habit-reminder and workflow-dispatch webhooks that call `net.http_post`. 20260917082727 and
    20261224000000 revoke `EXECUTE` from `public`/`anon`/`authenticated`, but that revoke only warns:
    `supabase_admin` owns the functions and the migration role is neither that owner nor a
    superuser, and Supabase does not grant a per-project override — the grants are required by
    pg_net's worker and by pg_cron and Database Webhooks, and return when the extension is created,
    on a major Postgres upgrade, or when Database Webhooks are enabled (support SU-594179,
    2026-12-13). The boundary is the reachable one: `net` is not an exposed schema, the four
    `public` wrappers are SECURITY DEFINER and closed to `anon`/`authenticated` (asserted by the
    pgTAP suite), and any role with LOGIN can use `pg_net` while installed, so credentials sent
    through it are the boundary. The extension is used by cron jobs and Database Webhooks, so
    dropping it is not an option.
  - `authenticated_security_definer_function_executable` — resolved where it mattered:
    - `public.is_admin()` moved to the non-exposed `private` schema (20261011130000), so the
      `/rpc/is_admin` route is gone; the three certificate policies call `private.is_admin()`.
    - the SpendTrack aggregates (`get_total_expenses`, `get_daily_totals`,
      `get_category_breakdown`) switched to `SECURITY INVOKER` (20261011120000) — they are only
      ever called with the user-scoped session client and their RLS is own-row ("own + defaults"
      for categories), so the existing `auth.uid()` guard keeps results identical without the
      definer bypass.
    - `list_available_consultation_slots` is the one remaining, deliberate finding: it **must**
      stay `SECURITY DEFINER` because it reads `consultation_booking_slots`, which has RLS
      enabled with no policies (deny-all), so an `INVOKER` version would treat every slot as
      free. It is the booking flow's client read and is revoked from `anon`/`public`.
  - `anon_security_definer_function_executable` on `post_engagement_counts` and
    `follow_counts` is deliberate (20261220000000, #1690). Both edge tables are ungranted
    to `anon`, so a signed-out feed card or profile header can only draw the number
    through a definer function; revoking the grant would delete the feature. Each body
    now filters to the public projection - a published, community-visible, live post
    and a verified, unhidden member - and
    `supabase/tests/counter_rpc_visibility_test.sql` asserts both directions.
  - `auth_leaked_password_protection` — **cannot be enabled on the current plan.** Supabase's
    HaveIBeenPwned check is Pro-plan-and-up only (the Management API rejects
    `password_hibp_enabled` with "available on Pro Plans and up"). The app enforces the check
    itself instead (`backend/clients/password-breach.ts`, HIBP k-anonymity, applied at signup
    and password set, gated by `passwordBreachCheckEnabled`). Re-evaluate if the project moves
    to Pro.
- **RLS testing:** Verify policies with `supabase list_tables verbose=true`
- **Edge functions:** `supabase functions deploy <name>` (`verify_jwt=true` by default)
- **Backups/Point-in-time:** the free plan has neither — see [Backup and restore](#backup-and-restore)

## Backup and restore

The production project is on the free plan. Supabase backs up Pro, Team and
Enterprise projects daily and sells PITR as an add-on; on this project the
Management API reports `backups: []` and `pitr_enabled: false` (measured
2026-11-21, #1700). There is no platform restore point. The recovery contract
is the artifact plus a drill, not a plan in prose.

**Artifact.** `.github/workflows/database-backup.yml` runs daily at 02:00 UTC.
With CLI v3 it uses `--remote=<project ref>` and `SUPABASE_ACCESS_TOKEN` — the
CLI mints a temporary login role, so no database-password secret is needed —
and writes five files: `roles.sql`, `schema.sql`, `data.sql` (COPY data), and
the `supabase_migrations` schema and data. `scripts/source-row-counts.mjs`
queries the live row counts for the five tracked tables immediately before and
after the dump through the Management API with the scoped access token — no
database password, and no RLS-filtered read-only role — so the snapshot has a
measured window. `scripts/verify-database-dump.mjs` fails the run when any file
is missing or below its size floor, when a tracked table is absent, when
`users` or the migration history is empty, or when a dumped count falls outside
that source window. The sanity minimums and the table list live in
`scripts/backup-contract.mjs`; business volume is deliberately not a gate. On
2026-11-30 the first scheduled run failed because the 2026-11-21 volume floors
(10,000 notifications, 5 attachments) no longer held after the retention sweep
(#1817) and attachment sweep (#1708) left 90 and 1 rows; those were legitimate
deletions, not a bad dump. The verified directory is compressed, uploaded
to a dedicated R2 bucket under `database/`, and checked by re-downloading it.
A failed upload is a red job with a Telegram notice. The verified manifest is
also published as a workflow artifact (`database-backup-manifest`), which is how
the drill finds the newest archive: `GITHUB_TOKEN` cannot write repository
variables, and the scoped R2 token cannot list objects. Thirty-day retention comes
from an R2 **lifecycle rule** on the bucket — prefix `database/`, expire objects
after 30 days — set up once in the dashboard, and it is the only pruning path:
the workflow does not try to prune, because the scoped token's list call fails
on R2 (`NoSuchKey` on `ListObjectsV2`).

**One-time setup.** Create a dedicated R2 bucket (not the audio bucket), mint a
token scoped to object read/write under `database/`, and add the
secrets `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and
`R2_BACKUP_BUCKET`. The drill also needs `SCRATCH_DB_URL`. Until they exist the
jobs fail closed rather than report a backup that was never stored.

**Recovery point.** Rows have a 24-hour RPO at this size: the newest successful
daily dump is the restore point. Storage bytes are outside that contract — see
the Storage decision below.

**Storage RPO — decision.** Database dumps never contain Storage objects. The
four buckets `avatars`, `post-images`, `android` and `chat-attachments` are
outside every backup, paid or free. The derived `chat-attachment-views` page
pictures are outside the backup too, and losing them costs only a re-render on
the next view. Their bytes may be lost: the RPO for objects is unbounded, and
this is accepted at the current scale. Concretely, a
restored `chat_attachments` row whose object is gone shows the message with a
file that will not open; the nightly sweep does not remove the row because its
path is still referenced. A periodic copy of those four buckets would be an
addition to this contract, with its own recorded RPO — it is not a substitute
for the drill.

**Restore procedure.** Never restore into production.

1. Create a scratch Supabase project and get its direct Postgres connection
   string. Enable the extensions and Database Webhooks the source uses.
2. If Vault or pgsodium columns are in use, copy the root encryption key from
   the source **before** pausing or deleting it: read it with
   `GET https://api.supabase.com/v1/projects/$OLD_REF/pgsodium` and write the
   same 64-character hex value to the new project with `PUT .../pgsodium`.
   Backups hold ciphertext, not the key.
3. Download the newest archive from R2 and unpack it into a directory.
4. Empty the scratch project, but only where the drill owns the objects. Drop
   the schemas the dump **creates** (`public`, the app schemas, `supabase_migrations`)
   with `CASCADE`, then re-create and re-grant `public` and drop the roles
   `roles.sql` will create. Do **not** drop `auth` or `storage`: Supabase's admin
   roles own them and psql refuses (`must be owner of schema auth`, #1954). Their
   tables are emptied by truncation between the two files of step 5 instead.
   `node scripts/restore-database.mjs` does all of this itself, reading both sets
   out of the artifact, so the manual version is only for a hand restore:
5. Replay the dump with psql, in this order:

   ```sh
   psql --single-transaction --variable ON_ERROR_STOP=1 \
     --file roles.sql --file schema.sql \
     --command 'TRUNCATE TABLE auth.flow_state, auth.users, storage.objects CASCADE' \
     --command 'SET session_replication_role = replica' \
     --file data.sql --dbname "$SCRATCH_DB_URL"

   psql --single-transaction --variable ON_ERROR_STOP=1 \
     --file history_schema.sql --file history_data.sql --dbname "$SCRATCH_DB_URL"
   ```

   The truncate list is every table `data.sql` copies into whose schema the
   artifact did not create — `auth`, `storage` and their siblings — because
   those tables survive step 4 and otherwise collide on a second run.

6. Verify with `node scripts/restore-database.mjs --dir <dir> --db-url "$SCRATCH_DB_URL"`.
   It replays the same files, compares every restored count against the
   artifact's manifest and its floor, and exits non-zero on any mismatch. The
   monthly `.github/workflows/database-restore-drill.yml` runs this end to end
   and records the pass date and duration in its job summary.
7. Custom roles with `LOGIN` need new passwords after a restore — backups do
   not store them. Supabase handles its own Realtime slot on a platform restore;
   for a logical restore, re-enable the Database publications the app needs.
   If `roles.sql` grants `postgres` to `cli_login_postgres` and psql refuses,
   remove that one grant line and let the CLI recreate the role.

**Measured RTO.** The first live drill passed on 2026-11-21, replaying artifact
`royaraqamia-db-20261121T170859Z.tar.gz` into the scratch project ([run
44929568366](https://github.com/royaraqamia/royaraqamia/actions/runs/44929568366)).
The psql replay plus row-count verification took **276s**; the whole job,
including download and database reset, took **4m58s**. Restored counts matched
the artifact exactly: `public.users` 24, `public.notifications` 11225,
`public.chat_messages` 97, `public.chat_attachments` 8 and
`supabase_migrations.schema_migrations` 257.

That first run needed an empty scratch project. The drill that could run twice
came on 2026-11-27 ([run
46042292094](https://github.com/royaraqamia/royaraqamia/actions/runs/46042292094)):
it reset `private`, `public` and `supabase_migrations`, truncated the
platform-owned tables, replayed the same artifact in **174s** with the same
counts, and finished the whole job in **3m30s** — against a scratch project that
already held the 2026-11-21 restore, which is the case the old reset could not
handle (#1954). The monthly drill replaces this record only when another green
run produces it.

## Data & access control

- Database: Supabase (PostgreSQL 17, Auth, Storage, Realtime)
- RLS on tables; admin-only writes via `ADMIN_EMAILS` allowlist + `backend/shared/admin-validator`
- Service-role key is server-only, never in the browser
