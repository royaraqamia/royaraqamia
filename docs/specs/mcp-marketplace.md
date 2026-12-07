# The MCP marketplace — plan

نور currently answers with 21 tools we own. This plan gives a member the ability to
connect **apps we do not own** — a remote MCP server she reaches on their behalf — and to see
both directions (apps reaching us, apps we reach) on one screen behind `تطبيقاتنا`.

Nothing here is built yet. The decisions below were settled with the owner; the open
questions at the end are the ones still unanswered.

## What already exists

| Piece                                        | Where                                                                                                         | Reused how                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Assistant turn loop with tools               | `backend/services/chat/chat-agent-service.ts`                                                                 | The remote tools ride the same loop, the same bounded rounds        |
| OpenAI-compatible client with function calls | `backend/clients/ai-chat.ts`                                                                                  | Unchanged; the `tools` array is assembled by name                   |
| First-party tool registry                    | `backend/services/chat/chat-agent-tools.ts`                                                                   | Gains a second source; its 21 tools stay always-declared            |
| Proposal → confirm for writes                | `shared/contracts/chat-agent-actions.ts`, `app/api/chats/[id]/agent-actions/[actionId]/confirm`, `.../reject` | Every remote write that is not `readOnlyHint` goes through it       |
| Our MCP server (inbound)                     | `app/mcp/*`, `backend/services/mcp/*`                                                                         | Untouched; its grants move into the second tab                      |
| Connected-apps list/disconnect               | `backend/controllers/mcp-connected-apps.ts`, `frontend/ui/account/mcp-connected-apps-view.tsx`                | Becomes the inbound tab                                             |
| AES-256-GCM secret storage                   | `backend/shared/mcp-token-crypto.ts`                                                                          | Stores third-party tokens the same way the bridge session is stored |
| Sweep + cron pattern                         | `sweep_expired_mcp_oauth_tokens`, `sweep_expired_mcp_oauth_auth_codes`                                        | Copied for the connect-attempt table                                |
| The `تطبيقاتنا` sheet                        | `frontend/ui/navbar/services-link.ts` → `ServicesMenuItems`, `ServicesSheet`                                  | Gains one row and a section                                         |
| Plan caps                                    | `owned_item_states`, `OWNED_ITEMS.mcpConnectedApps` (1 free / 10 pro, inbound only)                           | Becomes one shared 5 / 50 pool: grants + connections                |

Nothing exists for the reverse direction: no `@modelcontextprotocol/sdk/client` import, no
OAuth client role, no third-party credential table, no egress policy, and the assistant's
tool names are a compile-time union (`CHAT_AGENT_TOOL_NAMES`).

## Locked decisions

1. **Both directions, one screen.** Two tabs: inbound grants (who reaches us) and outbound
   connections (which apps نور reaches). Reached from `تطبيقاتنا`.
2. **The sheet separates them visually.** Our own apps keep the sheet to themselves; one row
   under them opens the marketplace, behind a divider and a section label. A stranger's app
   never sits beside `/quran` as a peer. The row is `pickerOnly`: it draws in the sheet, and it
   is excluded from `HOME_SERVICE_ROUTES`, so it never becomes a homepage tab with no app behind
   it. `shared/contracts/__tests__/home-services.test.ts` asserts that the sheet's live rows are
   exactly the home catalog, so it learns the flag in the same change.
3. **The catalog is the official registry, mirrored.** An hourly cron pulls
   `https://registry.modelcontextprotocol.io/v0/servers` into our own table. The sheet reads
   our table, never the registry.
4. **The mirror is open; the store is curated.** Every active registry row is mirrored so an admin
   can find it, but a row reaches the store only when an admin **verified** it, the probe measured it
   **connectable**, it is active and unblocked, and it has a brand mark. The registry is the
   haystack; the store is the curated list (ADR-0162). An admin kill switch exists for takedown and
   for withdrawing a vouch.
5. **Remote-only.** Only `remotes[]` entries of type `streamable-http` are kept. npm, PyPI and
   Docker packages are stdio servers we cannot run, and private-network hosts are dropped at
   ingest and again at connect.
6. **OAuth 2.1 with DCR, or a row that says it needs neither.** Dynamic client registration,
   PKCE S256, discovery through `/.well-known/oauth-protected-resource` then
   `/.well-known/oauth-authorization-server`, is the flow for a row whose `auth_mode` is `oauth`.
   v1 made that the only mode; #1269 amended it (ADR-0155, 2026-11-12 amendment): a row may also
   be `none` — the server answers without credentials — or `api_key` — the member pastes a key the
   row's documented header carries. The mode is an admin's decision, the probe measures beside it,
   and a key is a credential, not a permission level.
7. **Writing is a card by default.** A remote tool runs inside the turn only when the server
   declares `annotations.readOnlyHint: true`. Everything else becomes a proposal the member
   confirms. A per-connection permission level can widen this; it never widens by inference.
8. **Tool injection is selective.** A lexical pre-filter picks at most 16 remote declarations
   per turn against the member's message; the 21 first-party tools are always present. A
   `find_app_tools` read tool is the fallback when the filter misses.
9. **On when connected.** The connection is usable immediately, and the post-connect screen
   shows the tool list, which tools write, and the switches — one click from limiting it.
10. **One shared pool of connections, free 5 / pro 50.** `mcp_connected_apps` stops being an
    inbound-only count: the number is live inbound grants **plus** outbound connections, and
    nothing reserves a slot per direction. A member who never connects an agent may spend all
    five on apps نور reaches; a member who does both spends from the same five. The refusal
    names the shared total, not a direction.
