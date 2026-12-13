# 0279. A failure carries a code, and the screen draws its own sentence

## Status

Proposed (2026-12-13), for the owner's call. Extends
[ADR 0263](0263-the-refusal-has-one-envelope.md)'s envelope from 401/403 to the
4xx a member can act on, and uses [ADR 0098](0098-a-ported-component-is-a-pair.md)
and [ADR 0277](0277-the-server-reads-the-copy-source-too.md)'s copy source as the
one author. First slice: the MCP store's start route (#2477).

## Context

#2459, #2467/#2469 and #2473 removed the server's second spelling of sentences a
copy source owns: 84 literals became generated modules, then a repo-wide gate with
a debt list that reached six documented coincidences. What none of that removes is
the remaining class — **a sentence the server composes**, typed where the decision
is made and reworded later. The plan card's failure is the worked example: the copy
source said «تعذّر تحميل بيانات اشتراكك.» and `plans.ts` answered «تعذّر تحميل
بيانات الاشتراك.»; no normalised comparison sees that, so only the copy review and
#2459's one-off grep caught it.

The reason it reaches a member is structural: a controller answers prose
(`error: <sentence>`), the client throws `error.message`, and the screen prints it.
Whatever prose the route composes is what the member reads, so the wire is a second
author by construction. Measured on `main` at the time of the decision:

```
$ grep -rn "success: false, error" backend --include=*.ts | grep -v __tests__ | wc -l
239
$ grep -rn "success: false, code" backend --include=*.ts | grep -v __tests__ | wc -l
3
$ grep -rn "error\.message" frontend --include=*.ts --include=*.tsx | grep -v __tests__ | wc -l
98
$ grep -rEn "jsonResult\(\s*4[0-9][0-9]," backend --include=*.ts | grep -v __tests__ | wc -l
185
```

The MCP store is the pair in miniature. `store-tab.tsx` already drew a callback's
`?connect=` outcome from a map of sentences, while `mcp-marketplace.ts`'s start
route answered the service's prose for the same refusal — plan cap, blocked row,
expired consent — and the tab printed `error.message` there. One page, two shapes,
one refusal.

## Decision

1. **A failure that offers the client an action carries a code.** The envelope is
   ADR-0263's — `{ success: false, code, error }` — extended from 401/403 to the
   4xx where the member has something to _do_: sign in, upgrade, retry, reconnect,
   verify, wait. `AppError` and `McpConnectError` already carry such codes
   (`owned_item_cap`, `usage_limit`, `visitor_limit`, `plan_limit`, `blocked`,
   `expired_state`, …); the change is that the route answers them instead of only
   a string.
2. **The screen renders the code.** A surface's copy source declares the mapping
   (`failures: { entries: [{ code: 'plan_limit', sentence: 'connectPlanLimit' }] }`),
   `npm run copy:generate` emits it as a table beside the strings, and the component
   draws the sentence the code names. It falls back to the server's prose only for a
   code it does not know. The table lives in the source, not the component, so
   `check:parity` sees it and the app draws the same words when it ports the path.
3. **The API keeps `error`.** Non-web readers — MCP clients, email, logs, an
   external consumer — still receive a sentence, generated from the same source
   where a source owns it (ADR-0277). What changes is that a member's screen no
   longer depends on it, so a reworded retype on the wire cannot reach a member: it
   reaches a log.
4. **A gate holds it.** `npm run check:failure-codes` fails a 4xx failure body from
   a mapped route without a `code`, and fails a code a surface maps that no backend
   file produces. The list of mapped routes is the sources that declare `failures`,
   and it grows by area — like the debt list, measured, not guessed.

The three questions the issue left open are answered as follows.

- **One global code vocabulary**, not a per-surface prefix. The codes already read
  as global (`plan_limit`, `owned_item_cap`), the app and the site must agree on
  them, and the failure name a service raises _is_ the code — a prefix would be a
  second name for the same refusal. The surface's map is where a code meets a
  sentence, and that map is the per-surface half.
- **The gate, not the type.** `AppError.code` is `string | undefined`, and forty
  routes build bodies by hand; a discriminated union would be a repo-wide refactor
  for one optional field. The gate reaches the routes the type cannot.
- **The fallback stays the server's prose.** A code this build does not map is a
  newer server, and the honest answer for an older client is the sentence the
  server sent — hiding it behind a generic retry sentence would tell the member
  less, not more. A surface may still override an unknown code's sentence once it
  has one (`connectError` is the store's), and that is a choice the source makes,
  not a default the wire forces.

## Slices

The work lands by area, each slice leaving the tree greener:

- **3a — the MCP start path (landed with this record).** `mcp-marketplace.ts`
  answers `code` for the connect service's failures, the callback redirects with the
  same word, `shared/copy/mcp-store.json` declares the map, and `store-tab.tsx`
  draws it for both. The callback's `?reason=` parameter, which nothing read, is
  gone: it was how `blocked` and `plan_limit` stayed dead keys while a plan-cap
  refusal from a real consent showed the generic sentence.
- **3b — the plan and cap refusals.** `owned_item_cap`, `usage_limit`,
  `visitor_limit`, from the 20 `AppError` subclasses that carry a code.
  `planRefusalResult` already forwards it, so most of this is declaring the map and
  drawing it.
- **3c — the rest, by area**, the gate widening as each surface declares its map.

## Consequences

- A member reads the screen's sentence for a failure the screen can act on; the
  API's prose is a fallback for readers that are not a screen.
- The reword class stops being member-visible: a route can reword its `error` and
  the member is unaffected, and the copy source remains the single author of what a
  member sees.
- `check:parity`'s fifth rule widens by the same move: a sentence a source's
  `failures` table names counts as rendered when the component reads the table. A
  table nothing reads still fails.
- Cost is real: 185 4xx sites and 98 client reads, so this is phase 3a→3c and never
  one pull request. The gate only widens where a map exists.
- 5xx, email, notifications, the admin console and MCP tool text keep prose: no
  screen draws them, or the prose _is_ the product (an email a member reads outside
  the app).

## Alternatives considered

- **Do nothing.** The gate keeps the exact spelling from being duplicated and review
  catches a reword; the cost is that a reword reaches members until someone reads the
  diff. The measurement above is why that was not taken: 98 screens print prose the
  server composes.
- **Global codes only, client unchanged.** Adding `code` everywhere without a client
  map changes nothing a member reads, and doubles the contract for no gain; the map
  is the half that pays.
- **A stricter prose gate.** Impossible for ADR-0277's reason: «بيانات اشتراكك» and
  «بيانات الاشتراك» are both correct Arabic and differ by a word, which no comparison
  catches without an editor's judgement.
