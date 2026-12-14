# Commands & Deployment

## Development commands

| Command                                     | Purpose                                                                                                                                                                                                                                                                                            |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm ci`                                    | Install deps (clean install)                                                                                                                                                                                                                                                                       |
| `npx tsc --noEmit`                          | Type check                                                                                                                                                                                                                                                                                         |
| `npm run lint` / `npm run lint:fix`         | ESLint / auto-fix                                                                                                                                                                                                                                                                                  |
| `npx prettier --check .` / `npm run format` | Format check / write                                                                                                                                                                                                                                                                               |
| `npm test`                                  | Unit tests (Vitest, single run)                                                                                                                                                                                                                                                                    |
| `npm run test:watch`                        | Unit tests (watch mode)                                                                                                                                                                                                                                                                            |
| `npx vitest run <path>`                     | Single test file                                                                                                                                                                                                                                                                                   |
| `npm run build`                             | Full build (wasm engine → icons → version → tsc → next build). Requires `NEXT_PUBLIC_WHATSAPP_PHONE`                                                                                                                                                                                               |
| `npm run check:env-docs`                    | Env docs check                                                                                                                                                                                                                                                                                     |
| `npm run check:runner-permissions`          | Proves no permission prompt is reachable in a headless run: replays OpenCode's last-match-wins evaluation against the CLI's defaults and fails on an `ask` (ADR-0142). Also the `Code Quality` workflow                                                                                            |
| `npm run check:arabic`                      | Arabic spelling and diacritic order: source and docs are NFC and write «جاري» with a final ya, so one word cannot be spelled two ways (`npm run fix:arabic` rewrites). Also the `Code Quality` workflow (ADR 0063)                                                                                 |
| `npm run check:migrations`                  | Migration drift check: `supabase/migrations/` vs the linked project (needs `SUPABASE_ACCESS_TOKEN` + `SUPABASE_PROJECT_REF`; see `docs/supabase.md`). Also the `Migration Drift` workflow                                                                                                          |
| `npm run check:migrations:safety`           | Vets the migrations the project has not recorded, and refuses the destructive ones: what the workflow runs before applying anything unattended (ADR 0041)                                                                                                                                          |
| `npm run check:grants`                      | Compares the live `public` ACL with the generated `security/grant-baseline.json` through the Management API (needs `SUPABASE_ACCESS_TOKEN` + `SUPABASE_PROJECT_REF`); pending migrations' GRANTs and REVOKEs are simulated. Also the `Repo Checks` workflow (#1823)                                |
| `npm run grants:generate`                   | Rewrite `security/grant-baseline.json` from the live ACL after a grant change (`--from <snapshot.json>` accepts a captured `{ versions, grants }` snapshot)                                                                                                                                        |
| `npm run embeddings:backfill`               | Embeds the saved facts that have no vector, or a vector older than the fact: batched, idempotent and resumable (`--batches`, `--batch`). Empty `AI_EMBEDDING_MODEL` reports the queue and writes nothing, so recall stays lexical (ADR-0185, #1425)                                                |
| `npm run perf:cost`                         | Day A vs day B query means and the origin's rate, latency and memory, on one surface (needs `SUPABASE_URL` + service role; see `docs/performance.md`)                                                                                                                                              |
| `npm run perf:baseline`                     | Shipped-weight report + budget status (needs `npm run build`; see `docs/performance.md`)                                                                                                                                                                                                           |
| `npm run perf:check`                        | Same, but exits 1 on a budget breach (the blocking weight gate in CI)                                                                                                                                                                                                                              |
| `npm run perf:weight:report`                | Prices every surface from the deployed origin, report only; the daily Live Weight Audit records it and files drift (#2071)                                                                                                                                                                         |
| `npm run perf:weight`                       | Same with `--check`, for a deliberate local drill - not a pull-request gate (#2071)                                                                                                                                                                                                                |
| `npm run check:edge`                        | Edge cache: public paths are `HIT`, private paths are never cached — see `docs/edge-cache.md`                                                                                                                                                                                                      |
| `npm run ingress:refresh`                   | The origin's ingress allowlist, fetched from Cloudflare's `ips-v4`/`ips-v6` and rendered into `deploy/vps/cloudflare.caddy` and `cloudflare-ufw.sh`; `-- --check` compares offline. A range change is a reviewed diff (ADR-0231, `docs/agents/vps-deploy.md`)                                      |
| `npm run perf:baseline:update`              | Re-record `perf/baseline.json` after an intended change                                                                                                                                                                                                                                            |
| `npm run android:apk`                       | Debug APK (syncs the native project first) — see `docs/mobile/android-shell.md`                                                                                                                                                                                                                    |
| `npm run native:build`                      | Compile the app target's documents into `capacitor-web/`, then enforce the recorded asset budget — see `docs/mobile/bundled-app.md`                                                                                                                                                                |
| `npm run native:budget`                     | Raise the app target's asset ceiling to what `capacitor-web/` measures now (a deliberate change)                                                                                                                                                                                                   |
| `npm run check:native-manifest`             | The app target's route list against the plan, the routes Next serves and its entry documents                                                                                                                                                                                                       |
| `npm run check:native-graph`                | Refuse an app entry that reaches a server-only module, a cookie read, a `searchParams` read or a Server Action                                                                                                                                                                                     |
| `npm run check:native-release`              | Refuse a release whose `/` is the diagnostics instrument, or one that lost it — run by `android:release`, `android:aab`, `android:publish` and the release workflow; the panel ships unlinked, behind the `/account` version-line gesture                                                          |
| `npm run android:test`                      | The shell's JVM unit tests: the update decision and the download — no device needed (ADR-0043, ADR-0044)                                                                                                                                                                                           |
| `npm run android:launch`                    | The app's own first frame on an attached device: cold and warm `am start -W` runs against the 400/300 ms budgets, `--device`, `--runs`, `--no-budget` — see `docs/mobile/native-app.md`                                                                                                            |
| `npm run android:crash-drill`               | Crashes a debug build on purpose, then reads the report it queued back over adb - see `docs/mobile/crash-reports.md`                                                                                                                                                                               |
| `npm run android:profile`                   | Regenerates the shell's own baseline profile on the managed emulator and copies it into `android/app/src/release/generated/baselineProfiles/`; commit the result — see `docs/mobile/native-app.md`                                                                                                 |
| `npm run android:shell-version`             | Read the shell's version; `-- --bump [--major\|--minor\|--patch]` writes one by hand, `-- --check <ref>` is what CI runs (ADR-0043, ADR-0090)                                                                                                                                                      |
| `npm run android:release-plan`              | What the next Android cut would release now, and why — read-only (ADR-0090)                                                                                                                                                                                                                        |
| `npm run android:release`                   | Signed release APK                                                                                                                                                                                                                                                                                 |
| `npm run android:publish`                   | The release APK + `public/android/latest.json` stamped from the file itself, uploaded to the storage bucket the site serves from and to its own release `android-<version>`; `--verdict` asks whether there is anything to publish, `--json` is how `Shell Release` runs it (ADR-0044 to ADR-0047) |
| `npm run android:aab`                       | Signed App Bundle for a Play upload                                                                                                                                                                                                                                                                |

`Android Release` (`.github/workflows/android-release.yml`) publishes one APK for the whole batch of
native changes, and only when it is dispatched by hand — it has no schedule (ADR-0090 amendment). It
grades the batch, folds the notes, runs the JVM tests, builds and signs, uploads the asset, downloads
and hashes it, creates the release, and commits the version, the notes, the changelog and the manifest
together. With no native change since the last release a dispatch publishes nothing. See
`docs/mobile/android-shell.md`.

`News Source Smoke` (`.github/workflows/news-source-smoke.yml`) is the one job that writes to the
deployment on purpose: it signs up two disposable readers, exercises the private-source RPCs, the plan
cap and the RLS policies through the real API, and deletes them. Run it after a migration that touches
news sources lands — `gh workflow run 'News Source Smoke' -f confirm=run` (ADR-0106).

## Runtime metrics

Field Web Vitals have no reporter at the moment: Vercel Speed Insights went with
the origin move to Render (ADR-0174, #1498). Budget and ceilings stay where they
were — `perf/runtime-budget.json`, explained in `docs/performance.md`.

## E2E tests

- `npm run test:e2e` — Playwright (needs `E2E_TEST_EMAIL` + `E2E_TEST_PASSWORD`)
- `PUBLIC_OFFLINE_E2E=1 npx playwright test e2e/responsive-offline.spec.ts` — offline breakpoint
  matrix (320/375/428/768 px, one Playwright project each; needs `npm run build && npm run start`)
- `CI=true SW_UPDATE_E2E=1 npx playwright test e2e/sw-update.spec.ts` — worker-update channel
  (ADR-0134, ADR-0171; needs a production build, which `CI=true` makes Playwright perform). It also runs in
  the `E2E: Worker Swap` workflow, on pull requests that touch the worker, the update watcher or
  `generate-icons.mjs`. Note that `CI=true` also makes `prebuild` write
  `backend/config/generated/app-version.ts`; restore it (`git checkout -- backend/config/generated`) before committing.
- `npx playwright test e2e/visual-baseline.spec.ts` — what the generated tokens resolve to in a
  browser, against `e2e/visual-baseline.json` (ADR-0096). `npm run visual:baseline` re-records it
  after an intended change; the `Visual Baseline` workflow runs it on pull requests that touch the
  tokens, the stylesheets that consume them or the sura index.
- `npm run check:visual` — the gate a native port passes before it is switched on (ADR-0118): the
  layout contract and the raster of `docs/mobile/visual-gate.json`'s surfaces, compared against the
  evidence in `e2e/__visual__/`. A surface switched on in `docs/mobile/screens.json` without a
  passing pair fails here. Every contract in `shared/visual` must also carry a `motion` section (what
  moves, on which gesture, and what "the same" means for it, or why nothing moves); a contract without
  one fails and is named. `npm run visual:capture` records the page side of every gated surface at the
  app's viewport (393 x 852, DPR 2.75, Arabic, dark); the app's own Robolectric test writes the
  screen side. The capture signs in as the gate's own fixture account (`E2E_VISUAL_EMAIL` /
  `E2E_VISUAL_PASSWORD`), never the offline suite's shared account, and provisions it first with
  `e2e/setup-test-user.ts --visual --reset` (or `npm run visual:account` on its own). Without the
  pair the capture skips with a message naming both variables and writes no evidence, so a missing
  account is a state declared and not captured rather than a recording of the wrong member (#920).

- `npm run check:visual-drift -- --base <ref>` — the pull-request companion to `check:visual`. It reads
  the diff against the base and refuses a change to a gated surface's web component, route, copy or
  contract unless the same pull request re-records that surface's evidence, or carries a dated waiver
  from `docs/mobile/visual-waivers.json`. It is scoped to the diff, so the old-evidence backlog in
  #1631 does not fail unrelated pull requests (docs/mobile/visual-drift.md).

## Load testing

- `npm run load-test -- --url <endpoint> --concurrency 100 --total 200` — concurrency smoke test for `POST /api/training/applications`. Writes real rows and triggers notifications, so point it at a local app backed by a throwaway database; production is refused unless `--allow-prod` is passed.

## Agent workflows

Nine `.github/workflows` drive the OpenCode agent (DeepSeek 4.1 Flash): five audits, the implementer, the landing net, the health monitor and the interactive door.

| Workflow                      | Trigger                                                    | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `audit-*.yml` (5)             | pg_cron 10:10-14:10 UTC (primary), same GitHub schedule    | Five specialised auditors (performance, security, UI/UX, scalability, maintainability). Each reviews the whole codebase in its domain on its web routes, verifies every finding with real evidence, and files **at most one** evidence-backed finding issue a day — none on a clean day, where the checked commands and results stay in the 90-day evidence artifact (ADR 0247). No implementation, commits or PRs. Chromium toolchain only (the APK shows the WebView), read-only Supabase, no Vercel. Labels `opencode:audit` + `audit:<domain>`; nothing is labelled `ready-for-agent` automatically (ADR 0208) |
| `issue-implementer.yml`       | daily 12:45 UTC + dispatch                                 | Three rounds a day, one after another: claims the unblocked `ready-for-agent` issue the plan puts first, implements it on a branch cut from the live `main`, opens a PR with `Closes #<n>`, watches its checks and squash-merges it when they are green (`--match-head-commit`, ADR 0120). A red round is repaired once on the PR's own branch, its conflict with `main` included. Only a human applies `ready-for-agent` to an audit finding                                                                                                                                                                      |
| `pr-land.yml`                 | every 30 min + dispatch, one run per open `opencode/*` PR  | The net under the implementer: while no implementer run is in flight, drives every open `opencode/*` pull request to green and squash-merges it. One attempt per run — watch, repair once (conflict with `main` included), watch again — because the next sweep is 30 minutes away. Five failed attempts label the PR `opencode:stuck` and leave it for a person. Its repair push is authenticated with `AGENT_PUSH_TOKEN` (a PAT with `Contents: Read and write` only), since a `GITHUB_TOKEN` push starts no workflow and would leave the repair unmeasured                                                      |
| `issue-automation-health.yml` | every 6h + dispatch                                        | Dead-man's switch: re-dispatches a workflow whose heartbeat lapsed or whose most recent run failed (a transient upstream refusal is retried within six hours rather than a day), confirms the run actually started, and opens/closes an `opencode:alert` issue only for the heartbeat condition                                                                                                                                                                                                                                                                                                                    |
| `opencode.yml`                | `/oc <task>` or `/opencode <task>` comment on any issue/PR | Interactive: plans then implements the requested task, opens a PR and watches/reports its checks (write access only); the merge is the owner's manual step                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

