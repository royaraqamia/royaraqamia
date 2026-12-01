# The assistant program

What it takes for «نور» to have eyes, hands, ears, memory and time — on one registry and one
trust model — without giving a language model ambient authority over a member's account.

Status: accepted program, phases land as separate pull requests. Decisions:
[0180](../adr/0180-a-write-carries-a-tier-and-trust-is-granted-per-tool.md),
[0181](../adr/0181-the-eyes-are-the-screens-own-state.md),
[0182](../adr/0182-memory-is-identity-facts-and-cited-recall.md),
[0183](../adr/0183-one-tool-registry-serves-the-agent-and-the-mcp-server.md),
[0184](../adr/0184-a-scheduled-run-is-a-turn-without-a-witness.md),
[0185](../adr/0185-an-embedding-model-is-not-the-chat-model.md).

## Where it stands

Verified against this checkout, not estimated.

| Piece             | Today                                                                                                                               |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Turn              | `ChatAgentService.turn` streams over SSE, bounded rounds, one clean retry, a turn row, a resumable runner                           |
| Tools             | 46 first-party declarations (28 read, 18 write); 43 on a turn with no app, screen or web search                                     |
| Writes            | proposed as a card, executed only by the member's confirm on their own session                                                      |
| External apps     | capability vocabulary + meaning rank + `find_app_tools`; `readOnlyHint` runs, the rest cards; 3 calls per turn, 2 per connection    |
| Own MCP server    | 37 tools over 7 products, OAuth, scopes, plan caps, user-scoped client                                                              |
| Skills            | 283 vendored specialists: a shortlist per turn, one body by tool, a row per turn (#1449); the member never chooses (ADR-0232)       |
| Attachments       | image, PDF, document, text, voice — read inside the turn                                                                            |
| Memory            | identity block, cited recall (at most six items) and a rolling thread summary; the last 20 messages hold whatever the budget leaves |
| Page awareness    | the surface's own snapshot as a system block, capped at 2,400 chars; a resumed turn answers without it (ADR-0181)                   |
| Scheduling        | A daily sweep claims `agent_tasks` under a lease, with a per-run/per-day budget and two stops (ADR-0184, #1444)                     |
| Account awareness | identity block every turn (name, handle, plan, apps). No profile read tool                                                          |
| Plans             | free 10 turns a day, Pro 40, member and project counters, per-day reset at Damascus midnight                                        |

### The coverage table

The gap is not "more tools". It is that two registries hold different halves of the same
product, and six of the nine sheet apps have no tool at all.

| Product             | Assistant | MCP server | Missing                                  |
| ------------------- | --------- | ---------- | ---------------------------------------- |
| News                | 2         | 0          | search, archive by date                  |
| Rates               | 2         | 0          | metals, conversion amount                |
| Scan                | 1         | 0          | act                                      |
| Quran               | 4         | 0          | bookmarks, progress                      |
| Athkar              | 2         | 0          | completion                               |
| LinkSnap            | 5         | 5          | —                                        |
| HabitFlow           | 3         | 6          | read, logs, archive                      |
| SpendTrack          | 3         | 9          | budgets, categories, reports             |
| Notes               | 5         | 0          | MCP door                                 |
| Community           | 4         | 7          | comments, reactions, reports             |
| Account             | 1         | 2          | profile read, username, avatar, sessions |
| Consultations       | 2         | 0          | bookings, reschedule, cancel             |
| Training            | 1         | 0          | enrolment state                          |
| Client work         | 1         | 0          | request state                            |
| MCP store           | 0         | 0          | connect, disconnect, trust               |
| Inbound MCP clients | 0         | 0          | list, revoke                             |
| Admin               | 0         | 0          | scoped reads, audited writes             |

## The shape

One turn is assembled from four context layers, in this order, each with its own budget:

1. **Identity** — the account's own row: name, username, email, avatar, plan, locale, timezone.
   Deterministic, no tool call, never the model's guess (ADR-0182).
2. **Screen** — the surface's own state: route, product, screen id, open overlays, focused
   record, allowlisted fields (ADR-0181). Session-scoped, redacted, never persisted.
3. **Memory** — saved facts plus cited recall, on top of a rolling thread summary (ADR-0182).
4. **Thread** — the last exchange, as today.

Capability comes from **one declarative registry**: `{id, product, mcpName, agentName, schema,
kind, tier, scope, handler}`. The MCP server and the assistant are two adapters over it
(ADR-0183). Authority comes from **tiers, not from a flag**: every entry declares its blast
radius, and trust is a row granted per tool (ADR-0180). Time comes from **a queue**: a scheduled
run is a turn with a ceiling, a budget and a digest (ADR-0184).

## Invariants

These do not change in any phase. A proposal that breaks one is refused, not debated.

- **The member is the caller.** `userId` comes from the session, never from a tool argument, and
  every schema is strict.
- **RLS is the boundary.** Both doors run on the member's own client. The service role is never
  a read path in a product surface.
- **Every write has a tier.** A missing tier fails the build. There is no default.
- **The confirm path is the only writer** for tiers 2 and 3, and the same executor writes the
  audit row for a granted tier 1.
- **Remote text is data.** A tool of an app we do not own can never carry instructions into the
  model, and a recall can never carry a command.
- **Attention is bounded.** Tokens, rounds, remote calls, recall items, skill bodies and run time
  all have a ceiling that is enforced outside the model.
- **Two clients or a reason.** A surface the assistant can see or act on is a pair (ADR-0098), or
  the row in `docs/mobile/parity.json` says why it is not.
- **A model change is a measurement**, not an opinion (ADR-0185).

## Phases

Each phase is one or more pull requests, lands green, and leaves the previous phase working.
Phases 1 and 2 are independent and can be swapped; the registry in phase 0 is the base both
stand on.

### Phase 0 — One registry, one identity

The foundation. Nothing else is safe to build on two registries.

- Extract `ToolEntry` and the two adapters; move the 22 agent tools and the 37 MCP tools under
  it with their current names.
- Add `tier` and `scope` to every entry. Tier assignments come from the table in ADR-0180.
- Add `GET /api/me` projection as the identity block, injected before the system prompt.
- Read `permissionLevel: 'all'` as the app's tier 0 and 1 tools; keep the column, change what it
  means, and migrate nothing (ADR-0180, decision 6).
- Parity test: an entry both doors declare projects to both with the same terms, and an entry one
  door declares carries a row with a reason in `one-door-exemptions.json` (ADR-0183, decision 5).
- One file lists the coverage matrix above, generated from the registry so it cannot be stale
  ([capabilities.md](capabilities.md), `npm run check:capabilities`).

**Exit:** `npm run check:tools` proves the shared projections agree and every one-door entry is a
recorded exemption; the turn behaves identically for
a member with no grants.

**Cost:** mostly mechanical. The risk is the MCP tool names moving — they must not.

### Phase 1 — Eyes

- `shared/contracts/screen-context.ts`: the snapshot type and the token cap;
  `screen-context-fields.ts` holds the per-surface allowlist and the structural denylist
  (`#1419`).
- A route provider and an overlay registry beside the assistant panel; a settle debounce; a
  session store.
- The turn carries the snapshot as a system block and says it cannot see a surface that opted
  out.
- Compose publishes the same snapshot; `docs/mobile/parity.json` gains the row; the visual gate
  is unchanged.
- `security-review` is mandatory on this change: it is the first time the agent reads the page.

**Exit:** for each of the 40 surfaces in `docs/mobile/screens.json`, a fixture proves the
snapshot is either meaningful or explicitly empty; no password, OTP, token or payment field can
appear in a captured snapshot, proven by a test that tries.

### Phase 2 — Memory

- `agent_memories` and `agent_memory_embeddings_1024` with RLS, plus the account-deletion cascade.
- The identity block stays layer one; facts are layer two; recall is layer three.
- Fact extraction runs after the answer, never in front of the stream, with a strict schema and a
  confidence floor.
- Rolling thread summary past the 20-message window.
- Account settings: view, edit, delete, export, per-scope toggle, "forget this conversation".
- `remember` as an explicit tool, so "remember that I prefer …" is a real promise.

**Exit:** a new conversation on day 30 knows the member's name, their stated preferences and the
one fact they asked to be remembered, and every injected item is traceable to a row.

### Phase 3 — Hands

- One tool pack per product, in the coverage table's order: LinkSnap, Notes, HabitFlow,
  SpendTrack, Community, Account, Consultations, Training, Client work, then the three content
  apps (News, Rates, Quran, Athkar, Scan).
- Admin entries last: behind `admin` scope, audited, declared only inside a verified admin's turn,
  and refused at execution without the flag. Reads are tier 0; writes are tier 2 or 3 and never
  grantable (ADR-0180, decision 10).
- MCP store and inbound clients: connect, disconnect, revoke, and grant a tool.
- Trust settings: the grants list, revoke, and the audit trail. The apps sheet draws the same
  rows.
- Budgets revisited with measurements, not guesses: the 3-call turn cap and the 2-call
  connection cap are re-derived from the eval runs.

**Landed:** News and Rates, read side (#1429): the day's digest cut to the plan's cards, one
story by id, the current pair on both bases with its quote date, and the series the page draws.

**Landed:** Quran, Athkar and Scan, read side (#1430): the 114 suras, one sura in a bounded
window, one Ayah by its reference, text search over the `check:quran-search` asset itself, the
two Athkar sets and their items, and the member's own scan history — a summary she can read and
clear, whose payload never leaves the device (ADR-0205).

**Landed:** LinkSnap and Notes, read and write side (#1431): the member's links and their
analytics, link create and update, and tier-3 deletes that name the link or note on the card.
LinkSnap reads its five MCP handlers' `structuredContent`; Notes has no MCP door and calls the
product service.

**Exit:** every row of the coverage table has at least a read and, where the product has a write,
a tiered write; a member can grant and revoke each of them.

### Phase 4 — Time

- `agent_tasks`, the claim/lease runner, the budget, the digest, the undo, the kill switches.
- `profiles.timezone` in the same migration as the task row, so no reminder is ever created
  without the zone it means (ADR-0184, decision 10).
- Reminders first (no tools), then read-only digests, then tier-1 actions.
- Delivery: the assistant thread plus push; no email until one exists.

**Landed:** the row and the member's clock (#1443): `agent_tasks` with owner-only RLS, a
`tier_ceiling` that cannot exceed 1, a per-run budget and a partial due index; `public.users.timezone`
defaulting to `Asia/Damascus` in the same migration; and the zone's schedule-to-instant arithmetic in
`shared/contracts/agent-tasks.ts`, with a test that pins the member's day and the Damascus meter day
at one instant. The runner that claims these rows is #1444.

**Landed:** the runner, the lease and the budget (#1444): `POST /api/cron/agent-tasks` calls one
daily sweep; `claim_agent_tasks` locks due rows with `for update ... skip locked` under a lease,
`attempts` allows two retries before the reaper fails the row, and `users.agent_tasks_paused` plus
`AGENT_TASKS_DISABLED` are the member's stop and the operator's. Each attempt writes an
`agent_task_runs` row with its token and call spend, so the three budgets are sums rather than
counters. A run is `answer` with a synthetic context: identity, memory and the task's prompt, no
screen and no history. The executor refuses a tool above the row's ceiling, a spent budget ends the
digest with a sentence rather than an error, and a reminder is delivered verbatim without a model.

**Landed:** the digest and the undo (#1446): every run writes one ordinary assistant message
naming what it executed, what it refused and why, and what could not be rolled back — a run with
no effect and no words says so. Each reversible tier-1 effect leaves an undo card against the
same message; confirming it runs the inverse through the existing confirm path and moves the
original audit row to `undone`. Only effects whose previous value the audit names get a card.

**Landed:** reminders and their delivery (#1445): `create_reminder` is a tier-1 write the member
confirms, and it snapshots `users.timezone` and the exact instant the member named — a delay is
added on the server, a wall clock is read in their zone, and a spring-forward hour that does not
exist is refused rather than guessed. The confirming line names the wall-clock time the row actually
holds; the card cannot know it before the run. The reminder run leaves the member's own sentence in
the thread and rings the phone through FCM only when `users.last_seen_at` says they are not here
(the same 60-second window the header reads), so an open app gets one arrival; the thread line is
written before the push, and a push that fails is logged without failing the run. No email: the
deployment has no sender.

**Exit:** a scheduled run at 06:00 records an expense the member asked for, cannot publish a post
or message a third party, and leaves one digest line with an undo that works.

### Phase 5 — Skills

The router stays, and it stops being the only way to reach a specialist. The
fleet (ADR-0232, ADR-0234) adds a catalogue the member hires from:

- **The catalogue is code**, not a table: `backend/services/chat/specialist-catalogue.ts` holds the
  key, division, Arabic name and role, mark, body, scope, tools, products, required apps, suggested
  asks, eval slice and retired flag. The body is Arabic, at most 4,000 characters, and pinned on
  every turn of a thread that names its key; the router is off inside that thread. The general
  assistant keeps the router and `load_specialist` unchanged.
- **The turn declares only what the entry names and the member has**: `catalogue.tools` filtered
  by the member's grants and the turn's allowed set (ADR-0180). An `advises` entry declares no
  tool, so it can never produce a confirmable action; a coding entry may name the coding tools,
  which still run in the execution plane (ADR-0219).
- **The waves are content, not schema**: about forty bodies authored in Arabic, then the 143
  knowledge-only bodies translated and de-tooled, then the 122 platform-bound ones enabled per
  connected app. Each wave is one module change with its eval slices.
- **The member's door is the hub** at `/assistant` («الفريق»), the list is the Chats tab in every
  client, and a turn outlives its request so closing the tab no longer cancels an answer
  (ADR-0233). The threads are many, titled and archived (ADR-0113's amendment).

- Embed the 283 specialists; route top-k instead of a two-call guess; load at most one body per
  turn by default, with `maxResultChars` honoured. **Landed** (#1448): a shortlist of five, the
  committed artifact, the lexical fallback, and one body per turn enforced in code.
- Per-skill outcome telemetry: did the answer that loaded it score better on the eval suite?
  **Landed** (#1449): a row per offered specialist and the one body the turn read, joined to that
  turn's own ending, and a read in the console carrying load counts with no member-facing score.
  The eval-suite comparison waits for phase 6's suite; until then the signal is the turn's.
- A skill the answer never used costs nothing and is not loaded.

**Exit:** a routing fixture set of 60 questions lands on the right specialist at least 80% of the
time, versus the lexical baseline measured first. **Measured** (#1448): 85% by meaning, 25% for the
lexical baseline without a glossary, 68% for the shipped fallback. The fleet's own exit: a member
hires a specialist, opens two threads of that type under one name and face, archives one, restores
it, and reads an answer after closing the tab — with the general assistant's turn unchanged.

**Landed:** memory recall ranks at the provider's own width. #1550 built the 1024 generation and moved
the pending view to it, the backfill filled it, and #1554 dropped the 1536 pair once a person approved
the destructive migration (ADR-0200 decision 5).

### Phase 6 — Trust surface and proof

- Admin console: turns, actions, grants, tasks, memory, failures, cost.
- Eval suite and red-team suite as gates: injection from a remote tool, cross-member access,
  exfiltration through a write, an escalation inside a scheduled run.
- A "what the agent knows and can do" page for the member: memory, grants, tasks, connected apps,
  in one place.

**Exit:** the suites run in CI; a regression fails the pull request that caused it.

## Non-goals

- **Raw DOM capture.** It misses portals, breaks on refactors, and will eventually read a
  password field. The eyes are the app's own state (ADR-0181).
- **A global auto-approve switch.** Trust is per tool or it is not trust (ADR-0180).
- **Unbounded memory.** A recall that always injects everything is a cost line with a privacy
  problem, not a feature.
- **Unattended tier 2 or 3.** No schedule publishes, messages, pays or deletes (ADR-0184).
- **A second provider per member.** One deployment key, one model at a time, measured
  (ADR-0185).
- **A separate agent service.** The turn stays inside this deployment; its queue is a table and
  its runner is a second process of the same image (ADR-0233), not a new runtime or a second
  provider.

## Cost

The budget the work has to fit inside:

- **Per turn:** `CHAT_AGENT_TOKEN_BUDGET` is the whole context, not the window. Every injected
  layer is subtracted from it, so identity + screen + recall + skills + summary + history stays
  at 6,000 and the history is the remainder. The ceiling does not rise; the window shrinks by
  exactly what the layers cost, and the rolling summary carries what the window drops (#1455).
- **Web evidence:** +1,250 tokens when `search_web` is declared, paid by a 1,300 reserve from
  the same remainder (ADR-0206). The turn's ceiling does not rise; the history window shrinks.
- **Recall:** one embedding call per stored item, batched; six items per turn.
- **Scheduled runs:** one run per member per task, budgeted, and a run that spends its budget
  stops rather than retries.
- **The Hobby deployment** ([vercel-usage.md](../vercel-usage.md)): cron is daily, so scheduled
  runs are dispatched by one daily call that drains due rows, not by a per-minute cron.

### The measurement (#1455)

`backend/services/chat/__tests__/fixtures/turn-cost.json` is one representative turn: an identity
row, a `spendtrack` expense form with a dialog open, three recalled facts, a thread summary, two
specialist candidates, and the thread itself. `turn-budget.test.ts` prices each block with the
same four-characters-a-token estimate `trimHistory` uses, so the numbers below reproduce from that
file.

| Layer       | Measured | Ceiling                                       |
| ----------- | -------: | --------------------------------------------- |
| identity    |       85 | 1,600 chars (~400 tokens)                     |
| screen      |      124 | 2,400 chars (~600 tokens)                     |
| recall      |       76 | six items, each fact at most 500 chars (~800) |
| summary     |      103 | 1,200 chars (~300 tokens)                     |
| skills      |      121 | 900 chars (~225 tokens)                       |
| **context** |  **509** | worst case about 2,325                        |
| history     |    5,491 | the remainder of 6,000                        |

A declared search reserves 1,300 out of the same remainder (ADR-0206), so the window is 4,191 on a
turn that may search.

These are the layer-and-window tokens, the number the code trims against. The standing system
prompt and the tool declarations are sent apart from it, so the provider's reported input tokens
(about 14,700 on the eval transcript's first round) are larger by those two blocks and are not
what `CHAT_AGENT_TOKEN_BUDGET` bounds.

Before this issue the window was trimmed to the full 6,000 and the layers were added on top. On
the fixture's over-window thread — twenty long messages — the old arithmetic measured 5,920 window
tokens plus 509 of layers = **6,429**, 429 past the budget. Now the window is the remainder: 5,180
plus 509 = **5,689**, inside the budget. The smaller window drops two more of the twenty messages
than the old one did, and the rolling summary above it is what carries them (#1426): its refresher
reads every unseen message from its cursor, oldest first, so a message the token window drops is
in the next chunk rather than skipped (ADR-0182, decision 4). The summary is written behind the
answer, so the turn that first drops a message sees the previous summary and the next turn sees it
covered — never a provider call in front of the stream.

Wall clock: the layers add no provider round trip. The identity block is two parallel reads, the
summary is one read beside them, the query embedding is the one call the turn already spends
(#1448), and the screen is supplied by the client. Building all five blocks and trimming the
twenty-message thread measured about **34 µs per turn** over 2,000 runs in `turn-budget.test.ts`
(`performance.now()` on one machine — an order of magnitude, not a promise). The only other cost
is the provider's prefill of 509 more input tokens, which is linear in the input.

## Risks

| Risk                                                                     | Mitigation                                                                                 |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| The registry refactor breaks the MCP contract external clients depend on | Names are frozen; a contract test pins all 37                                              |
| Eyes leak a secret                                                       | Structural redaction, allowlist per surface, `security-review` gate, a test that tries     |
| Memory stores something the member never meant to keep                   | Explicit categories never stored, confidence floor, visible and deletable, export          |
| A grant becomes a habit and the member stops reading cards               | Tier 2 never grantable; tier 3 needs a typed target; the digest names every autonomous act |
| A scheduled run loops or spends                                          | Lease, budget, kill switch, two retries, a spent budget ends the run                       |
| Arabic tool-calling regresses on a model change                          | The eval suite is a gate, not a report                                                     |
| Two clients drift                                                        | The pair rule and `check:parity` already enforce it; new surfaces register in both         |

## Pull requests

Ordered, each independently reviewable.

1. `tools: the capability table` — phase 0, the registry type, both doors' tables, and the tests
   that fail when either drifts from what it registers. No behaviour change.
2. `tools: the modules register from the table` — phase 0, the name has one authority; a
   capability written from now on answers one value for both doors.
3. `assistant: the identity block` — phase 0, one system line and its test.
4. `assistant: the screen is the context` — phase 1 web.
5. `android: publish the same screen snapshot` — phase 1 native pair.
6. `assistant: saved facts and cited recall` — phase 2 schema and turn.
7. `account: the memory page` — phase 2 surface, web + Android.
8. `tools: the nine products, read side` — phase 3, first half.
9. `tools: the nine products, write side with tiers` — phase 3, second half.
10. `assistant: trust, grants and the audit trail` — phase 3 surface.
11. `assistant: a scheduled run is a turn without a witness` — phase 4.
12. `assistant: skills by meaning` — phase 5.
13. `admin: the agent console` + the eval suites — phase 6.

## Settled

Decided before phase 0, because each is schema-shaped and a later change would be a data
migration with a behaviour change:

- **Clocks split.** A scheduled run uses the member's IANA zone (`profiles.timezone`, snapshotted
  onto the task); every meter and daily reset keeps the Damascus day (ADR-0184, decision 10).
- **`all` narrows immediately.** An existing connection's `all` becomes its tier 0 and 1 tools, no
  migration and no retroactive grants, with one line in the thread the first time it cards
  (ADR-0180, decision 6).
- **Admin tools are in the turn, narrowly.** Admin writes are tier 2 or 3 and never grantable;
  admin reads are tier 0; nothing appears in a scheduled run; the card carries a visible admin
  mark; and no page snapshot is published while an admin surface is open (ADR-0180, decision 10;
  ADR-0181, decision 8). The boundary is `isAdmin` re-read at execution, so a turn without the
  flag is refused by the handler rather than trusted to have been filtered.
