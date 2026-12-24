# 0301. Telegram is a member door, not a second assistant

**Status:** accepted 2026-12-23. Builds on
[ADR-0113](0113-a-chat-is-a-conversation-a-membership-and-a-message.md),
[ADR-0125](0125-a-turn-is-a-row.md),
[ADR-0136](0136-the-agent-doors-answer-by-the-same-rules.md),
[ADR-0180](0180-a-write-carries-a-tier-and-trust-is-granted-per-tool.md),
[ADR-0184](0184-a-scheduled-run-is-a-turn-without-a-witness.md),
[ADR-0238](0238-the-turn-allowance-has-two-windows-and-a-purchased-top-up.md)
and the owner's bot decisions
([ADR-0122](0122-the-webhook-replaces-the-poll-because-the-poll-was-a-clock.md),
[ADR-0129](0129-the-telegram-bot-is-an-agent.md)). Amends
[ADR-0098](0098-a-ported-component-is-a-pair.md) only by adding one paired row.

## Context

A member can reach the assistant from the site and the Android shell, and can
receive reminders and scheduled results in the assistant thread and by push.
Neither door reaches the member where a large part of the audience already
lives: Telegram, which is already used by the owner's operations bot.

The member-facing idea is a row on the account page that links the member's
account to a product Telegram bot, and then lets the member talk to the same
assistant there: the same specialists, tools, MCP apps, schedules and media,
with chat indicators and confirmations. The owner's bot is not that door: it
is an allowlisted single-chat agent with repository and deploy reach
([ADR-0129](0129-the-telegram-bot-is-an-agent.md)), and one bot has one
webhook. A member channel is a second bot and a second door.

The risk is building a second assistant with its own history, prompt, meter
and write path. The decision below keeps one assistant and adds only the
transport.

## Decision

1. **A separate member bot, private chat only, one-to-one.** The product bot
   has its own BotFather identity, token and webhook secret, owned by the
   operator and never reused for the ops bot. A link is strict one-to-one:
   one Telegram account to one royaraqamia member, one active link per member,
   private chats only. Group chats are refused. The link is created by a
   one-time deep link from the account row (`t.me/<bot>?start=<token>`), with
   a short-lived single-use token; the webhook consumes `/start <token>` and
   writes the link row. The account row reflects only the server-side link
   row: it is off until the webhook confirms, shows a waiting state with
   expiry and regenerate while the deep link is outstanding, and otherwise
   shows connected as the handle.
2. **The webhook only verifies, dedups, stores and wakes.** A Supabase Edge
   Function checks the Telegram secret header, ignores anything that is not
   from a linked private chat, stores the update keyed by `update_id` so
   Telegram's retries are no-ops, and wakes the existing turn runner. It never
   calls a model, never runs a turn inline, and answers 200 to anything it
   will not handle. The runtime stays inside today's turn worker limits; wake
   or concurrency changes are made only when measured load justifies them.
3. **One canonical thread: the member's general assistant thread.** Telegram
   messages are written into the same `chat_messages` thread as web and
   Android, tagged with their origin. No thread switcher in the bot; a
   specialist stays an in-app choice. If a turn is already running in the
   general thread, a new Telegram message is refused with one clear Arabic line
   and a retry hint rather than queued invisibly or run in parallel.
4. **The same turn, not a copy of it.** The turn runs through the existing
   runner, minted session and RLS
   ([ADR-0125](0125-a-turn-is-a-row.md)), the same behaviour contract
   ([ADR-0136](0136-the-agent-doors-answer-by-the-same-rules.md)), the same
   specialists and tool registry, and the same turn allowance
   ([ADR-0238](0238-the-turn-allowance-has-two-windows-and-a-purchased-top-up.md)).
   When the allowance is spent the bot replies with a clear line and the plan
   or top-up link; it never goes silent.
