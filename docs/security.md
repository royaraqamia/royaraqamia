# Security & Secrets

## Environment variables

- Env lives in `.env.local` (copy from `example.env`); never commit real secrets (`.env` is git-ignored).
- **`NEXT_PUBLIC_*` are NOT secrets** (inlined to client). Everything else is server-only.
- Load from `backend/config/env`, never hardcode.

## Secret vars (never log or leak)

- `SUPABASE_SERVICE_ROLE_KEY` (a Supabase **secret key**, `sb_secret_...`; the
  variable keeps its historical name so the many workflows that pass it through
  do not all change. A secret key is not a JWT: send it on `apikey` only.)
- `ADMIN_SYNC_SECRET` (the scheduled allowlist trigger's own bearer token, not
  the Supabase key)
- `RESEND_API_KEY`
- `SENTRY_AUTH_TOKEN`
- `UPSTASH_REDIS_REST_TOKEN`
- `TURNSTILE_SECRET_KEY`
- `CRON_SECRET`
- `E2E_TEST_PASSWORD`
- `E2E_VISUAL_PASSWORD` (the visual gate's own fixture account, #920 — separate from the offline suite's)
- `MCP_TOKEN_ENCRYPTION_KEY`
- `ANONYMOUS_IP_SALT` (the salt behind a visitor's allowance subject; falls back to the MCP key)
- `AI_CHAT_API_KEY` (the assistant's provider key; absent means the assistant is off)
- `OPENCODE_API_KEY` (the same gateway's key for the agent pipeline, and the
  assistant's fallback when `AI_CHAT_API_KEY` is not set)
- `github_dispatch_token` (Supabase Vault, not env — see runbook below)

## Telemetry processors

Sentry is the one third-party processor that receives events chosen at runtime,
and an event is assembled from whatever the call site passes. Two gates keep
caller input and member identity out of it, and both are enforced rather than
reviewed (ADR-0276):

- **The SDK collects nothing by default.** `backend/config/sentry-telemetry.ts`
  is spread into `sentry.server.config.ts` and `sentry.edge.config.ts` with
  `userInfo`, `cookies`, `httpHeaders`, `urlQueryParams`, `databaseQueryData` and
  `stackFrameVariables` off, `httpBodies: []`, and the assistant's `genAI`/`mcp`
  inputs and outputs off. The request that crashes is often the one carrying the
  secret — the certificate verifier's code is a POST body — so none of it is
  collected, the frame that throws does not carry the code in a local variable,
  and a failed assistant call says which operation failed rather than what the
  member asked.
- **Every event is scrubbed on the way out.** `beforeSend` runs
  `scrubTelemetryEvent` (`backend/shared/sentry-scrubber.ts`), which replaces the
  value of any key whose words match `SENSITIVE_KEY_ROOTS` — `code`, `student`,
  `email`, `ip`, `authorization`, `cookie`, `password`, `phone`, `secret`,
  `token`, `forwarded`, `messages` — in `extra`, `tags`, `user`, `contexts`,
  breadcrumb data and the request, and drops an event larger than 64 KB. Matching
  is deliberately greedy: `statusCode` is filtered too.

So a report is a **fixed outcome, never the input**. The certificate verifier is
the pattern: its telemetry dependency takes a closed union
(`{ kind: 'not-found' }`, `{ kind: 'rate-limited', scope }`, …), which leaves no
string field for a code or a name to travel in, and the ceiling runs before the
branch that reports. New code reports an outcome; a new `captureMessage` that
passes a member field is filtered at the seam even though nobody remembered to
strip it.

## Who may call each API route

`security/api-surface.json` carries one row per `app/**/route.ts` (every App
Router handler, not only `app/api/**`), and `npm run check:public-surface` keeps
it true (#2462, #2628). That includes the internal apps under `app/cards/api`,
`app/habitflow/api`, `app/linksnap/api`, `app/notes/api`, `app/quran/api` and
`app/spendtrack/api`, the auth API and callback, the MCP OAuth and transport
routes, the short-link redirect, `.well-known` metadata, `llms.txt` and the
Android download route.

A migrated route declares its policy once, in a `defineRoute` descriptor
(`backend/transport/route.ts`), and the seam installs it: the credential door,
the ceiling, the bounded body read and the closed report all run before the
handler (#2470, ADR-0278). The check renders that route's row from the
descriptor (`--write` rewrites it), so the row and the code cannot disagree, and
a route that still exports a raw `GET`/`POST` fails until it is migrated or
listed in `security/api-surface-exemptions.json` — a dated list that may only
shrink. A multipart body must go through `readMultipartWithin`; a JSON body
must go through `readJsonWithin` (the `#2101` ratchet remains only for the
legacy `app/api` routes still being migrated).

The rows that remain hand-written describe a controller-owned policy — sometimes
four modules deep, inside a service the controller reaches through a factory —
and a row names the site that carries it:

- `who` — `public`, `member`, `admin` or `token`, read from the **weakest**
  exported method: a file whose `GET` is public and whose `POST` is admin is a
  public surface with an admin door, and reading it as admin would hide it from
  the public rules. `public` means a guest is answered; a handler that reads an
  identity and refuses with `unauthorized()` is `member`.
- `whoAt` — the module that applies the guard, required whenever `who` is not
  public, and verified to be on the route's import chain.
- `limiter` — `ip`, `subject`, `ip+code` or `none`, with `limiterAt` naming the
  module that runs `checkRateLimit*`. The site can be deeper than the controller
  when a service owns the counter — the certificate verifier's ceiling is an
  injected dependency — so `limiterAt` is verified on the route's import chain.
  `none` is a reviewed statement, so the check fails it the moment the handler
  gains a limiter.
- `body` — `json`, `multipart` or `none`. A multipart read must go through
  `readMultipartWithin`, which refuses past a ceiling before it parses. JSON has
  no such reader yet (#2101), so today's unbounded reads are listed exactly in
  `unbounded.routes`: the check fails a route that reads a body unbounded
  without being listed, and an entry that has since become bounded — the list
  can only shrink.
- `telemetry` — `outcome` when the handler reports a closed shape (`report({ kind })`,
  or a `captureMessage` with no `extra` bag, ADR-0276), with `telemetryAt`
  naming the module. Today only the certificate verifier does.

A new route lands with its row (or, once migrated, with the descriptor that
renders it), and a deleted route drops it. The check runs in Code Quality, and
`scripts/__tests__/check-public-surface.test.mjs` holds one fixture per failure.

## Member read policy (device cache)

A member read paints its last device copy and revalidates behind it (ADR-0268),
but never paints authorization truth that would authorize a spend or a
destructive action. The server remains the enforcement point for every write,
spend and revocation; the table says which reads paint cached and which controls
wait for a fresh answer. `perf/surfaces.json` carries the surface-level
`device` / `live` / `none` policy checked by `check:read-policy`; this table is
the per-read classification for entitlement and security (#2409).

| Read                                  | Surfaces / modules                                                                                                                  | Device paint and gate                                                                                                                                                                                                           | Enforcement                                                                                                                 |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Plan, usage and activation history    | `/account`, `/account/plan`, `/pricing`; `useMyUsage`, `useMyPlan` (`snapshot`)                                                     | Paints the last snapshot. The upgrade/subscribe pill and card link wait for a fresh answer (`isFresh && !isRefreshing`); the plan and history are read-only.                                                                    | Plan actions and limits are checked by the server; activation is Admin-only.                                                |
| Subscription request state            | `/pricing/subscribe`; web server-rendered, native `PricingSubscribeDocument` (`account:subscription-requests`, sensitive IndexedDB) | A cached open request paints its reference code read-only. The request form waits for fresh request state and plan price before it draws; the native read is identity-partitioned and never trusted for a submit.               | `POST /api/subscriptions` checks the account, duplicate open requests and input; no cached state authorizes a request.      |
| Connected apps and client revocations | `/account/connected-apps`, `/mcp/apps`; `McpConnectedAppsView`, `StoreTab` (`sensitive`, IndexedDB)                                 | Paints the cached list or catalogue. Disconnect, disconnect-all and connect controls stay disabled until the fresh answer (`isFresh && !isRefreshing`).                                                                         | Disconnect and consent endpoints verify session and ownership; only the server removes a connection.                        |
| MCP connection detail and tool grants | `/mcp/apps/[id]`; `McpConnectionView` (`sensitive`, IndexedDB); assistant tool grants and coding local grants read live on open     | Connection detail paints cached; every mutation (permission, enabled, key, tool switch, reconnect, disconnect) is disabled until fresh. Assistant and local companion grants are asked live and are never painted from a cache. | Every grant and revocation verifies the member, tier and ownership server-side; a session is still required for each write. |
| Admin and moderation capability       | `/admin/**` (`live`); session profile cache excludes `isAdmin`                                                                      | No cached capability. Navigation and rows are live; `isAdmin` is re-read from the server with the session.                                                                                                                      | Admin route handlers and services enforce the allowlist on every request.                                                   |
| Payment state                         | No member-facing payment read exists today; paid-plan activation is Admin-only and `/pricing/subscribe` is a request flow           | Any future read that gates a spend or charge uses `revalidateBeforePaint` (no cached paint). The subscription form's fresh gate above is the current nearest action.                                                            | Server-side price, plan and activation checks remain authoritative.                                                         |
| Rates snapshot                        | `/rates` bundled screen (`rates` row)                                                                                               | Paints the last Rate Snapshot with its "as of" timestamp and revalidates; a snapshot is never a verdict and carries no spend control.                                                                                           | Snapshot data is server-owned and rate-limited by the existing API policy.                                                  |
| Certificate verification verdict      | `/verify/[code]` (`verify-code` is `live`; `/verify` ships only its shell)                                                          | Never cached: the shell paints and the verdict is asked live per request. A withdrawn certificate cannot be painted valid offline.                                                                                              | The verifier checks the code against the server state on every request.                                                     |
| Member's follow standing              | `/u/[username]`; `ProfileStanding` (`revalidateBeforePaint`)                                                                        | Never painted from the cache; the follow button and badge stand pending while the server answers or a focus revalidation runs.                                                                                                  | Follow/unfollow writes are verified by the server; the server refuses stale blocks and self-follows.                        |

`revalidateBeforePaint` is reserved for reads where the whole control would be
a guess (an authorization truth); the remaining entitlement reads paint their
last copy and gate the control until `isFresh` answers. The control-level tests
live beside the views (`mcp-connected-apps-view.test.tsx`,
`mcp-connection-view.test.tsx`, `pricing-view.test.tsx`, `usage-card.test.tsx`,
`profile-follow-state.test.tsx`).

## GitHub Actions secrets

Repository secrets, not environment variables. `android-release.yml` is the only workflow that uses the
keystore secrets below.

- `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` —
  the Android shell's upload keystore. It is the one credential that cannot be re-derived: a device with
  the app installed will not accept an update signed by a different key, so losing this secret _and_ the
  copy in `D:\Projects\royaraqamia-android-keys` means the app can never be updated again. Rotating it
  means changing the secret and `public/.well-known/assetlinks.json` together, and every installed shell
  has to be replaced by hand (ADR-0045, `docs/mobile/android-shell.md`).

- `MCP_CATALOG_AGENT_TOKEN` — the catalogue agent's only credential. A revocable bearer token
  for `POST /api/internal/mcp/catalog-agent`, compared in constant time; the job that holds it has
  `contents: read` and no service-role key, and the endpoint's verb allowlist is its capability
  (`list`, `mark`, `copy`, `verify`, `withdraw`, `skip`). Rotating it is one secret and one
  redeploy; the run fails loudly when it is missing (#1293).

- `ADMIN_SYNC_SECRET` — the scheduled allowlist trigger's bearer token. It is
  deliberately not the Supabase key: that endpoint is our own, and the master
  database key has no reason to travel to it. Rotating it means changing this
  secret and the VPS `.env` together; nothing else depends on it.

- `SUPABASE_SERVICE_ROLE_KEY` — a copy of the deployment's Supabase **secret
  key** (`sb_secret_...`), because `code-quality.yml`'s `build` job and
  `bundle-size.yml` both run `npm run build`, and that build prerenders routes
  which read through the admin client (`backend/loaders/spendtrack.ts`,
  `backend/loaders/rates.ts`). It exists in **two scopes**, and rotating one
  does not move the other: **Actions** (pushes, manual runs) and **Dependabot**.
  A Dependabot pull request is handed no Actions secrets at all, so without the
  Dependabot copy both workflows die at the missing
  `SUPABASE_SERVICE_ROLE_KEY` variable — which is what every Dependabot pull
  request did until 2026-10-19 (Settings → Secrets and variables → Dependabot).

## Supabase key rotation

The project uses publishable (`sb_publishable_...`) and secret (`sb_secret_...`)
keys. Secret keys are not JWTs, so raw HTTP callers send them in the `apikey`
header; an `Authorization: Bearer` copy is rejected as an invalid JWT.
`supabase-js` handles this itself, so code that goes through `createClient`
needs no header change.

To rotate a leaked secret key, replace the value everywhere it lives before
retiring the old key:

1. Create a new secret key in Supabase **Settings → API Keys**. Use a separate
   key per blast radius — at minimum `production` (VPS), `github_ci` (Actions,
   Dependabot and local E2E) and `telegram` (the Edge Function reads
   `SUPABASE_SECRET_KEYS['telegram']`). Names must be at least four characters
   of lowercase letters, digits or underscores. Never paste a key into chat, an
   issue or a log.
2. Update the VPS `/opt/royaraqamia/.env` and recreate the container; update the
   GitHub Actions **and** Dependabot secrets; update the Render dashboard only
   while the rollback origin still exists.
3. Deploy the app and the Telegram function, then verify the new key answers and
   the old one is refused, using status codes only.
4. Disable the legacy `anon` and `service_role` keys in **Settings → API Keys**,
   and revoke the legacy JWT secret. Both steps are separate from creating the
   new keys.
5. Remove the old value from local `.env.local` files and from any agent or
   session environment. Never run `cat .env`, `env` or `docker inspect` in a
   session whose transcript is stored.

## Security baseline

- Validate all external inputs via Zod (`shared/contracts`)
- Turnstile on auth forms
- Upstash rate limiting, keyed on the visitor the current edge resolved: `cf-connecting-ip` is
  trusted only alongside `cf-ray`, and the header is believed only because the peer is authenticated —
  the origin's ingress admits Cloudflare's published ranges and requires Cloudflare's Authenticated
  Origin Pulls certificate, so a direct connection never reaches the app (`deploy/vps/Caddyfile`,
  `deploy/vps/cloudflare.caddy`, ADR-0231). A forged `cf-ray`/`cf-connecting-ip` pair was spendable
  against every ceiling until that rule existed (issue #1986).
  Every policy carries `failClosed`, so a store outage refuses a throttled request rather than
  silently removing an auth or brute-force ceiling. The live ceiling probe belongs in the audit run
  (issue #1666).
- Least-privilege grants alongside RLS: policies choose rows, grants decide whether a role reaches
  the object at all. New `public` objects get no implicit grant for `anon`/`authenticated`, neither
  public role holds TRUNCATE, REFERENCES, TRIGGER or MAINTAIN, and `anon` holds no write grant — at
  the relation or the column level. `security/grant-baseline.json` is generated from the live ACL,
  relation grants and column grants both; `npm run check:grants` keeps this claim true (#1823,
  #2330). Writes a client must not perform stay behind a SECURITY DEFINER RPC. `pg_net`
  stays in `public` because the extension is not relocatable, but its functions live in the
  non-exposed `net` schema and keep the `PUBLIC` EXECUTE that `pg_net` installs. That grant is
  platform-owned and cannot be removed per project: `supabase_admin` owns the schema and the
  functions, the migration role is neither that owner nor a superuser, and Supabase does not grant
  an override — the grants are required by pg_net's worker and by pg_cron and Database Webhooks, and
  are reapplied when the extension is created, on major Postgres upgrades, or when Database Webhooks
  are enabled (support SU-594179, 2026-12-13; 20260917082727 and 20261224000000 attempt the revoke
  and only warn). The boundary is therefore the reachable one: `net` stays out of the Data API's
  exposed schemas (the API settings keep it out), every `public` function that calls `net.http_*`
  is SECURITY DEFINER and not executable by a public role, which
  `supabase/tests/rls_authorization_test.sql` asserts, and any role holding LOGIN can use `pg_net`
  while it is installed — including reading queued request headers — so the credential, not the ACL,
  is what a caller must hold. Do not drop the extension: the cron jobs and Database Webhooks use it
  (#1741, #2445).
- Strict TS config (`noUncheckedIndexedAccess`, `noImplicitReturns`, `noUnusedLocals/Parameters`)
- Keep DB/SDK/3rd-party off the UI boundary

## Code scanning (CodeQL)

`.github/workflows/codeql-analysis.yml` runs the `security-and-quality` pack on every push to `main`
and every pull request. An open alert is closed one of two ways, never left to age:

- **Fix it** when the finding is real. The quality queries (an unused import, a trivial conditional)
  are cheap to clear and keep the list readable enough to notice the one that matters.
- **Dismiss it with a reason** when the risk is already mitigated in code the analysis cannot follow
  (a sanitizer it does not model, a test-only path), and put that reasoning in the dismissal comment
  so the next reader does not re-investigate it. That field is capped at 280 characters; a longer
  justification belongs in this file.

The scan's scope is `.github/codeql-config.yml`, not the workflow: tests, mocks, fixtures and the
Playwright suite are excluded, because a stubbed `fetch` or a fixture written to disk is not a
vulnerability and the dismissals it earns bury the alert that is one. `scripts/` stays in scope — it
is operator-run, but it is also where a fetched allowlist becomes a firewall rule — and a benign sink
there carries its reasoning as a `// codeql[<rule-id>]` comment beside it, so the next reader meets it
in the diff rather than on github.com.

## MCP threat boundary & key rotation

The public MCP server stores a consenting user's Supabase session AES-256-GCM-encrypted
(`session_enc`, ADR 0023). The session is one the server _mints_ for that grant, not a copy of
the browser's — a borrowed token is refused as soon as the browser rotates past it, which is
what used to brick connected clients (ADR 0023 amendment). The encryption key never lives next
to the ciphertext:
it is `MCP_TOKEN_ENCRYPTION_KEY` env, absent from the database. A DB dump alone is useless; a
dump **plus** the key means an attacker can mint real Supabase sessions for MCP-consenting
users, but blast radius stays bounded by:

- RLS (native, user-scoped clients — never service-role impersonation),
- token revocation (`/mcp/revoke`; the access row is re-read on every `/mcp` request, cache hit
  included, so neither `revoked_at` nor a rotation can be outrun by a process-local cache on
  another serverless instance), which also shreds the row's stored bridge ciphertext and signs out
  the Supabase session the grant minted. A signed-in user
  can revoke without holding a client secret from the account area (`/account/connected-apps`,
  `DELETE /api/me/mcp/connected-apps[/{clientId}]`), which is also `revokeAllUserTokens`'s
  production caller and drops the client's live authorization codes, because a code carries a
  bridge ciphertext of its own and exchanges for a fresh pair,
- refresh-token rotation is single-use: the refresh row is claimed with a compare-and-set
  (`.is('revoked_at', null)`) before anything is issued, so two overlapping refreshes mint exactly
  one pair and the loser is answered `invalid_grant`. A replayed, already-rotated token is refused
  the same way,
- the daily pg_cron sweepers: expired/revoked token rows, and claimed/expired authorization-code
  rows. Claiming a code shreds it too (the exchange copied the ciphertext into the token pair it
  issued), so a code's bridge session lives only for the exchange that consumes it.

A disconnect revokes MCP tokens _and_ releases the grant's Supabase session, so a disconnected
client cannot go on reading through a bridge session it no longer owns. Only a session this server
minted is signed out: a bridge ciphertext records its own provenance (ADR 0023's 2026-10-14
amendment), and a pre-amendment row holds a copy of the user's _browser_ session, which is left
alone — signing it out would sign them out of the website. Retirement paths make no such call,
because GoTrue has already invalidated those sessions or the ciphertext will not decrypt.

All MCP routes (`/mcp`, `/register`, `/token`, `/authorize`, `/revoke`, `/connect/consent`)
are Upstash-limited (fail-closed); registration also enforces https-only redirect URIs with a
localhost exception (ADR 0022).

### Runbook: rotating `MCP_TOKEN_ENCRYPTION_KEY`

1. Generate a new 64-char hex key: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
2. Replace the value in the deployment env and redeploy. Old `session_enc` rows immediately
   become undecryptable — that is the intended kill switch, not a bug.
3. Connected MCP clients get 401 on next use; the data plane retires the grant (access + refresh
   rows) so the client's next refresh is answered `invalid_grant` and it reaches its
   re-authorize path instead of the silent retry that used to loop. OpenCode models that state
   separately from a hard failure (a `needs_auth` status), so the user is asked to authorize
   rather than shown a broken server; no manual DB cleanup is required (the sweeper prunes dead
   rows at 03:30 daily).
4. Suspected key compromise: perform steps 1–2 AND delete every row in `mcp_oauth_tokens`/
   `mcp_oauth_auth_codes`, then treat the incident as a user-session compromise: rotate
   Supabase secrets, audit admin actions, notify ADMIN_EMAILS users.

## GitHub dispatch token (issue automation)

The pg_cron dispatcher (`public.dispatch_github_workflow`, migration
`20261010131500_dispatch_github_workflows.sql`, ADR 0032) wakes the agent workflows by
calling the GitHub Actions dispatch API. It authenticates with a fine-grained PAT stored in
the Supabase Vault as `github_dispatch_token` (repo slug in `github_dispatch_repo`), never in
an env var or the repository. If the secret is absent the function no-ops safely and the
pipeline falls back to GitHub's own schedule plus the health monitor.

Blast radius is bounded to **starting** workflows on this one repository: a workflow a dispatch
starts still acts under its own scoped `GITHUB_TOKEN`, and the per-workflow day-guard and
concurrency groups bound how much a single dispatch can do. The dispatcher holds no repository
contents power of its own. The credential is ideally a **dedicated** fine-grained PAT scoped to
this repository with only `Actions: write`; if the stored PAT is instead the repo automation
token, a Vault compromise equals that broader token's scope — rotate to a dedicated token, and
treat any `github_dispatch_token` leak as a leak of whatever PAT is stored.

### Runbook: rotating `github_dispatch_token`

1. Create a new fine-grained PAT scoped to `royaraqamia/royaraqamia` with only `Actions: write`.
2. Update the Vault secret:
   `select vault.update_secret((select id from vault.secrets where name = 'github_dispatch_token'), '<new-pat>');`
   (use `vault.create_secret` if it was never provisioned).
3. The next pg_cron run picks it up; nothing to redeploy.
4. Suspected compromise: rotate as above, then review the repository's Actions run log for
   unexpected `workflow_dispatch` runs and treat it as a trigger-abuse incident.
