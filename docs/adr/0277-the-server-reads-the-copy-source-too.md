# 0277. The server reads the copy source too

## Status

Accepted (2026-12-13). Extends [ADR 0098](0098-a-ported-component-is-a-pair.md)
from two clients to three, and follows
[ADR 0263](0263-the-refusal-has-one-envelope.md)'s shape: one owner, one
generated module, one gate that refuses a second copy.

## Context

`shared/copy/<surface>.json` is the repository's one source for member-facing
words, and `scripts/generate-copy.mjs` has always known how to emit a third
client — "one may also … feed the server when the words are delivered rather
than drawn" — but only five sources declared it. Every other sentence a route
delivers was typed into the backend.

Measured on 2026-12-13 (#2459): 84 string literals under `backend/**` restated
48 distinct copy values, and the MCP store showed what that costs. The plan cap
is a refusal the store tab draws from `shared/copy/mcp-store.json` and the
connect service answers from its own literal. The two spellings were
«تطبيقًا» (U+064B then U+0627) and «تطبيقاً» (U+0627 then U+064B) — both
NFC-stable, identical on screen, unequal to every comparison — and the blocked
row's sentence had lost its full stop. One member, one page, one refusal, two
sentences: the start route answered the service's, the callback answered the
source's, and nothing in the repository could see the difference. Neither
`check:copy` (the source declared no `server` block, so no backend file was
rendered or compared), nor `check:arabic` (both forms are NFC and neither is
the one banned word), nor `check:refusals` (scoped to `http-refusal.json` and
the 401/403 envelope) compares a backend literal with a copy source.

## Decision

1. **A source declares its server client.** `mcp-store.json` and
   `mcp-connection.json` gain a `server` block, and so do
   `account-profile.json`, `account-connected-apps.json` and
   `spendtrack-budget.json`, because a controller already answered with their
   sentences. `npm run copy:generate` writes the module; `check:copy` compares
   it byte for byte like the site's and the app's.
2. **The route reads the export.** `connect-service.ts`, `mcp-marketplace.ts`,
   `mcp-catalog.ts`, `mcp-connected-apps.ts`, `profile.ts`, `avatar-file.ts`,
   `plans.ts` and `spendtrack.ts` import the generated constant instead of
   typing the sentence. Two pairs already disagreed — the MCP plan cap and the
   blocked row — and `account-connected-apps .disconnectFailed` had a shadda in
   one controller and not in the other; they now read one string.
3. **A gate holds it.** `npm run check:copy-literals` loads every declared
   source and refuses a whole string literal in `backend/**` that equals one of
   its sentences, naming the file and key that own it — the way
   `check:refusals` refuses a typed refusal. It runs in the Code Quality job.
   Three boundaries keep it honest: a source without a `server` block has not
   promised its words reach the wire; a one-word value is a vocabulary the
   screens and unrelated code legitimately share; and one multi-word
   coincidence (a Zod message on the assistant's tool arguments) is exempt by
   file and value with its reason written down.

## Why not the alternatives

- **Fix the two MCP sentences by hand.** This repository has run that
  experiment: #2360 rewrote the refusal sentence at 97 call sites and it held
  only because a gate refused the 98th. A reviewer cannot see `تطبيقًا` and
  `تطبيقاً` differ in a diff, and a missing full stop is invisible beside 61
  characters.
- **A spell-check, or a wider `check:arabic`.** The defect is not spelling. Both
  forms are correct Arabic and NFC-stable; the defect is a second source of
  truth for a sentence that already had one.
- **Declare all 95 sources at once.** Most sources are a screen's furniture and
  their words in the backend are coincidences — an email field's name, a plan's
  display name, an input placeholder. Declaring a source is a claim that the
  server delivers its words; the gate then holds that claim, and a source that
  has not made it is left to review. The five declared here are the ones the
  measured drift reached.

## Consequences

- A copy edit propagates to the wire in the same `npm run copy:generate`, and
  the wire's bytes are compared with the screen's.
- `check:copy-literals` cannot see a _divergent_ retype (a reworded sentence
  whose source spelling differs) — that is the copy review's job, and the
  grep-shaped acceptance criterion on #2459 is what caught the two that had
  already drifted. The gate's guarantee is that the source's exact spelling
  never appears twice.
- Declaring a source is now cheap and enforced; the remaining 90 sources stay
  undeclared until a sentence of theirs is delivered, which is where the next
  drift would be found.

## Amendment (2026-12-13, [#2467](https://github.com/royaraqamia/royaraqamia/issues/2467))

The declared-source boundary above did not survive its first measurement. A
declaration is written _after_ somebody notices a drift, so the gate could only
see sources already noticed: it would have missed the MCP pair again. The scan
for #2467 found **19 pairs that differ only in combining marks or letter forms**,
including one sentence at six sites — `verify.json .unexpected`, «حدث خطأ غير
مُتوقَّع. الرَّجاء المحاولة مرَّة أخرى.» typed without a single mark in
`certificates`, `project-requests`, `retainers`, `subscriptions`, `training` and
`certificate-verification` — which no exact-text search can find and which
`check:arabic` passes on both sides.

So the gate's universe is **every** value in `shared/copy/*.json` that reads as
a sentence, and matching is on a normalized key: NFKC, no combining marks
(`U+064B`–`U+0652`, `U+0670`), `أإآٱ` read as `ا`, `ى` as `ي`. The wire's bytes
are never rewritten; the key exists only to compare.

The known pairs live in `scripts/copy-literals-baseline.json` — 37 rows at the
amendment — and the list may only shrink: a pair that is not listed fails, and a
row that no longer matches fails ("stale: delete the row"). `coincidence` rows
are the other kind and keep their reason (a site name in an email envelope, a
push headline, a Zod message on a booking schema); `note` rows are backlog whose
right fix the sweep decides (the six generic 500 sites may belong to a failure
source of their own rather than to the verify page).

The `server` block keeps its job — `check:copy` renders and compares the backend
module — and stays what a source adds when its words reach the wire; it stops
being what decides whether the gate looks. The reworded-retype limit stands:
`--report` prints the rows grouped by file so the area sweeps can take one file
at a time, and the count in that report is the progress metric, not a claim of
completeness.

The backlog reached its floor in the same week: the sweep converted the 31 debt
rows — chat, the nine generic 500 sites (which took their own source,
`shared/copy/http-failure.json`, rather than the verify page's), spendtrack,
linksnap and the single-file rows — leaving the six coincidences. The
maintainability audit runs `--report` every day and quotes its count, so the
number is published rather than remembered, and a `new` row is a finding.
