# 0280. An account-scoped list has one first paint

## Status

Accepted (2026-12-13). Replaces the per-view ordering that #2399 patched on
`/notifications`, and extends [ADR-0031](0031-server-owned-constraints-stay-online-only.md)
from "the copy paints" to "the copy decides which face is drawn". First slices:
`/notifications` and `/chats` (#2139).

## Context

A list that belongs to a member can say five things, and four of them used to be
derived in the component that drew it:

```text
the session has not answered     →  ?
nobody is signed in              →  the guest prompt
the read is still out            →  ?
the read failed                  →  the failure face
the read answered                →  rows, or the empty sentence
```

Each surface answered the two `?` rows itself. On `/notifications` the answer was
wrong twice in six seconds of a normal mobile read (audit ui-ux, run
46864468991):

```text
0–250 ms   guest   «سجِّل الدُّخول لمتابعة إشعاراتك»
500–6000   empty   «لا توجد إشعارات»          (the feed answered at ~6 s)
never      loading
```

The guest frame came from `!user` being read while `session.isLoading` was still
true; the empty frame came from `isLoading` already being false when the feed
read started, because nothing set it back. Both are the same mistake in two
places: **a view deciding "not yet" from flags that do not carry it**. The
session provider, the cached-read hook and the surface each held a piece, and the
piece that says "no read has answered" had no name at the seam between them.

The same shape was reproduced by hand under `/chats` (`chats-panel.tsx` carried a
comment explaining the flash it guarded against), and a second state machine
(`useGatedRead`, #1882) already existed for the non-cached case. Three answers to
one question is why the question kept being answered wrongly.

## Decision

1. **One order, one function.** `frontend/state/account-screen.ts` owns
   `accountGate` (wait / visitor / member) and `accountScreen` (the five faces).
   A surface draws from its answer; it does not re-derive it.
2. **`empty` is an answer, not an absence.** The empty sentence is reachable only
   from a completed read (or the device's copy of one). "No rows yet" is
   `loading`, by construction rather than by remembering to set a flag.
3. **A device copy is a paint, not a claim.** Rows the device holds outrank the
   session's own wait (ADR-0031), so a reopen shows what it knew. A resolved
   visitor still gets the guest prompt: the copy belongs to the account that last
   used the device, and it is not painted for nobody.
4. **The session gates the read, not the view.** `useAccountList` composes
   `useSession` and `useCachedRead`, so a read cannot start before the account
   that authorises it is known and no view has to read `isLoading` at all.
5. **The read says whether it answered, when it owns its own state.** The Chats
   engine keeps its sync machinery, and exposes `answered` — the network read
   settled, even with no rows — instead of letting the panel infer it from
   `isLoading`. A store's empty snapshot is a paint; only the read is an answer.
6. **The property is measured generically.** `e2e/account-first-paint.spec.ts`
   holds a registry of account-scoped surfaces: for each row, the read is held at
   the network and the panel is sampled every 100 ms, asserting the guest and
   empty frames never appear before the answer, that the wait does appear, and
   that the account-blind document carries the wait and never the guest marker.
   Adding a surface adds a row; it does not require a new finding.

## Consequences

- A new account-scoped list has one shape to adopt: take the read through
  `useAccountList`, or expose `answered` from a reader that owns its own store.
  Its first paint is then the gate's, and the registry row is the evidence.
- `useGatedRead` stays for reads that are not cached lists; it is the same order
  with the copy step removed. It should not grow a third spelling of the gate.
- A recorded visual state that changes only by state ordering does not move its
  pixels; the notifications and Chats captures keep their existing baselines, and
  the drift gate records why in `docs/mobile/visual-waivers.json`.
- The wait is now drawn in more places than before — an empty store on `/chats`
  no longer answers the empty sentence before the network does. That is the
  intended cost of the rule, and it is a skeleton, not a blank page.