`ready-for-agent` is the trust boundary — only a maintainer applies it; the audit workflows deliberately do not. The workflows create the `opencode:audit`, `audit:<domain>`, `opencode:in-progress`, `opencode` and `opencode:alert` labels themselves; agent PRs are tagged `opencode` and their titles normalized to Conventional Commits. Because GitHub's `schedule` is best-effort, the pipeline is driven by punctual pg_cron dispatches (`dispatch_github_workflow`) — the implementer and the health monitor included ([ADR 0261](adr/0261-the-implementer-and-its-watchdog-are-dispatched-too.md)) — caught up by the health workflow, and guarded by the findings actually filed today — a successful run covers a clean day (ADR 0247). A session and `/oc` stop at the open pull request: they commit, push, open the PR and report its checks, but never merge, because the merge is the repository owner's manual step ([ADR 0066](adr/0066-agents-stop-at-the-open-pull-request.md), superseding [ADR 0048](adr/0048-the-implementer-merges-its-own-pull-request.md) and [ADR 0049](adr/0049-the-interactive-agent-merges-its-own-pull-request.md)). The Issue Implementer is the one exception: it squash-merges its own pull request once every check on it is green ([ADR 0120](adr/0120-the-implementer-merges-its-own-green-pull-request.md)), and takes its order from the issues' blocker edges and `docs/mobile/parity-plan.json` rather than from the lowest number. `/oc` names its pull request by the head commit its run moved because its runs are not serialized. Rationale: [ADR 0026](adr/0026-autonomous-issue-planner-and-implementer.md) and [ADR 0032](adr/0032-scheduled-agent-automation-is-externally-triggered.md).

