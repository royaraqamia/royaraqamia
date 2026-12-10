# 0233. A turn outlives its request

## Status

Proposed (2026-11-29). The program plan (#2005) numbers this record 0231; that
number was taken by #1998 and #1999 while the plan was being written, so the next
free number is used. Supersedes [ADR-0125](./0125-a-turn-is-a-row.md)'s
request-bound execution and its amendment's once-a-minute resumer. #1990 records
the claim/lease defect those leave; this record removes the queue that defect
needs rather than restating its fix. Applies [ADR-0221](./0221-the-origin-runs-on-a-self-managed-vps.md)
(the origin is a real machine with ordinary long-lived connections) and keeps
ADR-0113's message model: the answer is still one `chat_messages` row.

> **Amended 2026-12-10 — the box has 8 GB.** The origin was upgraded from 2 GB to 8 GB (7.8 GiB), and
> the app's ceiling is now 5 GB. The refusal of a Redis stream below still stands on its stronger
> reason — a second source of truth for an event that belongs beside its turn — rather than on the
> host's size alone.

## Context

The turn is bound to the request that asks for it. `POST /api/chats/[id]/assistant`
opens a `ReadableStream` and drives `ChatAgentService.turn` inside it
(`backend/controllers/chat.ts:736`); the provider call, the tool rounds and every
delta live and die with that response. Close the tab, lock the phone, walk out of
signal, or let the request outlive its budget, and the turn is gone — the member
keeps the question and no answer.

The row that was meant to survive it (`agent_turns`, ADR-0125) records the turn
but cannot finish it well. Its resumer is a cron-called route that asks for one
turn per call (`backend/controllers/chat.ts:826`), the claim gives up after three
attempts, and one path — a failed session mint — writes no terminal state at all,
so the row stays `running` forever and the member reads silence (#1990). The
answer is not a better resumer: a queue that re-runs an abandoned turn from
scratch is the wrong shape for an answer that already streamed, and a backlog of
abandoned turns drains at one a minute.

The origin is no longer a serverless function. It is a VPS with Docker Compose,
where a long-lived SSE connection is an ordinary connection and a second process
is a container, not a new platform (ADR-0221). That makes a durable runner
affordable for the first time.

## Decision

**The request starts a turn; a runner executes it; the reader tails a durable
event buffer by cursor.**

1. **`POST` starts a turn and returns its id.**
   The route validates the member, the thread, the allowance and the live-thread
   admission as it does today, writes the member's message, writes the turn row
   as `queued`, and answers `202` with `{ turnId, threadId }`. A refusal that can
   be known at once — not signed in, not a member, allowance spent, thread cap —
   is still a JSON status. The POST never carries the answer again, and a retried
   POST carrying the same client-minted message id returns the same turn rather
   than a second one.

2. **A runner process, not the request, executes the turn.**
   The runner is a long-lived Node process from the same image as the origin, run
   as a second Compose service with its own command, so it shares the code, the
   environment and the database but nothing of the request's lifetime. It claims
   a queued turn, executes the same `turn()` generator into a buffer, and settles
   the row. A restart or a deploy reclaims a turn whose lease expired; the member
   does not see a second question.

3. **Events are read from a buffer by a cursor, never written into the POST's
   response.**
   `GET /api/chats/[id]/turns/[turnId]/events` returns `text/event-stream`; the
   cursor is the SSE `Last-Event-ID` header, with `?after=` for a first open that
   has no header. On connect the route sends every event after the cursor and
   then tails. The stream carries the same deltas, phases, action cards and
   terminal sentence the composer draws today; the terminal event names the
   stored message id and is retained, so a reader that arrives after the answer
   finishes still gets it. Closing the stream is not a cancellation; only the
   member's stop action cancels a turn.

4. **The buffer is coalesced `agent_turn_events` rows in Postgres.**
   This is the record's one open technical choice, and it is settled here:
   - A **Redis stream with a TTL** was the other candidate. It is refused because
     it adds a service to a 2 GB box that ADR-0221 deliberately kept to two
     containers, it makes a second source of truth for an event that belongs
     beside its turn, and a TTL is a promise the product cannot keep: a member
     who reopens the app after a day would be told to wait for an answer that
     exists only as a lost stream.
   - **Coalesced rows** are the same store as `agent_turns`, obey the same
     retention and the same deletion cascade, and replay for as long as the
     answer's row exists. The runner flushes at most one text row per 1.5
     seconds, and one row per discrete event (a phase change, a tool call, a
     card, the terminal), so the longest allowed turn is tens of writes — at most
     40 text rows over its 60-second ceiling — not one per token. A row is
     `(turn_id, seq, kind, payload, created_at)`; `seq` is the cursor.
   - The table is service-role-written and member-readable through the same
     membership helper the messages use, so the buffer is not a second read path
     around ADR-0113. Events are pruned 24 hours after the turn settles; the
     durable copy is the `chat_messages` row.

5. **Reconnect tails; it never re-runs.**
   A reconnect is a `GET` with a cursor, not a new turn. `ChatAgentService.resume`
   remains only for a crashed runner: it continues the same turn id, with the
   same question, body, identity and scope, and it is idempotent against the
   message insert — `chat_messages` gains `turn_id`, unique per turn, and the
   insert is an `on conflict do nothing` followed by a read. A resumed run that
   finds the answer already written settles the turn without writing a second
   one. Every path writes a terminal state: answered, refused, cancelled or
   abandoned with a stored reason.

6. **One running turn per thread, and 2/4 in flight per member.**
   A per-thread advisory lock serialises turns inside one conversation, so two
   taps cannot answer each other. A member may have two turns in flight on Free
   and four on Pro; admission beyond that is a fair per-member queue with a drawn
   `waiting` phase (#2007), and the daily turn pool stays the real meter. The
   conversation carries `turn_phase` (`waiting` or `running`) and
   `turn_phase_since`, written at start and claim and cleared at terminal, so the
   list and the thread draw the phase without a member read of `agent_turns`,
   which has no member policy on purpose.

7. **The member keeps one message and one answer.**
   The question is written when the POST is accepted, so the thread shows it
   immediately. The answer is written once, by the runner, as a normal
   `chat_messages` row with `sender_kind = 'agent'`. Deltas are a rendering aid,
   not the record; a reconnect that missed every delta still reads the row.

## Why not the alternatives

- **Keep the request-bound turn and only fix #1990.** Rejected: the defect is
  downstream of the shape. A terminal write makes the row stop lying; it does not
  keep an answer alive when the member's phone locks.
- **A WebSocket or a Realtime broadcast.** A broadcast adds a second delivery
  path with its own payload, and a subscriber that was offline has no replay.
  SSE plus a durable cursor is one path, and the cursor is the replay.
- **A Redis stream with a TTL.** Refused above: a new service on the box, a
  second source of truth, and an expiry the member can outlive.
- **Poll the message row.** No deltas, no phase, and a poll per client per
  second. The event buffer is the cheap version of the same idea.
- **Stream from the runner directly to the browser.** The runner would need a
  public socket and a per-member authorisation check; a crash would drop the
  only copy of what streamed. The buffer is what makes the runner disposable.
- **Run the turn in the POST and copy it into a worker.** Two writers for one
  answer, which ADR-0125's one-clean-retry rule was written to avoid.
- **Keep one turn per minute as the ceiling.** One turn per call was a limit of a
  60-second serverless route (ADR-0125 amendment). The runner has no such
  ceiling; the caps that remain are the member's, not the platform's.

## Consequences

- `agent_turns` gains `queued`; `chat_messages` gains `turn_id`; a new
  `agent_turn_events` table with RLS, a cascade on the turn and a 24-hour sweep
  after settle.
- A second Compose service in `deploy/vps/compose.yaml`, built from the same
  image; its memory line is added to `docs/memory-budget.md` and measured before
  the cutover, because the box is 2 GB and the budget is not a slogan.
- `POST` becomes cheap and idempotent; the web composer and the app's
  `AssistantTurnStore` move to start-then-subscribe in the same change that
  lands the route (the app's half is #2013).
- The phase slot (ADR-0172) reads `waiting` or `running` from the conversation's
  projected phase, so backing out of a thread and returning shows the phase
  rather than an empty line.
- The allowance is reserved at start and released on terminal failure, as today;
  a queued turn that is never admitted fails with a sentence and releases it.
- `#1990`'s claim path is deleted with the queue it guarded; its evidence stays
  as the record of why the old resumer was not enough.
- The cron `wake_agent_turns` no longer wakes a resumer. It may remain as the
  sweep that fails a turn whose runner never came back, and that sweep writes a
  terminal state on every path.

## Amendments

None yet.