11. **Every remote call is metered.** A new `mcp.call` counter, free 5 / pro 50 a day, counts a
    read as well as a write. It guards egress, a stranger's rate limit and a server that loops,
    which a read causes as readily as a write; model spend is already guarded by
    `chat.agent.turn`. The turn ceiling stays at 3 remote calls as the valve inside one turn.
12. **Both clients at launch.** The web screen is the reference; the Kotlin port shares the
    copy, the states and the parity rows, and is switched on by `check:visual`.
13. **The screens live under `/mcp`.** `/mcp/apps` and `/mcp/apps/<id>`, beside `/mcp/guide` and
    `/mcp/connect`. The family already carries the rules a member's own app list needs — no
    canonical URL, disallowed in `robots.ts`, `online-only-deadline` in
    `shared/contracts/offline-metrics.ts`, and the chrome that `/mcp/*` already declares — so
    this costs no new classification in either client.
14. **The inbound list moves, and its old URL redirects.** The existing list is rendered inside
    the first tab, whose state is `?tab=inbound`; `app/account/connected-apps/page.tsx` becomes a
    redirect to it, so the account row, a bookmark and the app's screen table keep resolving. A
    tab that teleports the member to another page is worse than a redirect nobody sees.
15. **A remote tool has two names.** The model sees `app_notion_search` — readable, per turn,
    never stored. The audit row in `chat_agent_actions` stores `app:<connectionId>:<tool>` —
    stable across a rename or a second account with the same name, resolved to a display name
    when the card draws. One form for choosing, one for remembering.

## Data model

New tables, all `service_role` only with RLS on and no `anon`/`authenticated` grant, the same
shape as `mcp_oauth_*`:

**`mcp_catalog_servers`** — the registry mirror.