## Deployment

**One dispatch ships a commit.** A push to `main` runs CI and ships nothing. To serve a commit,
dispatch `Publish origin image`: it builds `ghcr.io/royaraqamia/royaraqamia`, boots the artifact in
the runner — the app answers `/manifest.json` and `/api/version`, the turn worker reaches its runner
— and only then pushes it. On the VPS `deploy/vps/deploy.sh` pulls it, boots it in a candidate
container beside the live one, and recreates the stack on its digest only once that candidate
answers; the deploy job fails unless `/api/version` answers with the commit it built, and then purges
the edge (ADR-0209 amendment, ADR-0221,
[ADR-0271](adr/0271-an-image-proves-it-boots-before-it-can-be-published.md),
[ADR-0272](adr/0272-a-deploy-proves-the-candidate-beside-the-live-container.md)). There is no release
workflow, tag or GitHub Release for the web (ADR-0090); the deploy identity is the generated
`<semver>+build.<N>.<sha>`.

```bash
gh workflow run 'Publish origin image' -f reason='what this serves'
gh run watch                              # build → deploy → verify → purge
```

`-f deploy=false` stops after the push, for an image that should be published without being served.
`Purge the edge` stays dispatchable on its own, as the recovery for a purge that failed after a build
had already landed.

**Why a hand dispatch.** A merge ships nothing on purpose: a build is the scarce resource and
the person who decides to serve a commit is the person who dispatches it (ADR-0209). The dispatch is
the whole decision now — the steps behind it are one job chain, not three commands.

