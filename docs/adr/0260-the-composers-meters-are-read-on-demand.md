# 0260. The composer's meters are read on demand, and the header keeps them by default

## Status

Proposed (2026-12-10). Applies [ADR-0089](0089-the-android-app-is-native.md)
(the app is a second client of one contract) and [ADR-0150](0150-the-assistant-panel-paints-its-cache.md)
(the panel stays mounted and pays for what it reads). The work order is issue
#2325.

## Context

Every thread open read the caller's attachment allowance. `readThread` asked
`attachmentQuota()` while building the header
(`backend/services/chat/chat-service.ts`), and that answer is a settings row plus
the caller's stored bytes — one `chat_attachment_allowance` RPC. The composer was
the only consumer: the file cap, the day's and member's remaining bytes, the
project's, and the voice note's maximum length.

The read was paid by anyone who opened a thread, including the floating assistant
panel, which draws a composer but rarely sends a file. It was also paid by the
header's 30-second presence poll, which reads a peer's watermark and nothing else.

Removing the field outright is not available: the app decodes the same thread with
a generated Kotlin type where the field is required, and the app is installed on
devices the deployment does not control. A response that omitted it would fail to
decode on every build that had not shipped the change — a thread that never loads,
not a stale number.

## Decision

**The meters have their own read, and the site asks for its header without them.**

1. **One endpoint.** `GET /api/chats/[id]/attachment-quota` answers
   `{ success, quota }`. The service checks membership first
   (`getAttachmentQuota`), so a conversation the caller cannot see is a refusal
   rather than an answer about their own storage.
2. **The site's header read drops the field.** `getChatThread` and the page read
   that carries the header (`with=thread`) send `quota=0`, and `readThread` skips
   the allowance read entirely. A thread open, a live delta and the presence poll
   pay nothing for the composer.
3. **What stages a file asks.** `/chats/[id]` asks when it opens, because it draws
   the microphone's maximum length and stages picks; the floating panel asks only
   when a file is picked or a clip is recorded, so opening it asks nothing. A
   failed read leaves the field on the deployment's ceiling rather than blocking
   the pick; the server still refuses a file over the real limit.
4. **The default answer keeps the field.** A thread read without `quota=0` still
   carries `attachmentQuota`, which is what the app decodes
   (`ChatThreadSchema` is unchanged). The field is optional in the TypeScript
   interface so the site's reader cannot assume it; the wire's default is what
   ships until the app reads the same endpoint.
5. **A refusal refreshes it.** A 402 from a send — direct or replayed from the
   outbox — asks for the meters again, so the next pick is judged by the limit
   the server actually enforces rather than the one that was disowned. A
   successful send that carried files refreshes them too.

## Why not the alternatives

- **Cache once per session.** Rejected: it needs an invalidation it can trust, and
  the refusal is the only trustworthy one. The panel's screen would still read
  during a session it might never stage a file in.
- **Remove the field from the thread.** Rejected: the app's generated Kotlin type
  requires it, so an installed build would fail to decode the thread the moment
  the server stopped sending it.
- **A narrower thread projection for the panel.** Rejected: it is the same header,
  and a second shape is a second thing to keep in step with the first.

## Consequences

- An open that stages no file costs no allowance read; the panel's open costs
  nothing at all.
- One extra request on the screen that stages files, and one more after a refusal.
- When the app asks the same endpoint, the wire default can drop the field and the
  schema can follow; until then every thread answer still carries it.
- The quota route is the one place that answers the meters, so a shape change to
  `ChatAttachmentQuota` has one reader on the site and one in the app.
