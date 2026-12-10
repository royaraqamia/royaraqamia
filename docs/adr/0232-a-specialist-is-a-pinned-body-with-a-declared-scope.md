# 0232. A specialist is a pinned body with a declared scope

## Status

Proposed (2026-11-29). The program plan (#2005) numbers this record 0230; that
number and 0231 were taken by #1987, #1998 and #1999 while the plan was being
written, so the next free number is used. Amends
[ADR-0137](./0137-the-assistant-loads-a-specialist-by-tool.md): the general
assistant still loads a specialist by tool, and a specialist thread pins one
instead. Applies [ADR-0180](./0180-a-write-carries-a-tier-and-trust-is-granted-per-tool.md)
(tiers and grants), [ADR-0183](./0183-one-tool-registry-serves-the-agent-and-the-mcp-server.md)
(one registry), [ADR-0219](./0219-the-assistant-delegates-code-to-a-sandboxed-runner.md)
(the execution plane is a capability, not a primitive) and
[ADR-0234](./0234-the-fleet-is-a-roster-the-member-hires.md) (the roster the
member hires). The work order is [docs/specs/team.md](../specs/team.md).

## Context

Specialists already exist, and the member cannot see one. `.opencode/skills/agency/`
holds 283 indexed bodies, `backend/services/chat/agency-skills.ts` is their only
reader in the product, `skill-router.ts` shortlists five by meaning, and at most
one body enters a turn through `load_specialist` (ADR-0137, #1448). The member
never chooses, never sees a name, and cannot ask for the same one twice.

Measured against the product, the roster is not a catalogue of things this
assistant may be:

- **143 of 283** bodies name neither a platform nor a command line: knowledge
  and advice, which a turn can carry.
- **122** name a platform the product does not hold (AWS 17, TikTok 15, WeChat
  13, Kubernetes 12, Unity 11, ArcGIS 11, Instagram 11, …). The classes overlap
  with the one above.
- **39** name a command line (`git`, `gh`, `npm`, `pytest`, `psql`, `docker`,
  `kubectl`, `terraform`), which this turn does not have.
- 13 name a sub-agent tool, and many name `Write`/`Edit` on workspace files.
  The turn has neither.

The bodies are also the wrong size and the wrong language. `load_specialist`
bounds its answer at 20,000 characters because a body is a document read once
(ADR-0137); the turn's whole context budget is 6,000 tokens, and the layer table
already spends 509 of it. A pinned 20,000-character English body written to _do_
the work would displace the entire history and still not match what the turn can
execute.

The obvious alternative — a `specialists` table with a row per specialist — is
tempting because the roster will grow to hundreds. It is refused below, and the
refusal is the decision this record has to carry: a catalogue row would be a
second prompt surface, written by a different path, with no eval gate and no
review of the words that reach the model.

## Decision

**A catalogue entry is code, a thread names its key, and the body is pinned on
every turn with the tools that entry declares.**

1. **The catalogue is a module, not a table.**
   `backend/services/chat/specialist-catalogue.ts` exports
   `SPECIALISTS: readonly Specialist[]` and `specialistByKey(key)`. No database
   read, no file walk per request. One entry is:

   | Field           | Meaning                                                                                      |
   | --------------- | -------------------------------------------------------------------------------------------- |
   | `key`           | kebab-case, stable forever, never reused; the thread stores it                               |
   | `division`      | one of the roster's 18 divisions, for the hub's grouping                                     |
   | `nameAr`        | the name the card, the row and the thread draw                                               |
   | `roleAr`        | one line: what this specialist is for                                                        |
   | `markVariant`   | 1-12, the deterministic fallback face (ADR-0228 deferred the roster's mark to a roster)      |
   | `body`          | authored Arabic, at most 4,000 characters: the pinned role and its scope line                |
   | `scope`         | `acts` or `advises` (the plan writes the pair as `acts \| advises`)                          |
   | `tools`         | ids from the one registry (ADR-0183); empty when `advises`                                   |
   | `products`      | the coverage owners, for grouping and search                                                 |
   | `requiredApps`  | capability keys a tool needs; the hub draws the required-app state when one is not connected |
   | `suggestedAsks` | up to four opening questions, Arabic, drawn on the thread's first screen                     |
   | `evalSlice`     | the eval cases that gate this body and its persona                                           |
   | `retired`       | the picker hides it; every existing thread keeps answering with it                           |

2. **A thread carries the key; `null` is the general assistant.**
   `chat_conversations.specialist_key text` is nullable and has no foreign key,
   because the catalogue is code. `null` behaves byte-for-byte as today: the
   standing prompt, the identity block, recall, the router and
   `load_specialist` are unchanged.

3. **The body is pinned every turn, and the router is off inside that thread.**
   The pinned block sits after the standing prompt and after the identity block,
   so the role it states wins over «أنتِ نور» while the member's name, voice,
   tone and note still parameterise how it speaks. Inside a specialist thread
   `routeSkills` is not called, no shortlist is embedded, no `load_specialist`
   is declared, and the query vector is produced once for recall because memory
   is shared (ADR-0234). `resume` pins the same body, scope and identity, or a
   recovered answer would be a different assistant's.

4. **The turn declares `catalogue.tools` filtered by what the member has.**
   The declaration is the entry's tools intersected with the member's grants and
   the turn's allowed set, and read through ADR-0180's tiers: a tier-0 entry
   runs; a tier-1 entry runs only where a grant exists and otherwise cards; tiers
   2 and 3 always card. A write the entry does not name cannot be proposed, and
   an `advises` entry declares no tool at all, so it cannot produce a confirmable
   action.

5. **The card says what the thread will do before the first message.**
   `scope` is drawn on the catalogue card, in the chat header and on every
   action card. `acts` and `advises` are the two values; an advisory specialist
   never claims an action, and the copy is written as a noun so it agrees with
   no particular name or voice («تنفيذ» / «مشورة»).

6. **The coding plane is a capability an entry may declare.**
   A coding specialist names the coding tools (ADR-0219); the tools still only
   plan, read a diff, approve and reject in the control plane, and the code still
   runs in the execution plane. No execution primitive enters the turn registry,
   and ADR-0219 decision 1 is unchanged (its 2026-11-29 amendment records this).

7. **A retired key keeps answering.** The entry stays with `retired: true`, the
   picker hides it, and an existing thread draws its stored name and mark and
   answers with its body. Retiring is a one-line data change, not a migration,
   and no thread degrades to a different assistant. A key with no entry at all —
   a rolled-back deploy — answers as the general assistant and leaves one line
   in the thread.

8. **The catalogue is gated in CI, because its words reach the model.**
   A contract test fails the build when a key collides or is not kebab-case; a
   `markVariant` is outside 1-12; a `tools` id does not exist in
   `backend/services/tools/registry.ts`; `acts` has an empty tool set and names
   no coding tool; a `body` exceeds `SPECIALIST_BODY_CHARS_MAX = 4,000`; a
   `requiredApps` key is not a known capability; a `suggestedAsk` is empty; an
   `evalSlice` names no case; or a retired entry is missing from the picker's
   hide list. The eval slice is part of the entry, so the body and the cases that
   prove it cannot move apart.

9. **The waves are content, not schema.** Wave 1 is about forty bodies authored
   in Arabic for this product; wave 2 is the 143 knowledge-only bodies,
   translated and de-tooled; wave 3 is the 122 platform-bound ones, enabled per
   connected app. Each wave is a data change to one module plus its eval slices,
   and a wave cannot switch on a tool the registry does not have.

10. **The vendored roster stays where it is.** The terminal, the Telegram bot
    and CI still read `.opencode/skills/agency/` (ADR-0136, ADR-0137). The
    product's catalogue is a separate, smaller, reviewed module and never reads
    those files at request time; wave 2 and wave 3 are how a vendored body
    becomes a product one.

## Why not the alternatives

- **A `specialists` table.** A row would be a second prompt surface: written by
  a seed or an admin screen, edited without a pull request, and shipped without
  the contract test above. The body is prompt content; the repo already gates
  every other prompt change, and a table would be the one prompt nobody reviews.
  The catalogue also has no per-member state — the member's row is
  `assistant_identities`, and the thread's key is a string — so a table would
  hold only content that belongs in git.
- **Ship the 283 bodies as they are.** 122 need a platform the product does not
  hold, 39 need a command line, and the bodies are English and written to do the
  work rather than to tell this turn what it may do. A pinned body that names
  `gh` teaches the model to promise a shell the turn does not have.
- **Let the model pick a specialist inside the thread.** That is today, and it
  is the problem: the member cannot ask for the same specialist twice, cannot
  see the choice, and pays an embedding call to guess. Inside a hired thread the
  choice is already made; routing again would be a second decision with no
  reader.
- **Let the member write the role.** A free-text body is a second prompt with no
  eval gate and no rollback, which is exactly what ADR-0224 decision 7 refused
  for the personality field. The member chooses an entry and edits its name,
  face, voice, tone and note; the role is ours.
- **A second runtime for specialists.** No. A specialist is a prompt, a scope
  and a key; the turn, the registry, the trust model and the execution plane do
  not fork (ADR-0219 stays the only second plane).
- **Store the body on the thread.** A copy per thread would drift from the
  catalogue on the next edit and could never be evaluated. The key is the
  pointer; the body is pinned from the module.

## Consequences

- One migration adds `specialist_key` to `chat_conversations`; no backfill,
  because `null` is the general assistant.
- The turn's declaration path gains a filter and a branch; the general thread's
  prompt, tools and routing stay byte-for-byte what they are, and the existing
  prompt test passes unchanged.
- The context budget shrinks without rising: a 4,000-character body costs about
  1,000 tokens, so the history window is about 5,000 before the web reserve,
  measured in the fixture (#2010) rather than asserted.
- `skill_telemetry` records the pinned key once per turn, so "which specialist
  answered" still has a row and no new table.
- The hub reads a public projection of the catalogue through a route; the turn
  reads the module directly. A required app is checked in both places: at the
  hub's read, to draw the card's state, and at the turn, where a tool that needs
  an app the member has not connected is not declared.
- Every body is Arabic and reviewed; a wave is a pull request with its eval
  slice, and a body without an eval slice fails the contract test.
- ADR-0137's reader stays for the terminal and the Telegram bot; the product's
  two paths are "the general thread routes" and "a specialist thread pins".

## Amendment (2026-12-10) — `suggestedAsks` leaves the catalogue

The `suggestedAsks` row in decision 1 and its validation in decision 8 are
withdrawn (#2328). The field fed a specialist thread's first screen, and
ADR-0183's own 2026-12-10 amendment withdrew those questions at the owner's
request, so the asks only ever reached the hub: 215 entries, 645 sentences, 38%
of the roster's raw payload, drawn by no card.

The field, the authored questions and their validation are gone from
`Specialist`, the three content waves and `TeamSpecialist`. The hub's answer
carries only the fields a card reads, and a contract test now fails any
`TeamSpecialist` field with no drawn reader in `frontend/ui/assistant`. A first
screen that wants opening questions again is a new decision, and it lands with
its reader in the same change.
