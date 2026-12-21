# Project Agent Contract — royaraqamia

Next.js 16 (App Router) + React 19 + TypeScript 7 (strict) + Tailwind CSS 4. Multiple products (Community, Certificates, Consultations) + Auth on Supabase Postgres 17.

**Package manager:** npm >= 10 (`legacy-peer-deps=true` in `.npmrc`)

**Response style — the rules all three agent doors share** (`shared/contracts/agent-behaviour.mjs`, ADR-0136; `npm run check:agent-behaviour` keeps this list honest):

- Answer first: the first sentence is the answer, not a preamble.
- No closing summary, no restating the question, no "let me know if…"; stop when the answer ends.
- Bullets only for things that are really a list, never to split a paragraph.
- Expand only when the user asks to explain or walk through it.
- Never assume silently: name the assumption in one clause, or ask first.
- Ask instead of acting when a wrong guess is expensive: git writes, deploy, delete, publish, spend, user-facing copy, schema.
- Keep a plain answer to at most 3 sentences.

**Critical commands (run before any task):**

- `npm ci` — install deps
- `npx tsc --noEmit` — type check
- `npm run lint` — lint (ESLint); `npm run lint:fix` to auto-fix
- `npm run format` — Prettier; CI gates on `format:check`, and ESLint does not format
- `npm test` — unit tests (Vitest)
- `npm run build` — full build (requires `NEXT_PUBLIC_WHATSAPP_PHONE`)

**Scope them to the change.** Routine work runs `npm run typecheck`, `npm run lint:fix` and only the tests the diff reaches (`npx vitest run <path>`, or `npx vitest run --changed`). **An agent never runs the full `npm test`.** The whole suite is CI's job and it already runs on the pull request: 442 files take ~5 minutes of wall clock and prove nothing this diff's own files did not already prove. "The change is repo-wide, a shared type, a base component" is not a reason to run it — it is a reason to trust CI for it. `npm run build` is likewise for a change that could plausibly break the build, or CI. Details: [docs/agents/landing.md](docs/agents/landing.md).

**Android builds and tests are scoped too.** Never run `npm run android:test` or the full `:app:testDebugUnitTest` as a local check — `android:test` syncs the web bundle first and runs the whole JVM suite, which is `shell-tests.yml`'s job on the pull request. Run only the unit-test class(es) the diff reaches, for example `./android/gradlew -p android :app:testDebugUnitTest --tests com.royaraqamia.app.ShellUpdateTest` (JDK 21 and `ANDROID_HOME` as listed in [docs/mobile/android-shell.md](docs/mobile/android-shell.md)). Run `./android/gradlew -p android :app:assembleDebug` only when a compile, resource or manifest change needs that proof, or the task asks for an APK — not on every Android edit. `android:release`, `android:aab` and `android:publish` are not local agent checks: R8 needs the project's 4 GB heap and releases come from CI or the owner.

**Dev server (agents): `npm run dev` (→ `scripts/dev.mjs`) never exits — never run it as a foreground/blocking shell command.**

1. **Prefer Playwright.** Its `webServer` (`playwright.config.ts:73`) starts the server, waits for port `3000`, and tears it down for you. Run browser work as a Playwright test instead of hand-managing the server. (`reuseExistingServer: false` means a stale server on `3000` will fail the run — free the port first.)
2. **One-off scripts hitting the real server:** use a **single bounded command** that frees port 3000 (a stale server serves old code), starts detached, waits on the port with a deadline, runs your work, then always kills the tree. Shell state does **not** survive between tool calls, so keep it in one call (or persist the PID to a file):

```powershell
# free port 3000 + clear stale logs (avoids stale code / false readiness); run from the repo root
Get-NetTCPConnection -LocalPort 3000 -State Listen -EA SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -EA SilentlyContinue }
$log = "$env:TEMP\dev.log"; Remove-Item $log -EA SilentlyContinue
$p = Start-Process node -ArgumentList 'scripts/dev.mjs' -WorkingDirectory . -RedirectStandardOutput $log -RedirectStandardError "$env:TEMP\dev.err" -PassThru
# wait for HTTP readiness, capped so the call always returns (poll the port, not the log)
$deadline = (Get-Date).AddSeconds(90)
do { Start-Sleep 2 } while (-not (Get-NetTCPConnection -LocalPort 3000 -State Listen -EA SilentlyContinue) -and (Get-Date) -lt $deadline)
# <your node/playwright command against http://localhost:3000>
taskkill /PID $p.Id /T /F
```