**The deploy key redeploys and nothing else.** `ORIGIN_SSH_KEY` is an ed25519 private key whose
`authorized_keys` entry on the box forces `sudo -n /usr/bin/bash /opt/royaraqamia/deploy.sh`, and the
sudoers drop-in allows that one command and no shell; `ORIGIN_KNOWN_HOSTS` pins the box's host keys;
`VPS_HOST`, `VPS_PORT` and `VPS_USER` are variables. Installing the pair, and rolling the key, is in
[agents/vps-deploy.md](agents/vps-deploy.md).

**The origin is a self-managed VPS** (ADR-0221), serving since 2026-11-27: a 2 vCPU / 8 GB / 30 GB
Ubuntu VPS from Illevante, upgraded from 2 GB on 2026-12-10 — the only recurring bill against a $10
cap, bought at $6.70 a month ([docs/agents/cost.md](agents/cost.md)) — runs the app in Docker behind
Caddy, with Cloudflare in front at **Full (strict)**. The image is built by
`.github/workflows/publish-image.yml` on manual dispatch and published to GHCR; the box only pulls
and runs it, so no build happens on the origin.
The workflow's `deploy` job runs `sudo bash deploy.sh` through the forced-command key, so a deploy
does not need a shell: `/api/version` is the proof of which commit is serving. When the box itself
needs work, `ssh -p 2222 deploy@91.98.55.148` and the owner's own key still open it. The box's
configuration is copied nightly to a dedicated R2 bucket and the restore has been drilled. The
operator runbook — SSH, certificates, env file, backup and drill, rollback and rebuild — is
[docs/agents/vps-deploy.md](agents/vps-deploy.md).

