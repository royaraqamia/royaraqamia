# 0267. The composer takes a photo, and shares a point

## Status

Accepted (2026-12-11). Extends [ADR 0127](0127-one-composer-row-for-both-chat-threads.md)
(the row both threads draw) and the attachment lane of
[ADR 0113](0113-chat-attachments-are-a-bucket-with-a-quota.md); borrows the
camera error contract of [ADR 0035](0035-the-scanner-is-a-page-with-a-wasm-decoder.md).

## Context

The paperclip opened the operating system's file picker and nothing else. On a
phone that picker may offer "camera", but it is the camera app, and it cannot
flip, light the subject or shoot two pictures into one message; there was no
location door at all. The chats the product competes with put a camera and a
shared location behind the same button, and a member who looked for them found
one generic file dialog.

The thread already stages files, uploads them, previews them and refuses them by
the same quota, so the camera has a lane to join. A location has no file and no
body: it is its own kind of message, and treating it as a link would be the one
thing the big clients do not do.

## Decision

1. **The paperclip opens a sheet, not a picker.** Its three doors are the
   camera, the phone's own picker and the member's location — WhatsApp's and
   Telegram's order. The sheet, the camera and the location dialog receive their
   words as props from `chat-attach-control.tsx`, the reference component of
   `shared/copy/chat-compose-attachments.json`, so a label cannot be worded in
   one place and drawn in another.
2. **The camera is a live viewfinder.** `getUserMedia` with the rear lens,
   front/rear flip, torch where the track advertises it, and a shutter that
   re-encodes the frame through a canvas to a 1600 px JPEG — which is also what
   strips the photo's EXIF, including where it was taken. The JPEG enters the
   existing staging path, so the upload, quota, preview and send are the ones a
   picked file already uses. The viewfinder stays open for the next shot.
3. **A shared point is a message field.** `chat_messages.location` is a nullable
   JSON object (`latitude`, `longitude`, `accuracy`, `label`), like `media`: the
   message's own row owns it, RLS already bounds every read of it, and a
   tombstone takes it with the line. The sender may claim the coordinates and
   the radius, never the label.
4. **The label is the server's sentence.** On send, the service reverse-geocodes
   the point and stores the place name. A missing key or a failed lookup leaves
   it null and the card names the coordinates: a map service never gets to
   refuse the message.
5. **The map is our route, not the provider's.** `GET /api/chats/locations/map`
   answers a static image for a stored message or for the point a member is
   about to send. It requires an active member of the conversation, is rate
   limited, takes the stored point from the row rather than the query, and is
   `private` cached for a day. The provider's key never reaches a browser, and a
   deleted line has no map.
6. **Geoapify, because it is the free plan that allows production.** Its free
   tier is 3,000 credits a day, needs no card, and allows commercial use with
   attribution; one card costs about four credits. The alternatives were worse
   fits: MapTiler's free plan forbids commercial use and its static-map API is
   paid-only, and the OpenStreetMap tile servers forbid an app that distributes
   their tiles. The card carries "© OpenStreetMap · Powered by Geoapify".
7. **The point is sent online, alone.** A coordinate is true when it is
   captured, so it never enters the outbox: a replay tomorrow would pin the
   member where they no longer are. Offline, the composer shows the ordinary
   failed-send sentence. Live location (a point that moves for an hour) is a
   different feature and is not part of this decision.
8. **`Permissions-Policy` grants `geolocation=(self)`.** The browser reads the
   header before it draws a permission prompt; `geolocation=()` refused it
   without asking, exactly as `microphone=()` once refused the recorder.
9. **The site ships first, the app follows.** The owner chose the web first.
   The copy source and the generated Kotlin strings are already shared, and the
   app's follow-up is the manifest permission, the WebView/plugin grant and the
   Compose sheet over the same contract; until then the app's composer draws
   neither door, which is the drift ADR-0098 exists to make visible rather than
   silent.

## Consequences

- A location message is its own row shape, so both clients must decode
  `location` from the generated contract; the site draws the card today and the
  app draws it in the follow-up.
- No storage, quota or sweep is spent on maps: the image is redrawn from the
  point, and the provider is paid in credits, not bytes. A message is not lost
  when the provider is down or unconfigured.
- A member's precise point is stored in the conversation, as WhatsApp's is. The
  preview shows it before it leaves the device, and it is sent only on a tap.
- The map route is a deliberate egress point: authenticated, membership-checked
  and rate limited, and one provider call per conversation-point per browser
  cache, not per view.
