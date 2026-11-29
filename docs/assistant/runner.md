# The turn runner

The durable turn's executor (ADR-0233). The POST only reserves, writes the
question and opens a `queued` row; this process claims rows and runs them to a
terminal state, so a closed tab, a deploy or a killed web container cannot take
an answer down with it (#2007).

## The unit

`deploy/vps/compose.yaml`'s `turn-worker` service, built from the same image as
the web app and started with `npm run worker:turn` (`scripts/turn-worker.ts`).
It is one Compose service, not a serverless route: the cron wake
(`/api/internal/agent-turns/run`) is a fallback that claims one turn, while the
worker's own loop is the path that drains the queue. The container has 384 MB;
the pool is bounded by that and by provider rate limits, not by CPU.

`SIGTERM`/`SIGINT` set the stop flag. The loop stops claiming, waits for the
turns it already holds, and exits. Every claim is a durable row, so a turn that
was still queued when the process stopped is claimed by the next process; a
turn that was running is claimable again after the wake sweep fails it.

## Environment

Read from the same `.env` as the web process; the Compose service forwards these
explicitly:

| Variable          | Default  | Meaning                                                                   |
| ----------------- | -------- | ------------------------------------------------------------------------- |
| `TURN_POOL_SIZE`  | `16`     | Turns executed at once by one runner. Raise only against a measurement.   |
| `TURN_QUEUE_MAX`  | pool × 8 | Queued + running turns accepted before the POST answers 429. Floor 64.    |
| `TURN_ALERT_PCT`  | `80`     | Project ceiling percentage that warns and alerts the operator once a day. |
| `TURN_METRICS_MS` | `60000`  | Interval of the runner's one queue line.                                  |

The project ceiling itself is not an environment value: it is
`app_settings.chat_agent_project_daily_turns` (5,000), read in the allowance
RPC and reviewed monthly against measured cost per turn. The per-member caps
are 2 Free / 4 Pro, checked at enqueue.

## Restart policy

Compose uses `restart: unless-stopped`. A crash or an OOM restarts the worker in
place; the row it held is failed by `wake_agent_turns()` and can be claimed
again. A queued row needs no recovery at all — it is still `queued` and the new
process claims it. Check `docker compose logs --tail=100 turn-worker` for the
last claim failure and the queue line before restarting manually.

## When the queue drains slowly

The runner logs one line every `TURN_METRICS_MS`:

```
Assistant turn queue {"pool":16,"queued":42,"running":16,"oldestWaitMs":...,"oldestRunMs":...,"providerFailures":3}
```

Read it in this order:

- `running` at the pool size and a rising `queued` means the pool is full. The
  provider, the search/transcription vendors or memory are the limit; a bigger
  pool is a measured decision, not a reflex. The claim excludes members already
  in flight, so one member's four parallel chats cannot hold all sixteen slots.
- `running` below the pool with a rising `queued` is a claim or session problem:
  look for the last `Assistant turn runner claim failed` warning and for
  `جلسة العضو غير متاحة.` failures.
- A high `oldestRunMs` with low `queued` is one slow turn, not a queue problem;
  check provider latency and the turn's stored `error`.
- `providerFailures` rising with `running` low is an upstream refusal; check the
  provider key and the `busy`/`unavailable` failure codes.
- `queued + running` at `TURN_QUEUE_MAX` is by design: the POST answers 429
  with the allowance sentence instead of accepting a turn that would sit for an
  hour. Drain the queue before raising the bound.