**The rollback is the previous image, and it stays manual.** GHCR keeps `:latest` plus a tag per
commit, so a bad deploy is answered by pinning the previous tag in `compose.yaml`, re-running
`deploy.sh` and purging. Do not answer a rollback with a dispatch: the job tags the image it builds
`:latest`, and its verification fails when the serving commit is not the one it built. The exact
steps are in [agents/vps-deploy.md](agents/vps-deploy.md). The Render blueprint and `vercel.json`
were deleted on 2026-11-27 with the cutover signed off (ADR-0221); neither host has a deployment path
in this repository any more.

**The box reports its own health.** `deploy/vps/monitor.sh` runs hourly from root's crontab on the VPS
and sends one Telegram message per problem - disk, memory, a container down, an unhealthy app, recent
restarts — then evicts the image cache by a gauge rather than by an image's age: dangling layers over
70% of the disk, every unused image over 85% ([ADR-0225](adr/0225-the-origin-reports-its-own-health.md)).
Silence means healthy, with one heartbeat line a day; the thresholds and the bot credentials are in
`/opt/royaraqamia/monitor.env`. It is not part of the deploy, so a cleanup that fails can never fail a
good one.

**The origin's request rate and latency come from Caddy's access log.** `Origin metrics` runs
`metrics.sh` through the deploy key's `metrics` verb every hour and writes `requests`, `rps`, `p50_ms`,
`p95_ms` and `errors_5xx` into the run summary; dispatch it with a different window for a wider read
([ADR-0226](adr/0226-the-origins-load-comes-from-its-access-log.md), [performance.md](performance.md)).
A request served from Cloudflare's cache never reaches the box, so this is the origin's load, not the
customers' page views.

