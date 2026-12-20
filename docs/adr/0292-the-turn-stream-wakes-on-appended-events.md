# The turn stream wakes on appended events

**Status:** accepted 2026-12-20. Related: [ADR-0233](0233-a-turn-outlives-its-request.md), [ADR-0286](0286-the-turn-worker-wakes-on-a-realtime-insert.md).

## Context

The member-facing assistant turn stream at `/api/chats/[id]/turns/[turnId]/events` tailed `public.agent_turn_events` by asking Postgres twice every 800 ms: one select for events after the cursor and one `findTurn` select for the turn's state. Every open turn held a server stream, and the cost grew with open turns and turn duration. On 2026-12-19 the two tail queries ran 7,024 and 7,004 times against 71 turns — about 198 queries per turn — and a stuck turn could hold the stream for the route's 600 s ceiling.

## Decision

**Wake the member stream from a Realtime INSERT on the event buffer, and read the fallback in one RPC.**

1. Publish `public.agent_turn_events` in the `supabase_realtime` publication (`20270329000000`), in the same RLS-guarded shape as `agent_turns` (ADR-0286). The table already has RLS on and its member-read membership policy (ADR-0233), so publishing it changes no row exposure.
2. The stream subscribes with the service role to `postgres_changes` INSERTs on `agent_turn_events` filtered by `turn_id`, and to UPDATEs on its `agent_turns` row so a terminal state written without a buffered terminal still wakes the reader. It reuses the latched `TurnWake` shape from ADR-0286: a wake received between a read and the wait is kept, and `SUBSCRIBED` is itself a wake so an event that arrived while the socket was linking is caught.
3. Each wake reads events after the cursor and the turn state in one `read_agent_turn_tail` RPC. The route's behaviour is unchanged: replay from `Last-Event-ID`/`?after=`, emit every new frame in order, close on the buffered terminal (or synthesize one from the stored answer for an older terminal turn), and close at the 10-minute deadline.
4. While connected, an idle turn waits on the wake with a 5-minute safety-net read; a disconnected socket falls back to the wider poll (5 seconds) instead of the old 800 ms loop. The safety-net read is the same one-RPC call, never two selects.

## Considered options

- **Raise the 800 ms constant or merge the two selects only.** Rejected: either keeps a fixed per-connection timer and background load per open stream; the trigger is the event append, not the clock.
- **Remove the fallback read.** Rejected: a silently disconnected socket or missed Realtime event would strand the stream until the 600 s ceiling.
- **Subscribe with the member's own client instead of the service role.** Allowed by the event table's policy, but the route already reads the turn through the service role and the worker's wake precedent is service-role; keeping one server subscription path avoids binding the stream's wake to session token refresh.

## Consequences

- Idle open turns make no database reads while the Realtime channel is connected; work is proportional to appended events (at most one text row per 1.5 s plus discrete events) instead of two queries every 800 ms.
- The fallback is one round trip per wake instead of two, and one migration adds the table to the Realtime publication plus the service-role-only RPC.
- The 600 s ceiling still closes a stuck turn, and the existing replay and terminal-state behaviour is preserved.