**A case Playwright cannot reach belongs to the browser tool.** A real signed-in account, a live push subscription, an interactive challenge, a deployed preview, a third-party dashboard: drive the owner's own browser through the `browse` MCP server instead of contorting a spec. It never becomes a gate, a spec or a CI step — [docs/agents/browser.md](docs/agents/browser.md).

**Production isolation — never write through a fixture.** `https://royaraqamia.com` and production Supabase project `ievboaylytxgtijconak` are production: Playwright/E2E, browser automation, seeding, load tests and any mutating script must never target them. Run local work against `localhost` or the dedicated dev Supabase project; `.env.local` must never carry production Supabase credentials or its service-role key. Production evidence is read-only — the scoped Supabase CLI (`db query --read-only`, `logs`, `migration list`, `db advisors`) and owner-approved browser inspection — and a test/fixture account must never be created in production.

**Work in a worktree — never commit in a tree another agent may be writing to.** The canonical checkout is shared, and concurrent `git` there has silently lost a commit and published other agents' unpushed work. Create a worktree from local `main` — `worktree_create`, or `git worktree add -b <task> <dir> main` after the landing sync (never `origin/main`, [ADR-0072](docs/adr/0072-worktrees-are-cut-from-local-main.md)) — land your work by pushing from it, and remove it **once the owner confirms the merge**. Each worktree carries its own `node_modules` (about 2.2 GB); two merged ones left on this 30 GB VPS filled the disk and killed the box. Setup and cleanup: [docs/agents/worktrees.md](docs/agents/worktrees.md).

