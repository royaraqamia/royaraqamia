# The turn worker wakes on a Realtime insert

**Status:** accepted 2026-12-16. Related: [ADR-0233](0233-a-turn-outlives-its-request.md), [ADR-0234](0234-the-fleet-is-a-roster-the-member-hires.md), [ADR-0060](0060-cross-device-sync-rides-server-pushed-hints-and-last-write-wins.md).

## Context

The durable assistant turn worker is a long-lived process that owns queued turns in `public.agent_turns`. It claimed work with an idle poll that backed off from 1 second to 15 seconds, so even with nobody waiting it called `claim_queued_agent_turn` 240 times an hour. That made the worker the largest fixed source of Supabase log ingestion and PostgREST traffic on the Free plan; the production usage audit found it beside the performance beacon and the dashboard reconciliation.

## Decision

**Wake the worker from a Realtime INSERT, with the poll kept only as a fallback.**

1. Publish `public.agent_turns` in the `supabase_realtime` publication (`20270326000000`). The table has RLS on, no authenticated grants and no policy — only the service role sees it — so a member client cannot subscribe to another member's turns.
2. The worker subscribes with the service role to `postgres_changes` INSERTs on `agent_turns` and funnels them into a latched wake. A wake received between the claim and the sleep is kept, so the next claim sees it.
3. The runner waits on the wake instead of sleeping its backoff when connected: the normal latency is the insert reaching Realtime, and `TURN_WAKE_FALLBACK_MS` (5 minutes) covers a missed event. While the socket is disconnected it keeps the old 15-second cap, and `SUBSCRIBED` wakes the runner so events missed during a reconnect are claimed immediately.
4. The cron `wake_agent_turns()` stays a stale-turn sweep, not a second execution path; `runChatAgentTurns` still calls the same runner for the cron fallback.

## Considered options

- **Raise the 15-second cap only.** Rejected: it trades assistant pickup latency for the same saving, so a paying member waits longer to get an answer.
- **Add an HTTP listener to the turn-worker container.** Rejected: it needs a compose and network change on the VPS and a new secret between the two services, for a signal Realtime already carries.
- **WAL `LISTEN/NOTIFY` from a direct Postgres connection.** Rejected: the worker has no direct database client dependency; adding one for one wake signal is more surface than subscribing to the Realtime channel already in the bundle.
- **Remove the fallback poll.** Rejected: a silently disconnected socket would strand queued turns until the next restart; the fallback is the safety net, not the normal path.

## Consequences

- Idle worker requests fall from 240/hour to about 12/hour (one five-minute safety poll), and an insert wakes the worker immediately instead of at the 15-second cap.
- A migration adds one table to the Realtime publication; no client policy or row exposure changes.
- The worker logs a single Realtime connection instead of a stream of `claim_queued_agent_turn` rows, and the turn latency improves rather than regresses.
