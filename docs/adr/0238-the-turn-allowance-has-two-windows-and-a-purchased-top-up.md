# ADR 0238: The turn allowance has two windows and a purchased top-up

## Status

Accepted 2026-11-30.

## Context

ADR-0093 gives every counted action one window: `lifetime` or a Damascus `daily`
count. ADR-0155 amended the assistant's allowance to ten turns a day on Free and
fifty on Pro, with a separate `mcp.call` daily counter of five and fifty and a
three-call-per-turn ceiling for remote tools. That shape cannot express the new
commercial promise: Free gets five turns a day **and** thirty a month; Pro gets
three hundred a month with no daily limit; a paid pack adds 150 turns that never
expire; and a turn's app calls are bounded per turn, not per day.

## Decision

- `usage_limits` gains an optional second window with its own per-plan caps.
  `record_usage` checks every window of the action in one advisory-locked call
  and returns the window closest to exhaustion. `private.window_start` resolves
  `monthly` to the first of the Damascus calendar month.
- `chat.agent.turn` is daily 5 / monthly 30 on Free and monthly 300 on Pro. Pro's
  daily cap is set to 300 too, so the month always binds first and no daily limit
  exists in practice. A calendar month is chosen over a rolling 30 days: it needs
  no per-member anchor, it is one rule for both plans, and it matches the word
  "month" the pricing page uses. A 30-day subscription that straddles a month
  boundary is not prorated.
- A `plan_turn_topups` ledger records each $5 pack of 150 turns, stackable and
  without expiry. Included turns are always spent first; `record_usage` draws a
  top-up only when a window is exhausted, and `release_usage` gives it back when
  the turn fails. `provider_event_id` is unique so a future payment webhook can
  insert idempotently. The pack is Pro-only and is granted by an operator today.
- The one combined `mcp_connected_apps` cap is replaced by `mcp_inbound_apps`
  and `mcp_outbound_apps`: 1/1 on Free and 10/10 on Pro. The old row and its
  `owned_item_count` branch stay as a compatibility path with no enforced cap.
- `mcp.call` stops gating. It remains a ledger row for observability, and the
  executor's turn-scoped ceiling is five remote calls across both directions. The
  composer no longer draws a daily app-call meter.
- A chat voice note is at most 60 seconds, enforced by the shared recorder
  ceiling and by a byte bound on the server's attachment contract.

## Why not the alternatives

- **A second counted action for the month.** It needs two reservations per turn
  and a release that unwinds both; one action with two windows stays atomic.
- **A rolling 30-day window anchored to activation.** Free has no activation
  date, and a per-member anchor adds state and a second reset clock.
- **A `null` cap for "no daily limit".** Every cap in this schema is an integer;
  using the monthly number as the daily number keeps the check path uniform.
- **A true unbounded connection allowance.** Every other allowance is numeric,
  and unbounded rows are an abuse and query-plan vector. Ten per direction is
  "full access" with a safety ceiling.
- **Client-only voice enforcement.** A crafted upload would keep the old bound;
  the server agreement is what makes 60 seconds real.

## Consequences

- ADR-0093's "one window per action" and ADR-0075's rejection of a calendar
  month are superseded for the assistant turn only; other counters are unchanged.
- ADR-0155 decision 9's daily `mcp.call` allowance and three-call turn ceiling
  are superseded by five calls per turn, and its shared connection pool is split
  in two.
- ADR-0184's Damascus-day rule still holds for daily counters; the monthly
  window uses the same timezone.
- Existing Pro members start the 300 allowance fresh at the deployment cutover;
  no daily usage is converted into monthly usage.
- The public pricing page, the account card, the admin grant console and the
  generated copy all read these numbers from the same catalog and contracts.
