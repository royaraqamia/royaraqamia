# 0299. The assistant's phase is real, and its answer arrives whole

## Status

Accepted 2026-12-23. Amends [ADR-0172](./0172-the-assistant-has-a-phase-not-a-typing-line.md),
[ADR-0173](./0173-the-feed-is-personal-and-the-hub-is-public.md) and
[ADR-0233](./0233-a-turn-outlives-its-request.md).

## Context

The durable turn projected only `waiting` and `running`: the queue slot and the
worker claim. Every normal turn therefore flashed a queue label before the model
had done anything, while the wording the assistant drew (`thinking`, `writing`,
tool activity) was feminine even when the member had chosen a masculine voice.
The client also rendered streamed fragments, and because the server holds a
draft until review, the typing phase appeared only when the whole answer landed.

A member who closed the app or lost the network lost the live line too; the
server finished the turn, but the list and thread could keep a stale or missing
phase because the conversation row was not subscribed and cached rows kept the
last phase they had seen.

## Decision

1. **Persist the genuine phase on the conversation row.**
   `chat_conversations.turn_phase` stores the `ChatAgentPhase` JSON the service
   is actually in: `thinking` while the model decides or judges, `typing` while
   answer text is being produced, and `tool` with the named activity while a
   call is in flight. A queued turn has no phase. A terminal turn state clears
   the column in the trigger; the retired `waiting`/`running` constraint is
   dropped.
2. **The live phase is sung in the assistant's voice.** Every phase string and
   every tool activity carries feminine and masculine forms; the row or header
   picks the voice of that thread's assistant or specialist. No phase says
   «جاري»; member presence and assistant presence share the same present-tense
   pattern.
3. **The client shows indicators, never partial answers.** The web client
   ignores `delta` frames for display; sources, media and text appear from the
   stored row once the turn settles. A queued turn shows nothing until the
   server asserts a real phase. An action waiting on the member keeps the
   proposal line.
4. **A closed app or dropped connection does not own the turn.** Accepted turns
   keep running on the server; the browser tail retries a dropped stream from
   its stored cursor, and the list and thread subscribe to the conversation row
   so a phase change paints in realtime on any device. Cached rows and snapshots
   strip the ephemeral phase; returning to the app refreshes the list and open
   thread.

## Consequences

- The phase column is text JSON, parsed defensively so legacy rows degrade
  without a broken line.
- `tool_start` carries both voice forms of its present-tense activity; the tool
  catalogue authors both forms instead of conjugating at runtime.
- The client's streaming-text state is removed; the stored answer is the single
  reveal, and the durable event buffer remains the reconnect log.
- A phase change writes one conversation update and one list/header re-read,
  bounded by the existing realtime debounce.