| Column                                              | Why                                                                                                                                |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `registry_name` (pk)                                | `ac.inference.sh/mcp`; the registry's own key                                                                                      |
| `title`, `description`, `version`                   | Straight from the registry, in its words                                                                                           |
| `name_ar`, `description_ar`                         | Nullable overrides; the registry is English-only, and a screen that is otherwise Arabic cannot be left to machine translation      |
| `remote_url`, `transport`                           | The one entry we can actually reach                                                                                                |
| `remote_override`                                   | The admin's choice of remote; the sync never writes it, and `coalesce(remote_override, remote_url)` is what is probed and opened   |
| `auth_mode`                                         | `oauth` \| `none` \| `api_key` (#1269): how the connect flow authenticates. Admin-set; the sync never writes it                    |
| `probe_auth_mode`                                   | What the last probe measured beside that decision; `null` is "not measured"                                                        |
| `api_key_header`, `api_key_prefix`                  | For an `api_key` row: the header the key goes in and the scheme in front of it (`Authorization` + `Bearer`, or a bare `X-API-Key`) |
| `status`                                            | `active`, `deprecated`, `deleted` from `_meta.io.modelcontextprotocol.registry/official`                                           |
| `published_at`, `registry_updated_at`, `fetched_at` | Freshness. `fetched_at` is the last write, not the last read: an unchanged row is not rewritten (#2196)                            |
| `blocked_at`, `blocked_reason`                      | The takedown switch                                                                                                                |
| `remotes`                                           | The registry's `remotes[]` as the picker draws it (`[{type, url}]`); the document it came from is not stored (#2196)               |
| `deleted_at`                                        | When the row was retired; the retention sweep deletes an unpublished one 30 days later (see below)                                 |

**`mcp_connections`** — one member's connection to one server.

`id`, `user_id`, `registry_name`, `server_url`, `display_name`, `enabled`,
`permission_level` (`ask` | `reads` | `all`), `auth_mode` (`oauth` | `none` | `api_key`, fixed when
the connection is made), `status` (`active` | `needs_reauth` | `error` | `revoked`), `tool_count`,
`connected_at`, `last_used_at`, `last_error`.

**`mcp_connection_credentials`** — one row per connection, encrypted with the existing
`encryptSecret`.

`connection_id` (pk), `authorization_server`, `token_endpoint`, `registration_kind` (`dcr` |
`static`), `client_id`, `client_secret_enc`, `access_token_enc`, `refresh_token_enc`,
`scope`, `expires_at`, `issued_at`, `metadata` (the discovery document) — the OAuth half, all
nullable since #1269 — and `api_key_enc`, `api_key_header`, `api_key_prefix`, the key half. A
connection holds one or the other, never both; a `none` connection has no row at all.

**`mcp_connection_tools`** — what we learned from `tools/list`, and the switches.

`connection_id`, `tool_name` (pk together with the connection), `description`, `input_schema`,
`read_only`, `enabled`, `last_seen_at`. A tool the server stops advertising is marked stale,
not deleted, so a member's switch survives a server's bad day.

**`mcp_connect_attempts`** — the in-flight OAuth handshake.

`state_hash` (pk), `user_id`, `registry_name`, `server_url`, `code_verifier_enc`,
`redirect_uri`, `created_at`, `expires_at` — swept by a cron beside the auth-code sweep,
because a code verifier in a cookie is a verifier the browser can lose.

**`mcp_oauth_client_registrations`** — our identity at each authorization server.

`authorization_server` + `redirect_uri` (pk), `client_id`, `client_secret_enc`,
`registration_kind`, `registered_at`. DCR is per redirect URI, so a preview deployment and
production are different registrations; this is what keeps that from becoming a bug.

Existing tables touched: none structurally. `chat_agent_actions.tool` gains namespaced values
(`app:<connectionId>:<tool>`), so `CHAT_AGENT_TOOL_NAMES` stops being the only shape it holds.

## Layers

`controller → service → repository/client`, DI in `backend/config/`, as everywhere:

- `backend/clients/mcp-remote.ts` — **the only** module that speaks to a third-party server.
  Discovery, DCR, token exchange, refresh, `initialize`, `tools/list`, `tools/call`. One home
  for the egress policy below.
- `backend/repositories/mcp/marketplace-repository.ts` — catalog, connections, credentials,
  tools, attempts.
- `backend/services/mcp/marketplace/*` — catalog sync, connect flow, token lifecycle, tool
  catalogue, the router.
- `backend/services/chat/chat-agent-tools.ts` — unchanged in shape; a second resolver supplies
  remote tools for a turn.
- `backend/controllers/mcp-marketplace.ts` — thin; both the site's routes and the assistant's
  turn call the same service.
- `backend/config/mcp.ts` gains the marketplace wiring beside the existing provider wiring.

## Routes

| Route                                         | Job                                                                                          |
| --------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `GET /api/mcp/marketplace/servers?q=&cursor=` | Search our mirror; Arabic fields where present                                               |
| `POST /api/mcp/marketplace/connections/start` | Discovery + DCR + PKCE, answers the authorize URL                                            |
| `GET /mcp/callback`                           | Third-party redirect; validates state, exchanges the code, ingests tools, lands on the sheet |
| `GET /api/me/mcp/connections`                 | The outbound list, with status and tool counts                                               |
| `PATCH /api/me/mcp/connections/[id]`          | `enabled`, `permission_level`, `display_name`                                                |
| `DELETE /api/me/mcp/connections/[id]`         | Revoke at the provider where it supports it, delete locally                                  |
| `PATCH /api/me/mcp/connections/[id]/tools`    | One tool's switch                                                                            |
| `GET /api/cron/mcp-catalog`                   | Daily registry sync, resumable; `CRON_SECRET` guarded like the others                        |
| `GET /api/admin/mcp/catalog?q=&cursor=`       | The takedown list, blocked rows included                                                     |
| `PATCH /api/admin/mcp/catalog`                | Block with a reason, undo a block, or write the Arabic overrides                             |
| `GET /admin/mcp/marketplace`                  | Takedown list: hide or block a row with a reason                                             |
| `GET /account/connected-apps`                 | Redirects to `/mcp/apps?tab=inbound`; the page keeps its URL, not its body                   |

`/mcp/callback` is `no-store` and requires a session: it is the only route where a stranger's
redirect becomes credentials.

## The connect flow

1. The member taps a row. `POST .../connections/start` runs discovery:
   `GET {url}/.well-known/oauth-protected-resource` → the authorization server(s), then
   `GET {authorization_server}/.well-known/oauth-authorization-server` → endpoints and scopes.
2. No cached registration for this authorization server and redirect URI, and the server
   offers `registration_endpoint` → DCR with our client name and redirect URI. A server that
   refuses DCR is not connectable — unless the row carries a reviewed pre-registered client, in
   which case step 1 and step 2 are both skipped («Pre-registered clients», below).
3. Build the authorize URL: PKCE S256, `state`, our scopes mapped to what the server advertises.
   Store the attempt (verifier encrypted, hashed state), then redirect.
4. The provider consents and redirects to `/mcp/callback?code&state`.
5. We validate the state, exchange the code, encrypt the tokens, `initialize`, `tools/list`,
   upsert `mcp_connection_tools`, and land on the post-connect screen.
6. Refresh happens on use: an expired access token is refreshed behind a per-connection lock;
   `invalid_grant` marks the connection `needs_reauth` and the row says «أعد الربط» rather than
   failing a turn with a provider error.

### A row that needs no consent screen (#1269)

Steps 1–6 are the `oauth` branch. A row whose `auth_mode` is `none` or `api_key` has nothing to
consent to, so `POST .../connections/start` connects it in the same request and answers
`{ connectionId }` instead of `{ authorizeUrl }`:

- **`none`.** The connection is created with `auth_mode: 'none'`, `tools/list` is read with no
  credential, and the tool list is the proof of the link. No credential row is written.
- **`api_key`.** The key arrives in the request body (never a URL), is encrypted with
  `encryptSecret`, and is written to `mcp_connection_credentials.api_key_enc` with the header and
  prefix the row documents. `tools/list` is read with it once, so a wrong key lands on the
  connection screen as a state to repair rather than as a silent failure.

Measured 2026-11-12: `https://docs.mcp.cloudflare.com/mcp` answers `initialize` and `tools/list`
without a credential and `404`s every `/.well-known` path — the no-auth server the store used to
hide. `https://mcp.postman.com/mcp` answers `401` with `WWW-Authenticate: Bearer
resource_metadata="…"` and `API key required`, and Postman documents the key as a bearer token in
`Authorization` — the `api_key` row the flow was missing.

A key is replaced, never re-pasted into a consent flow: the connection screen offers «استبدال
المفتاح», which re-encrypts and re-reads the tool list. A `401` from a key or a `none` connection is
`needs_reauth` with a sentence naming that repair; only an OAuth token is refreshed.

### A refusal is not always a dead grant (#1230)

A provider can refuse a call the connection is otherwise allowed to make, because the token it
issued lacks the permission that tool needs. That answer is `403` with RFC 6750's
`error="insufficient_scope"` and the permission in `scope="…"` — measured on Supabase, 2026-11-11,
where `execute_sql` asks for `database:write` and `get_publishable_keys` for `secrets:read`. It is
**not** an expired grant: refreshing returns the same scope set, so the flow records the sentence
naming the permission and keeps the connection `active`, and the post-connect screen offers the
wider consent (`توسيع الصلاحيات`), which is the same flow again on the connection the member
already holds. A `401`, or a `403` carrying `invalid_token`, still means what it meant: refresh once,
then `needs_reauth`.

The post-connect screen also draws the grant the token response named, as the provider named it.
That set is the only honest answer to "what may this app do": `tools/list` is not filtered by it —
Supabase advertised all 36 tools under a two-scope grant — so a tool list alone says which tools
exist, not which ones will run.

**The set comes from the row, not from a guess** (#1230, ADR-0164). A catalogue row may carry a
measured scope set (`backend/config/mcp-scopes.ts`), and it is sent in **two** places — the RFC 7591
registration body and the RFC 6749 authorization URL — because providers disagree about which one
they read, and sending both costs nothing. Measured on Supabase, 2026-11-11, with isolated clients on
a loopback redirect: the authorization URL's `scope` is **ignored** (asking for `database:read`
returned all 13 published scopes, and a made-up scope was forwarded to the consent page
unvalidated), while a client **registered** with `database:read projects:read` receives exactly those
two and keeps them on refresh. A row absent from the table asks for nothing: the provider's own
default is the grant, which is what every row did before the table existed.

Supabase's entry asks for the eight its tools use — `organizations:read`, `projects:read`,
`projects:write`, `database:read`, `database:write`, `analytics:read`, `edge_functions:read`,
`edge_functions:write` — and leaves out `secrets:read`, `environment:read`, `environment:write`,
`storage:read` and `storage:write`, which no tool of its 36 calls. The writes stay in because the
`ask` level already cards every write: a carded write refused for scope would be worse than the card.
`get_publishable_keys` is the one tool this costs — it asks for `secrets:read`, refuses with that
name, and the wider consent grants it.

The registration remembers the set it was created for
(`mcp_oauth_client_registrations.scope`), because a provider can bind the grant to the client
(measured: Supabase): a cached client made for `database:read` keeps returning `database:read`
however the member re-consents, so a changed set re-registers on the next connect and a callback
whose client no longer matches refuses to complete. The one exception is a pre-registered client,
which has no provider default and no registration of ours: its reviewed entry names the scopes its
app was created for, and they are sent at authorization.

### Measured against real servers (2026-11-10, re-measured 2026-11-11)

Eleven popular remote servers, probed for RFC 9728 resource metadata, an authorization server and
dynamic registration:

| Server                                          | Connectable       | Why not                                                                                                                                                  |
| ----------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linear, Sentry, Supabase, Canva, Cloudflare     | yes               | DCR + PKCE S256 published                                                                                                                                |
| Vercel                                          | yes, DCR refused  | DCR endpoint is published but refuses our callback with `invalid_redirect_uri`; a reviewed console client with the approved callback is now in the table |
| Atlassian                                       | yes               | root 404, but the `401` names the path-aware document; tenant AS publishes DCR                                                                           |
| Stripe                                          | yes               | `mcp.stripe.com` publishes RFC 9728 + AS metadata + DCR (it did not on 2026-11-10); its catalogue row probe was still pending on 2026-11-11              |
| GitHub                                          | retired           | the coding agent's GitHub App is the single door; the hosted MCP gateway refuses tokens from sanctioned-region accounts                                  |
| Notion, Figma                                   | yes               | measured from the deployment's egress; both publish metadata and DCR — the earlier `403`/`451` were this network, not the provider                       |
| Cloudflare docs (`docs.mcp.cloudflare.com/mcp`) | yes, as `none`    | `initialize` answers with no credential; every `/.well-known` path is `404` — measured 2026-11-12 (#1269)                                                |
| Postman (`mcp.postman.com/mcp`)                 | yes, as `api_key` | `401` + `WWW-Authenticate: Bearer resource_metadata="…"`, body `API key required`; the key is documented as a bearer token — measured 2026-11-12 (#1269) |

The 2026-11-10 table read as "four of the most requested apps cannot be connected". Measured again
from the deployment on 2026-11-11, that was true of **one**: GitHub. Atlassian and Stripe publish
what the flow needs (Atlassian behind the `401` challenge the probe already follows), and Notion and
Figma publish it too once the request comes from a datacenter that is not geo-blocked. A
pre-registered client is still the right mechanism for the providers that genuinely refuse DCR, but
it is no longer the reason the other four were missing.

A server that publishes no resource metadata at all is still refused, and phase 2's catalogue says
which rows can be connected before a member taps one («The connectable verdict», below), rather than
explaining it after a refusal.

Only one row has a measured scope set so far — Supabase's eight, in
`backend/config/mcp-scopes.ts` — because only that connection has been observed. Adding a provider
to the table is the same kind of act as adding a pre-registered client: measure what it grants when
asked, record the day, and let the row say nothing (and take the provider's default) until then.

### Pre-registered clients (#1229)

A provider that publishes everything except `registration_endpoint` cannot be reached by the flow
above. Guessing its endpoints is the refusal the client exists for, so the alternative is a
**reviewed entry**: the endpoints a person measured, and a client a person created in that
provider's console.

- **The table is code, the secret is environment.** `backend/config/mcp-static-clients.ts` names,
  per catalogue row, the authorization server, both endpoints, the scopes and the token-endpoint
  auth method, with the date each was read. The console supplies only
  `MCP_STATIC_CLIENT_<KEY>_ID` and `MCP_STATIC_CLIENT_<KEY>_SECRET`. A definition with no
  `client_id` is inert: its row behaves exactly as before.
- **A row with a client skips discovery and registration.** `start` and `complete` build the same
  discovery shape from the entry, so the authorize URL, the token exchange and the refresh path do
  not branch on where the endpoints came from. `mcp_connection_credentials.registration_kind`
  records `static`, and the secret is encrypted on the way in like a registered one.
- **The probe cannot veto it.** A pre-registered row is `connectable` even when the provider hides
  its metadata from our probe, because a person measured the flow; the document is still read for
  the brand mark, and the egress policy can still refuse the host. The Admin Console shows a
  «عميل مسجّل مسبقاً» badge, so verification is a decision about a known path.
- **A provider the registry does not carry can be a curated row.** There is nothing for the
  mirror to copy, so `catalog-service.ts` writes the row itself (`CURATED_SERVERS`) on every
  sync, before the sweep that retires rows the registry stopped serving. It is a publisher entry,
  not a vouch: the admin still verifies it, and the store still hides it until its verdict is true.
- **Adding a provider** is: measure its resource and authorization metadata, create the app in its
  console with the callback `https://royaraqamia.com/mcp/callback`, add the definition and the two
  environment variables, run the sync, then verify the row in the Admin Console.

Which path each provider takes today:

| Provider                                    | Path                                                            | Client                                    | Scopes                 |
| ------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------- | ---------------------- |
| Linear, Supabase, Sentry, Canva, Cloudflare | DCR                                                             | none                                      | provider default       |
| Vercel                                      | static once `MCP_STATIC_CLIENT_VERCEL_ID` / `_SECRET` are set   | `MCP_STATIC_CLIENT_VERCEL_ID` / `_SECRET` | `openid email profile` |
| Atlassian                                   | DCR (path-aware resource document, tenant authorization server) | none                                      | provider default       |
| Stripe                                      | DCR (`access.stripe.com/mcp`)                                   | none                                      | provider default       |
| Notion, Figma                               | DCR                                                             | none                                      | provider default       |

## The catalogue mirror (phase 2, #1223)

### The registry is bigger than one invocation

Measured 2026-11-10: `GET /v0/servers?version=latest&limit=100` answers **more than thirty
thousand rows**, and a sweep that pages through all of them does not finish inside the 60s a
serverless function gets. The mirror is therefore a **resumable pass**, not one request:

- `mcp_catalog_sync_state` holds one row: where the run stopped (`cursor`), when a full pass began
  (`pass_started_at`), how many rows it has seen (`pass_rows`), and when the last run finished.
  `last_run_completed` and `last_run_pages` say whether that run closed its window and how far it
  read.
- A run pages until its own 35s deadline, saves the cursor, and the next run continues. A window is
  closed only by a run that reaches the last page: a run the clock cuts short leaves `last_run_at`
  at its old value and resumes the same `updated_since`, so the rows it never read are not skipped.
  Two truncations in a row are an error the scheduled caller sees.
- `version=latest` is the registry's own dedupe. Without it the API returns every published
  version of every server, and the mirror would keep whichever one was written last.
- After the first completed pass, a run is **incremental**: `updated_since` = the last run minus
  one hour. That is also the only query that reports a server the registry removed, because the
  API includes deleted rows whenever `updated_since` is set.
- A row the registry stopped serving is marked `deleted`, never removed by the pass: a live
  connection references it. That marking happens **only when a pass reaches the end and clears two
  floors**: at least 100 rows, and at least half of what the store already holds. A pass that ends
  after a handful of rows is an outage, and a pass that saw a fraction of the catalogue is a
  truncated registry; neither may empty the screen. A genuine reset below that bar is deliberate:
  clear `mcp_catalog_sync_state.pass_completed_at` and the next run is a full pass again.
- **The projection is written only when it changed.** The repository compares the payload with the
  row it is replacing and skips a row that says the same thing, so a pass over an unchanged
  registry writes nothing (#2196). The pass remembers membership in `mcp_catalog_sync_seen` (the
  names it read, 32 bytes each) instead of stamping a timestamp into every 1.5 KB row; the
  completed pass in one statement marks every catalogue row not named there `deleted`.
- **Retention deletes what nobody published.** A row retired by the registry that never got a
  vouch, a rank, a takedown, a connection or a verification event is deleted 30 days after
  `deleted_at`; everything else is kept, because a connection or the log references it.
- A failed or truncated run does not move the incremental baseline, so the next run re-reads what it
  missed.

The schedule is **daily**, not hourly: the origin runs no cron service, and the
two that already exist are. The pass is time-budgeted and resumable, so moving to hourly is a line
in `.github/workflows/scheduled-jobs.yml` and nothing else.

### The connectable verdict

`connectable`, `connectable_reason` and `probed_at` are columns, because the answer has to reach
the screen **before** the tap. The probe is the connect flow's own discovery under a 4s ceiling.
What it measures depends on the row's `auth_mode` (#1269), because a row's decision is what the
verdict is about:

- **`oauth`:** resource metadata, authorization metadata and a `registration_endpoint` (or a
  reviewed pre-registered client). All three present is `connectable`; otherwise the row carries
  one of `no_metadata`, `no_registration`, `blocked` or `unreachable`. When no document answers,
  the probe also runs an unauthenticated `initialize` and records what it saw — a Cloudflare docs
  server is `no_metadata` beside a measured `none`, which is the evidence the admin switches the
  row with.
- **`none`:** an unauthenticated `initialize`. It answering is `connectable` and measured `none`;
  a `401`/`403` is `needs_credentials` with the measured mode beside it, because the decision and
  the server disagree.
- **`api_key`:** the endpoint answering a credential challenge is `connectable`, because the key
  is the thing the member supplies and the probe does not have one. A host that never answers is
  `unreachable`; a host that answers the handshake without one is `connectable` and measured `none`.

`probe_auth_mode` records the measurement (`oauth`, `none`, `api_key`, or `null` when the server
answered nothing recognisable), and the Admin Console draws it beside the mode an admin chose.
Changing the mode clears the verdict in the same write, because the measurement was taken against
the old flow.

It is filled **on demand**, for the rows a screen actually draws:

- A search returns a page of at most 20 rows; the unprobed ones among them are probed **after**
  the response is flushed (`after()`), at most five per request. A member's search never waits on
  five strangers' servers.
- A verdict stands for seven days; a row whose effective address
  (`coalesce(remote_override, remote_url)`) moved loses it in the same write, because the address is
  what was measured.
- `null` is a third state, not a silent "no": the Admin Console says «لم نتحقق بعد», and the row is
  not in the store until an admin has a verdict and verifies it. A member's store never lists a row
  whose verdict is not `true`, and a probe that times out is recorded as `unreachable` rather than
  `no_metadata`, because a server that never answered is not a server that published nothing.

### Choosing a remote

The registry publishes several `remotes[]` for one server, and the mirror keeps
only the first `streamable-http` entry the egress policy accepts. That first entry
is the publisher's ordering, not a judgement about which server a member needs:
`com.cloudflare.mcp/mcp` lists `https://docs.mcp.cloudflare.com/mcp` — a no-auth
docs server — and the account server at
`https://observability.mcp.cloudflare.com/mcp` beside it, which publishes OAuth.
The mirror measured the address the probe could not open as OAuth, and the store
hid a server that can be connected; #1269 gives the row the mode that opens it,
and the choice below is still the admin's when they want the other address.

So the address is a decision an admin can make:

- **`remote_override`** holds it, and the sync never writes it — the same shape as
  `title_override`. The **effective address** is `coalesce(remote_override,
remote_url)`: the probe measures it and the connect flow opens it, so the verdict
  an admin reads is about the server a member will actually reach.
- **Selecting is a list and a field.** The Admin Console lists the `remotes[]`
  from the row's `remotes` column and accepts any `https` URL the egress policy
  would let us fetch. A URL nobody selected is never probed; clearing the field
  follows the registry's own choice again, so a pinned address is a deliberate act
  and not a default.
- **The probe asks three sources, in this order:** the root
  `/.well-known/oauth-protected-resource`, the path-aware
  `/.well-known/oauth-protected-resource/<resource-path>`, and finally the
  `resource_metadata="…"` URL a `401` on the MCP endpoint names in
  `WWW-Authenticate`. A `404` at the root followed by a `200` at the path-aware
  address is **connectable**, not `no_metadata`; only a host that answered nothing
  at all is `unreachable`.
- **A moved address loses its verdict.** Changing the override clears
  `connectable`, `connectable_reason`, `probed_at` and the probe's mark in the same
  write, exactly as a registry URL change does, and the row reads «لم نتحقق بعد»
  until «فحص الآن» runs. The registry moving its own first remote does **not**
  clear a verdict that was measured at an override, because that address did not
  move.

### The store is curated (ADR-0162)

The mirror and the store are two different lists. The mirror keeps every active `streamable-http`
row so an admin can find a server by name; the store draws only rows that satisfy all of:

- `verified_at is not null` — an admin vouched for the publisher, the name, the description and the
  mark. Verification is a decision, not a measurement.
- `connectable is true` — the probe measured what the row's mode needs: RFC 9728 metadata and a
  registration endpoint for `oauth`, an unauthenticated handshake for `none`, a reachable endpoint
  for `api_key`. A row whose verdict is `null` or `false` is not offered; the admin screen is where
  «لم نتحقق بعد» and «لا يمكن ربطه» live.
- `status = 'active'` and `blocked_at is null`.

Verification is refused when the probe has not measured the row connectable, and the sync re-probes
verified rows on every run, so a server that goes down stops being offered and one that comes back
returns without an admin remembering it.

The first day is seeded: the six providers measured connectable below — Vercel, Linear, Supabase,
Sentry, Canva and Cloudflare — are verified by the sync. `verification_withdrawn_at` records an
admin's withdrawal, so the seed is a bootstrap and never overrules the person. The probe still
decides whether each one appears, because the store's query asks for `connectable = true`.

A brand mark comes from three sources, in this order: **`icon_override`** (a mark we ship
ourselves), the server's RFC 9728 `logo_uri` (written by the probe), and the registry's `icons`
(rewritten on every sync). Measured on 2026-11-11, the first two were empty for every row members
ask for most, so the store drew eleven monograms; the marks now ship as white SVGs in
`public/brand/mcp` and `icon_override` holds their same-origin path, written by the sync only where
it is null so a later change survives. The member's browser still never fetches a third party: a
shipped path is served as it is, any other URL goes through `/mcp/icon?name=<registry>` and the same
egress policy, and a row with neither draws a monogram. Canva has no mark in the source set, so it
keeps its monogram rather than a made-up logo.

The Latin name is the same seam: `title_override` is written by an admin and survives the sync, so
`com.vercel/vercel-mcp` draws as **Vercel**. The registry's own `title` stays beside it for the
Admin Console and for a future upstream correction.

The store is drawn in one query, ordered by `featured_rank` (lower first, null last) then
`registry_name`. A curated directory is small enough that it needs no keyset cursor, so the table
needs no generated sort key; a newly verified row appears after the featured ones until an admin
gives it a rank.

### Search

`GET /api/mcp/marketplace/servers?q=&cursor=` reads the mirror, never the registry. The searched
text is one column (`search_text`: the drawn title — `title_override` over the registry's `title` —
the description, both Arabic overrides, and the registry name) maintained by a trigger, with a
trigram index, so a member who types «نوشن» finds a row an admin translated, one who types
`notion` finds it before anyone did, and one who types the name an admin gave a row finds it
without knowing its registry key. A blank `q` is the whole catalogue.

The trigger rather than a generated column is the migration's constraint: recreating a generated
expression rewrites the table, and `mcp_catalog_servers` holds every row the registry publishes
(#1260, #1262). `drop expression` converts the column without touching a row, and the trigger keeps
it true on every write. An `or()` over the two titles was the alternative; it is the filter-syntax
hazard above and it cannot use one trigram index.

The Admin Console's list is ordered `registry_name ASC` and its cursor is that key: a title ordering
would read nicer and cost a two-key cursor interpolated into a PostgREST `or()`, which is the filter
syntax hazard `backend/shared/postgrest-or-filter.ts` exists for. The member's store uses the
curated order above and one bounded query. The catalogue is searched, not ranked.

### Takedown and the Arabic overrides

There is no approval queue: every `active` row appears. `/admin/mcp/marketplace` can block one
**with a reason**, which `start` already refuses on with its own sentence, and undo it. The same
screen writes `name_ar` and `description_ar`; a brand keeps its Latin name, and the description
shows the registry's English until an Arabic one is written.

The admin screen's words live in `shared/contracts/mcp-catalog.ts`, not in `shared/copy/`: that
directory is the site↔app seam, and `scripts/check-parity.mjs` refuses a copy source no ported
component claims. There is no admin console in the app, so a copy file for it would have one side.

## Egress policy (one module, non-negotiable)

Third-party URLs entered by nobody we trust, called from our infrastructure:

- `https:` only, port 443, no userinfo in the URL, no fragments.
- Reject IP literals; reject private, loopback, link-local, CGNAT, multicast and IPv6 ULA
  ranges; reject `localhost`, `.internal`, `.local`, and any host that resolves into those.
- No redirects (or one, re-validated); no cookies; no ambient credentials; no proxy env vars.
- 5s connect, 20s total, 1 MB response cap, JSON-RPC errors surfaced as tool errors.
- The host is pinned per connection at connect time; a later response cannot move it.
- A connection's tools are read again on reconnect only, never mid-turn.

## Tool injection and the turn

- **Namespacing, two forms.** The model sees `app_<slug>_<tool>` — sanitized to `[a-z0-9_]`,
  ≤ 64 characters, unique per member, never persisted. The audit row stores
  `app:<connectionId>:<tool>`, which a rename or a second account with the same name cannot
  disambiguate wrongly; the card resolves its display name from the connection. Neither form is
  ever an argument the model can set.
- **The router.** Before a turn, score each enabled remote tool's name and description against
  the member's message (lexical, no model, no tokens), take the top 16, always add the 21
  first-party tools. Cross-connection duplicates resolve by score, not by connect order.
- **The fallback.** `find_app_tools` is a read tool that searches every enabled connection's
  tools and returns the matches; the next round injects them. Without it, a miss is silent.
- **Writes.** `readOnlyHint === true` → `read`. Anything else → `write`, drawn as a proposal
  whose sentence names the app and the arguments. Confirming calls the remote server; the result
  lands on the action row. `permission_level: reads` allows read-only tools to run and still
  cards every write; `all` follows the member's explicit choice per app.
- **Untrusted output.** A remote tool's result is data, never an instruction. It is bounded at
  `maxResultChars`, it cannot change the level, the switches, or the tool list, and a result
  that looks like a prompt does not get a second round with more tools.
- **Budget per turn.** At most 3 remote calls, inside the existing bounded rounds and the
  existing `AbortSignal`. A turn that hits the ceiling answers with what it has, like the
  round limit does today.

## Plans and metering

- **Connections, one pool.** `mcp_connected_apps` becomes free 5 / pro 50, and the count is
  `distinct live inbound clients` + `active outbound connections`. Nothing reserves a slot for a
  direction, so five outbound apps and no inbound is a valid account, and the refusal sentence
  names the shared total rather than pointing at a tab.
- The count lives in two places that must move together: the Postgres `owned_item_count`
  function (`20261111120000_owned_item_count_keeps_mcp_apps.sql` is its current shape) and its
  TypeScript twin (`backend/repositories/plans/usage-repository.ts`, the `mcp_connected_apps`
  branch). Both gain the outbound sum, and `plan_limits` moves 1 → 5 and 10 → 50 in a migration.
- The pricing page is part of this change, not a follow-up: `frontend/ui/plans/pricing-view.tsx`
  (`MCP_KEY`), the account plan card, `backend/loaders/plans.ts`'s label and
  `supabase/tests/plan_reads_test.sql` all quote the old 1 / 10 and the old "inbound only" wording.
  The new label must name both directions.
- **Calls.** A new `usage_limits` row, `mcp.call` («استدعاء تطبيق خارجي»), free 5 / pro 50 a day,
  decremented by every remote call — read or write — with `USAGE_COUNTERS` in
  `shared/contracts/plans.constants.ts` naming it so a typo is a type error. The seeded
  `mcp.tool.write` row stays unused for the reason it was never used: its label says "inbound
  write", and pointing the outbound path at it would make the pricing page lie.
- A write that never reaches the server — a card the member declines — spends nothing.
- Visitors get zero, as `VISITOR_ITEM_CAPS.mcp_connected_apps` already says: an external app has
  no visitor path.

## Surfaces

**The sheet** (`ServicesSheet`): one new row under the nine apps, «متجر التطبيقات», separated by
a divider and a section label so a stranger's app never reads as ours. Its words join
`shared/copy/shell-services.json` → `services-copy.ts` + `ServicesCopy.kt`; `Services.test.tsx`
and `ShellServices` fail until both clients draw it.

**The marketplace screen** (`/mcp/apps`): two tabs, with the tab carried in the URL (`?tab=`), so
a tab is still a shareable state and the back button still works.

- _تطبيقاتنا المتصلة بنا_ — the existing inbound grants list, rendered here rather than linked
  away. `/account/connected-apps` becomes a redirect to `?tab=inbound`, which is what keeps the
  account row, a bookmark and the app's screen table resolving.
- _تطبيقات نور_ — search over the verified store, the connect button, the connection cards with
  status, tool count, last used, and the permission level.

A row's title is the server's own name, in Latin: Notion is called Notion, and transliterating a
brand is a way to look wrong in two languages. What stays Arabic is everything around it — the
chrome, the states, the buttons — and the description, which shows the registry's English until
an admin fills `description_ar` for that row. No machine translation at ingest: a catalogue of
five hundred guessed Arabic paragraphs is worse than five hundred honest English ones.

**The post-connect screen** (`/mcp/apps/<id>`): name, what it can reach, every tool with its
switch, which ones write, and «افصل».

**States both clients declare**, per the house rule that a screen's states are the server's
answers: signed out, plan at cap, search empty, server unreachable, needs re-auth, token
expired mid-turn, tool list changed since connect.

Copy: `shared/copy/mcp-marketplace.json`, generated to both clients, `npm run copy:generate`.

## Native

The app's sheet gains the same row and the same section; the marketplace and connection screens
are ported from the same route, copy and states, with `docs/mobile/parity.json` and
`docs/mobile/screens.json` flipped in the same change. The port is switched on by `check:visual`
at 393 × 852 @ 2.75 like every other; until it passes, the document draws the surface. The
release note rides the same pull request (`npm run android:note`), in Arabic, for a user.

## Phases

1. **Foundation** — the six tables, the shared `mcp_connected_apps` count in Postgres and its
   TypeScript twin, the egress-policy client with its tests, discovery and DCR, the
   connect/callback flow proven against one real server. No UI. **Landed:** #1215, #1220, #1222.
2. **Catalog** — the mirror cron, search, the takedown screen (hide or block a row, with its
   reason — it is the one control a catalogue without an approval queue keeps), Arabic overrides.
   **#1223**
3. **Surfaces** — the sheet row, the marketplace screen, the post-connect screen, the inbound
   tab, the copy files. **#1224**
4. **Assistant** — remote tools in the registry, the router, `find_app_tools`, proposal
   mapping, permission levels, the turn budget. **#1225**, with the token refresh it depends on:
   **#1227**
5. **Metering** — the `mcp.call` row and its enforcement, the per-connection budget and the
   composer's meter. **#1226.** **Landed:** #1281.
   (The 5 / 50 numbers and the pricing page left this phase: they landed with the count, in
   `20261114150000`, because a pool of two directions at 1 / 10 is a cap nobody can use. #1222)
6. **Native** — the two screens, the sheet row, the parity rows, the visual gate. **#1228**
7. **Curation** — verification, the store query, featured order, brand marks, the icon proxy, and the
   Admin Console's approval. **ADR-0162.**

The two questions the plan could not settle in code were filed with their measurements: the
providers that refuse DCR (**#1229**) and the scopes a connection asks for (**#1230**). Both are
settled: a provider that refuses registration takes a reviewed client (ADR-0163), and a row's scope
set is asked at registration as well as at consent (ADR-0164).

The one gap left after those was the absolute in decision 6: an OAuth-only flow could not open a
server that needs no credential or a member's key. **#1269** settles it — a row carries an
`auth_mode`, the probe measures beside it, and the connect flow has a branch for each mode
(ADR-0155, 2026-11-12 amendment).

## Risks

- **Prompt injection through a tool result.** The mitigation is structural (a result cannot
  grant itself permissions; writes always card), not a sentence in the prompt.
- **A stranger's bug becomes نور's answer.** A server that returns an error gets a tool error,
  logged with its connection id; the member sees «تعذّر الوصول إلى التطبيق».
- **Registry preview.** The docs say breaking changes and data resets are possible; the mirror
  upserts by `registry_name` and tolerates a row vanishing, so a reset is a re-fetch, not a
  migration.
- **Cost.** The router keeps per-turn payload O(relevant); the hard ceilings are 16 declarations,
  3 remote calls and the existing round cap.
- **Egress.** One module owns every outbound request, so the policy is one diff to review, and
  `security-review` must run on this change before it lands.
- **Curation is a human bottleneck, on purpose.** The store shows only what an admin verified; the
  registry's long tail stays in the Admin Console, searchable and one action from being approved.
  That is the trade the owner chose: a stranger's server is not one tap from a member's inbox. The
  compensating controls remain the probe, the takedown switch, and the permission levels.

## Settled, but provisional

The four questions this plan opened are answered above: `mcp.call` at free 5 / pro 50 counting
every call, brand names left in Latin with English descriptions until an admin fills one, the
free plan keeping the feature, and reads metered rather than riding the turn.

Two of those numbers are guesses about behaviour rather than facts about cost, and the first
measurement should settle them: 5 calls a day is roughly one app-using turn on free, and 5
connections across both directions is a pool a member with one agent and three apps drains
quickly. Both live in `plan_limits` and `usage_limits`, so changing them is a seed row, not a
design.