**A branch never carries a local `main` squash copy.** The copies are the checkout's record; a copy and GitHub's squash of the same pull request are two different commits, so a branch stacked on one conflicts on every file both sides touched the moment the lower request lands (#831, #832, #833). `npm run check:branch-base` refuses one (the pre-push hook runs it), `npm run sync:base` rebases onto `origin/main` — or onto the open pull request's branch when the work depends on it — and then `git push --force-with-lease`. [landing.md](docs/agents/landing.md), step 2a.

**Core architecture rule:** `controller → service → repository/client`. Controllers are thin. Repositories are the only code that knows the DB. All DI wiring in `backend/config/`.

**Digits are ASCII, always.** Type `0-9`, never Arabic-Indic (U+0660–U+0669) or Persian (U+06F0–U+06F9) numerals — in source, docs, UI copy, tests and stored content. `npm run check:digits` gates it and `npm run fix:digits` rewrites. Read-only numbers render in Aref Ruqaa through `--font-digits`; editable fields opt back out. Runtime input goes through `toLatinDigits` in `shared/contracts/text.ts`.

**Edge middleware lives in `proxy.ts`** (repo root) — Next.js 16 renamed `middleware.ts` to `proxy.ts` (exported function `proxy`). There is **no `middleware.ts`**; don't go looking for one. It runs the app-update gate and `backend/middleware/session.ts` (`updateSession`), and writes no cookie of its own — a document that carries `Set-Cookie` is never cached, so the country reaches the forms as a server prop instead (ADR-0176).

**Arabic copy:** write «جاري» (final ya), never «جارٍ» (tanween). `npm run check:arabic` enforces it and `npm run fix:arabic` rewrites it; ADR 0054 records why.

**Android release notes are the agent's job, in the same change.** A pull request that touches `android/**`, `capacitor.config.ts` or a Capacitor plugin dependency ships to users, so it also carries the Arabic line those users read in the app's changelog (ADR-0090). Do not wait to be asked, and never leave it to the owner:

```bash
npm run android:note -- "إصلاح: …"        # ميزة: / إصلاح: / تحسين: — one line per thing a user notices
npm run android:note -- --list            # what the next cut will ship
```

Write for the user, in Arabic, not about the code: no file names, versions, commit types or internal terms. A purely internal change still ships an APK, so it still gets a line (`تحسين: تحسينات عامة في الأداء والاستقرار`). Put the same lines in the pull request body under `## Release note`. `shell-version.yml` fails the pull request without a note, and the cut refuses to ship without one — never bypass that check.

**A port is switched on by a measurement, not a review.** Every port is off by default (`NativeSurfaces` is empty, `docs/mobile/screens.json` says `enabled: false`, the document draws the surface). It is switched on only when `check:visual` passes: a layout contract comparing every named box and style against the page, and a raster diff of the two captures, both recorded at 393 x 852 @ 2.75 ([ADR-0117](docs/adr/0117-the-document-is-the-app-until-a-port-is-the-same-screen.md), [ADR-0118](docs/adr/0118-a-port-is-switched-on-by-two-measurements.md)). Design skills and visual judgement do not substitute for that evidence, and a surface that cannot pass stays the document.

**Every screen is on one list, and the list is the work order.** `docs/mobile/parity-plan.json` carries all 40 surfaces - the phase they are worked in and their state (`native`, `todo`, `document` with the reason a native copy is wrong, `blocked` with the blocker) - rendered to `docs/mobile/parity-plan.md` and mirrored in the tracking issue, and it carries the `release` items a surface row cannot hold (the cutover, diagnostics, the device measurements). `npm run check:plan` fails when a surface has no row, the phases are interleaved, the plan disagrees with `docs/mobile/screens.json` about what is switched on, a `document` row gives no reason, or a release item is done without evidence. Start a task by reading that list, and land the row change in the same pull request that flips its `screens.json` row.

**Definition of done — land the work, every time.** A task is not finished when the code works; it is finished when the change is committed, pushed, open as a pull request, **green and mergeable**, and squash-merged into local `main` — subject `"<PR title> (#N)"`, body = the branch's reasoning. Green is the agent's job: watch the checks and fix what fails, and resolve a conflict with the base, by pushing to that same branch ([landing.md](docs/agents/landing.md), step 5a). The merge itself never is: `gh pr merge`, auto-merge and `--delete-branch` stay the repository owner's manual step, and an agent never runs them — except the Issue Implementer workflow, which squash-merges its own pull request once every check on it is green ([ADR 0120](docs/adr/0120-the-implementer-merges-its-own-green-pull-request.md)). Leave the worktree and branch while the pull request is open (it needs the branch), and remove both as part of reporting the merge — its worktree's `node_modules` is 2.2 GB nobody needs afterwards. The reconcile — a local squash whose PR GitHub has since merged is stale and is dropped at the start of the next task — is landing.md step 1. Sequence and conventions: [docs/agents/landing.md](docs/agents/landing.md). One-shot: `/land`.

**A native port is a pair.** Draw the app's component from the same route, the same generated copy and the same states as the site's, and list it in `docs/mobile/parity.json` in the same change — `npm run check:parity` and `npm run check:copy` fail a port that only exists on one side, and a Kotlin file that starts reading `Recipes`/`LucideVectors` without a row fails until it is listed (or exempted with a reason). Do not retype a user-facing string into Kotlin, and do not read a narrower endpoint than the web component does ([ADR-0098](docs/adr/0098-a-ported-component-is-a-pair.md), [ADR-0103](docs/adr/0103-a-port-is-discovered-by-what-it-reads.md), [two-clients.md](docs/mobile/two-clients.md)).

## Graphify

`graphify-out/` holds a code knowledge graph of this checkout, built with tree-sitter by `graphify extract . --code-only` — local, no model, no tokens. Answer structure, caller and dependency questions from it before a file-by-file search: `graphify query "<question>"`, `graphify path "A" "B"`, `graphify explain "X"`. Use grep for exact strings — an error message, a config key, a migration name — and trust the code over the graph when the two disagree.

The graph is generated, ignored, and never committed, so a stale one is a local problem, not a shared one. Ask through `npm run graph -- "<question>"` rather than `graphify query` directly: it compares the graph with HEAD and with files edited since, rebuilds only when one of them moved (about a minute in this tree), then runs the query — no hook and no background process. A worktree starts empty, and the first `npm run graph` builds it there.

## Detailed references

- [Architecture & layering](docs/architecture.md)
- [Commands & deployment](docs/commands.md)
- [Supabase & migrations](docs/supabase.md)
- [Security & secrets](docs/security.md)
- [Conventions & style](docs/conventions.md)
- [Performance baseline & budget](docs/performance.md)
- [Vercel usage budget (Hobby)](docs/vercel-usage.md)
- [Available skills](docs/skills.md)
- [Android shell (APK / AAB)](docs/mobile/android-shell.md)
- [Working in a worktree](docs/agents/worktrees.md)
- [Landing the work](docs/agents/landing.md)
- [Driving the owner's browser](docs/agents/browser.md)
- [Agent cost & the Go allowance](docs/agents/cost.md)
- [Audit triage contract](docs/agents/audit-triage.md)

## Agent skills

### Issue tracker

Issues live in GitHub Issues (`royaraqamia/royaraqamia`). See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles map to their own names. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (one `CONTEXT.md` + `docs/adr/` at the repo root). See `docs/agents/domain.md`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
