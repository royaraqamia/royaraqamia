# 0232. The fact store has a cap, a page, and a key

## Status

Accepted (2026-11-29). Extends ADR-0093 (owned items are counted), ADR-0182 (the fact store and its
one write door) and ADR-0227 (one meter per owned key). Closes issue #1936.

## Context

`agent_memories` was the one member-facing store with no ceiling. `plan_limits` listed 13 owned
items and none was memory, so a Pro member's settled turns could add up to 120 facts a day without
the member doing anything. The `/account/memory` page answered the entire live set in one response
and drew every row; the duplicate check reached the same set through `list()` and compared it in
JavaScript, although a unique index on exactly the six key columns already existed. Production held
one fact at the time of the audit, so this was a capacity contract that was missing, not a slow
page.

Three fixes that look cheap are each wrong: a `.limit(200)` hides the 201st fact forever, a smaller
extraction prompt is a wish rather than a cap, and silently truncating old rows breaks the page's
promise that what it shows is what the member can edit and forget.

## Decision

1. **Memory is an owned item.** `plan_limits` gains `memories` at 50 Free / 500 Pro, beside the
   other per-member stores. `private.owned_item_count` gains the matching branch and the existing
   `enforce_plan_cap` trigger guards `agent_memories` like every capped table. The same count feeds
   `/account/plan`, so the meter and the refusal cannot disagree.

2. **The recent exchange wins on overflow.** Before retrying a write refused by the cap,
   `agent_memory_make_room` soft-deletes the oldest `account` and `product` facts, with their
   vectors, in one transaction — exactly as many as the incoming facts need. Thread facts are
   excluded: they belong to a conversation and leave with it, and the account's long-term facts are
   what grows without the member asking. The trigger remains the authority: a direct insert past
   the ceiling still raises `PL001`. No `pinned` column is added in this change: a member who wants
   to keep a fact has the export and the delete button, and a pin with no control that reaches it
   would be a promise, not an opt-out. Adding one later is an additive column plus a page control;
   the roll-off query is the single place it would be read.

3. **The page is a page.** `agent_memory_page` keysets on `(created_at, id)` and asks for one row
   beyond the limit. The repository answers 50 facts plus an opaque cursor, and the page loads the
   next 50 only when the member asks. The export walks the same function until the cursor is null,
   so it still carries every fact while the interactive read stays bounded.

4. **The duplicate is an indexed equality read.** A stored generated `fact_key` hashes the six
   unique-index columns through one immutable function, and `agent_memory_find_duplicate` looks the
   key up through its partial unique index. PostgREST cannot express `lower(btrim(text))`, so the
   lookup is a function rather than a filter; the insert path no longer calls `list()` at all.

## Consequences

- A Free member sees their whole store in one page; a Pro member pages after 50. The cap bounds the
  store rather than just the response, so neither the page's body nor the duplicate lookup grows
  with account age.
- Extraction no longer loses a fact when the store is full: it rolls the oldest account fact off.
  The rolled fact is a tombstone, so it leaves the count, recall and the page, and the vector goes
  with it in the same transaction.
- `PlanCaps` gains one key. Every `Record<OwnedItemKey, number>` is exhaustive, so a client that
  caches caps has to name its visitor value (zero: no account, no turn, no store) to compile.
- The read functions are security invoker, so RLS still decides whose rows a member can page or
  look up; only the roll-off is definer, and it checks `auth.uid()` before naming another member.
- The pgTAP assertions for the cap and the key are unrun locally (no Supabase stack in the task
  environment); the repository and page behaviour is covered by unit and component tests. The
  assertions are recorded in `supabase/tests/plan_cap_enforcement_test.sql` and its README.
