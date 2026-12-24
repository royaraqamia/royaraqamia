# Telegram reminder delivery is always on for a linked chat

ADR 0301 made Telegram an opt-in delivery channel per notification type, and
#2776 drew the opt-in as a second switch on the account row: `PATCH
/api/account/telegram-link` wrote `telegram_links.deliver_reminders`, and
`TelegramDoorService.notifyUser` skipped a link whose value was false. Linking
the chat was already the opt-in — a member enables Telegram in order to receive
reminders and scheduled results there — so the second switch could silently
withhold the thing the member had just connected. A linked member who turned it
off and forgot had a Telegram row that looked active while reminders and results
never arrived.

## Decision

A linked chat receives reminders and scheduled results with no separate
preference. The account row no longer draws the delivery switch; the `PATCH`
route, its preference schema and `deliverReminders` contract field, the link
service's `setDelivery`, the repository's `setDeliverReminders`, and the
`deliver_reminders` column and copy keys are gone. `notifyUser` delivers to any
linked chat. The migration drops the stored preference, so existing links —
including one previously turned off — deliver with no backfill.

Unlinking remains the one way to stop delivery (ADR 0301 decision 6), and the
link still requires the one-time deep link and `/start` before it exists. Push
and assistant-thread delivery are unchanged, and Telegram remains never the only
path for security or account notices.

## Consequences

- **One control instead of two.** A member turns Telegram delivery on by linking
  the chat and off by unlinking it; no state can quietly suppress reminders on a
  linked chat.
- **Existing links are not stranded.** Dropping the column removes the only place
  an "off" choice lived, so every linked member receives reminders and results
  again.
- **The account row is shorter.** It keeps the link status, deep-link pending
  state, regenerate action and unlink confirmation, without a nested preference
  switch.
- **The API surface shrinks.** `PATCH /api/account/telegram-link` and the
  `deliverReminders` field are removed; `GET`, `POST` and `DELETE` remain.

## What this supersedes

ADR 0301 decision 5's "opt-in delivery channel per notification type" clause and
its Phase 1 opt-in reminder clause. The link flow, single thread, turn rules,
confirmations, media and unlink behaviour are unchanged.