**Crons are GitHub Actions, not the platform.** `.github/workflows/scheduled-jobs.yml` calls the
three routes on their old schedules; each route authorises itself from
`Authorization: Bearer $CRON_SECRET`, so a manual run needs no CLI:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://royaraqamia.com/api/rates/refresh
```

**Vercel is not part of the deployment path.** `vercel.json` and the Vercel CLI wiring in
the agent workflows were removed on 2026-11-27. The Hobby caps that paused the project are kept
in [vercel-usage.md](vercel-usage.md) as history, not as an option.

**The Android cut is manual, and unwatched:** nothing opens an issue about releases. The owner
dispatches `Android Release` when the batch should ship; a dispatch with no native change publishes
nothing, and a failed run is re-runnable from the Actions page (ADR-0090 amendment).

**The edge cache is purged when a deploy lands.** Cloudflare honours the origin's `s-maxage`, and a
prerendered page carries a year of it, so a deploy would otherwise leave the old HTML in place until
someone purged by hand. The deploy job proves the origin answers with the commit it built
(`/api/version`, read through a cache-busting query string), and the `purge` job that follows re-reads
the discovery documents and purges the zone
([ADR-0177](adr/0177-the-edge-is-purged-when-a-deploy-lands.md)). It needs `CLOUDFLARE_API_TOKEN`
(Zone → Cache Purge) as a secret and `CLOUDFLARE_ZONE_ID` as a variable; with the token absent the
job fails loudly rather than skipping silently. `purge-cache.yml` is called as a reusable workflow by
`Publish origin image`, and stays dispatchable alone for a purge that failed after a build had already
landed ([ADR-0186](adr/0186-the-origin-deploys-on-a-clock-not-on-every-merge.md),
[ADR-0209](adr/0209-the-origin-deploys-only-when-dispatched.md)).

**The edge caches the public document.** The four Cache Rules and the warm Worker are in
[edge-cache.md](edge-cache.md); `npm run check:edge` asserts the public documents and the explicit
public API reads are `HIT` and the member surfaces are not
([ADR-0187](adr/0187-the-edge-caches-the-public-document-and-a-cron-keeps-the-origin-awake.md)).

**The 512 MB budget is history.** It priced the free Render instance the VPS replaced; the
upload and document caps it derived still hold because they are the app's own, and the box has
8 GB (7.8 GiB). The reasoning and the measurements are in [memory-budget.md](memory-budget.md). Every boot
still writes a `[boot]` line and every five minutes a `[memory]` line to the container log
([ADR-0199](adr/0199-the-heap-cap-belongs-to-the-build-and-a-restart-leaves-a-line.md)).

**Retained images:** GHCR keeps `:latest` plus one tag per commit and does not meter them by
count or storage; the only pruning is none yet. `docs/vercel-usage.md` is a historical record
now.

**Workflow runs are pruned by a clock.** The repository's retention setting expires logs, artifacts
and check data but never the run itself, so `.github/workflows/prune-runs.yml` deletes completed runs
older than two days at 02:20 UTC — oldest first, capped at 800 a day by the installation token's
1,000-requests-an-hour budget, and never a run that is not `completed`
([ADR-0204](adr/0204-the-run-list-is-pruned-by-a-clock.md)). A backlog converges over the following
days instead of failing the job; `npm run prune:runs -- --dry-run` is the local read of the same
script.

## Release versioning

- **Web:** no releases (ADR-0090). The deploy identity is `<X.Y.Z>+build.<N>.<7-char-sha>`:
  `X.Y.Z` from the committed `package.json#version` (bumped by hand at a milestone), `N` the commit
  count on the branch, the sha the commit. `backend/config/generated/app-version.ts` is regenerated
  by `prebuild`/`predev` on every build host — GitHub Actions, Vercel and Render — and skipped on a
  local run (override with `APP_VERSION_WRITE=force`); do not hand-edit it, and Sentry names its
  release after the same generated string.
- **Android:** the shell's version is `1.<minor>.<patch>`, graded from the batch the cut releases
  (`!` → major, `feat` → minor, else patch). Its `versionCode` is
  `20000 + (major-1)*10000 + minor*100 + patch`, so it only ever goes up. Both lines live in
  `android/shell-version.properties` and are written by the cut, never by a pull request;
  `scripts/android-shell-version.mjs` owns the arithmetic and fails a hand-edited file.
- **Notes:** a shell change carries an Arabic note under `android/release-notes/unreleased/`; the
  cut freezes it into `android/release-notes/<version>.md` and `public/android/changelog.json`.
- **Never edit** `scripts/compute-version.mjs`, `scripts/android-shell-version.mjs` or
  `scripts/android-release.mjs` without updating co-located tests in `scripts/__tests__/`.