5. **Writes keep their witness.** Any tool above tier 0 stays blocked until
   the member taps an inline button bound to the existing pending
   confirmation row, single-use, expiring, scoped to member and chat
   ([ADR-0180](0180-a-write-carries-a-tier-and-trust-is-granted-per-tool.md)).
   A prompt sentence is never a confirmation. Scheduled runs keep their tier-1
   ceiling and deliver to the assistant thread and push as today, with Telegram
   as an opt-in delivery channel per notification type; Telegram is never the
   only path for security or account notices.
6. **The member sees the whole link, and can revoke it in one place.** A newly
   created link notifies the account. Disconnect lives on the account row (web
   and Android in the same change, per
   [ADR-0098](0098-a-ported-component-is-a-pair.md)) with a confirmation; the
   bot's `/unlink` guidance points back to the site. Unlinking drops the link,
   chat id and message-id mapping immediately, and stops future delivery;
   the conversation remains as ordinary assistant chat history. Connecting
   carries an explicit notice that messages leave the product's storage to
   Telegram's servers.
7. **Free text is the instruction.** `/start` is required only for linking and
   `/stop` only while a turn is running; every other interaction is plain
   Arabic text, replies and buttons. Copy is Arabic-only and Syria-first at
   launch, and digit rules stay ASCII. Progress is a status message edited
   with the assistant's real phases, then replaced by the answer; the Bot API
   has no token streaming, and no answer is shown partially.
8. **Media is phased and respects Telegram's ceilings.** Outbound generated
   images, audio and files are delivered directly, with site links for
   anything above the Bot API's upload or download limits; inbound voice
   notes and photos reuse the existing transcription and vision paths (the
   60-second voice contract holds), and generic documents and large video
   follow. Connecting an MCP app stays an in-site step reached by a deep link,
   because OAuth needs a browser; already connected apps' tools work through
   the same server-side registry.

## Phase 1 scope

The first pull request ships: the ADR, the link/unlink flow and account row
(web and Android), the webhook that verifies, dedups and stores, text turns
through the existing turn runner into the general thread with the running-turn
refusal, read-only tools, and opt-in reminder and scheduled-result delivery to
Telegram. Inline-button confirmations, media in both directions and MCP connect
deep links land in later pull requests, each with its own tests and gates.

## Considered options

- **Reuse the owner's bot for members.** Rejected: one webhook per bot, and the
  ops lane holds repository and deploy reach that must never share a surface
  with a member chat.
- **Run the turn inside the webhook.** Rejected: Telegram retries timeouts,
  so a slow turn would be duplicated or lost; the webhook must answer fast and
  hand off.
- **A Telegram-only thread, or last-active routing.** Rejected: it fragments
  history and memory, or routes a later message into a specialist thread the
  member forgot about.
- **A command menu or a thread picker in the bot.** Rejected: it duplicates
  what the app and the natural-language assistant already do, and drifts from
  the shared behaviour contract.
- **Writes without confirmation, or unmetered Telegram turns.** Rejected: a
  channel should not remove the witness or the meter.
- **A dedicated bot worker or a second deploy target now.** Rejected: no
  measured load yet; the channel-agnostic path stays inside the existing
  runner and scales when evidence arrives.

## Consequences

- One assistant keeps one memory, one history and one meter; Telegram is a
  transport that writes into the general thread and reads the same answers.
- Members gain a phone-first door for reminders and scheduled work; the site
  and Android remain the full surfaces for specialists, media and app connect.
- The product gains a third-party dependency with its own limits (rate,
  upload, download, no streaming) and a new privacy surface (Telegram stores
  the messages it carries), handled by the notice, private-only chat and
  instant revoke.
- The ops bot and its workflow are untouched; the member bot has its own
  token, secret names and setup checklist, set by the owner outside the repo.

## Amendment (2026-12-24): delivery is always on for a linked chat

Decision 5's opt-in delivery clause and the Phase 1 opt-in reminder scope are
superseded by [ADR 0308](0308-telegram-reminder-delivery-is-always-on.md): a
linked chat always receives reminders and scheduled results, with the toggle,
`PATCH` preference and `deliver_reminders` column removed. Unlinking stays the
way to stop delivery.
