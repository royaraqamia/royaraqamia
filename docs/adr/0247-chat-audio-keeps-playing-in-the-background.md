# 0247 Chat audio keeps playing in the background

Date: 2026-12-07

## Context

ADR-0246 gives every chat attachment one viewer and streams it from a fresh
signed URL; its last line leaves Android background audio for a separate change.
In the app the document is a WebView, and `BridgeActivity.onPause` freezes the
renderer and its JavaScript when the member navigates away or turns the screen
off (ADR-0086). A voice note or an audio attachment that is playing in a page
element therefore stops at the boundary where a member most expects it to keep
going. The browser's Media Session cannot survive that pause either.

The recitation solved the same problem with a media3 `MediaSessionService` and
a Capacitor plugin as the page's controller. Chat audio cannot simply reuse it:
the recitation downloads kept suras into `quran-audio/`, and a private chat
attachment must never be written to device storage (ADR-0246).

## Decision

1. **A second media3 service owns playback.** `ChatAudioPlaybackService` holds
   an ExoPlayer and a Media Session with a network wake mode, audio focus and
   `stopWithTask=false`. The notification, lock screen and media keys are the
   platform's; stopping from the notification ends the session. It has its own
   channel, notification id and action strings, so it cannot answer the
   recitation's commands or overwrite its controls.
2. **The queue is URLs, not files.** `ChatAudioQueue` holds only ids, titles and
   signed HTTPS URLs. It drops `blob:` and `file:` entries, which a service in
   another process cannot open, and its boundaries are what next/previous
   answer. ExoPlayer streams the URL directly; the service owns no store,
   cache or download path. Nothing from a private thread lands under
   `filesDir` (ADR-0246).
3. **A signed URL is refreshed, not persisted.** A chat attachment URL lives
   60 seconds (`CHAT_ATTACHMENT_URL_TTL_SECONDS`). The page passes a fresh one
   on load and hands the controller a `refreshUrl` callback; when the WebView
   wakes, the controller mints another URL and sends `ACTION_REFRESH`, which
   rebuilds the current queue entry at the same position. A refresh that cannot
   be minted leaves the previous URL in place instead of falling back to a
   local copy. A seek from the notification while the WebView is still frozen
   and the token has expired is the remaining limit of a stream-only design;
   the next resume refreshes it.
4. **The page is a controller, not a player.** `ChatAudioPlayerPlugin` talks to
   the service through a media3 `MediaController`, built and used on the main
   looper through one `withController` post — Capacitor's bridge looper
   half-connects a controller and can take the process down (ADR-0086
   amendment). Its `state` event carries status, id, title, position, duration,
   speed and `loaded`; `state()` is the resync after a paused WebView missed
   events.
5. **One seam, two players.** `chatAudioPlayer()` returns the native controller
   only when the plugin is present. The inline voice note and the viewer's
   audio renderer keep their browser transport when it is absent, so web
   playback is unchanged. On Android both send the server's HTTPS URL rather
   than the thread's IndexedDB `blob:` URL, and the viewer's speed buttons
   read the service's state instead of a local copy.
6. **No new screen.** This is a service and a page controller. It adds no
   `screens.json` row, no port and no visual gate; the chats row stays `todo`
   until a native copy can pass the two measurements (ADR-0117, ADR-0118).

## How it is proven

- `ChatAudioQueueTest` covers the URL seam, queue boundaries and refresh on the
  JVM through `npm run android:test`; `scripts/__tests__/chat-audio-service.test.mjs`
  pins the main-looper and stream-only rules as source text.
- `frontend/shared/chat-audio/__tests__/native-player.test.ts` covers state,
  commands and the refresh on wake with a fake plugin.
- The device drill plays a chat voice note, turns the screen off, swipes the app
  away, then seeks and stops from the notification; it also checks that the URL
  was fetched and no file appeared under `filesDir`.
- The pull request carries the Arabic release note required for every APK
  change (ADR-0090). The shell counter moves at the owner's cut, not in the
  pull request.

## Alternatives rejected

- **A foreground service that keeps the WebView alive.** It still pauses the
  renderer and gives the platform no media controls (ADR-0086).
- **Reuse `QuranPlaybackService` and its store.** It downloads and verifies
  sura files; that is exactly the on-disk copy a private chat must not have.
- **Pass the thread's cached `blob:` URL.** A blob belongs to the WebView's
  origin; a service in another process cannot open it.
- **A second Kotlin audio screen.** It would be a port with no measured parity
  row and would draw the same file twice (ADR-0098, ADR-0246).

## Consequences

- The APK grows by one service and one plugin; the Arabic note and the owner's
  version cut ship with it.
- A signed URL that expires mid-playback is refreshed only when the page wakes.
  Continuous playback does not need a new request, so this affects a late
  notification seek rather than ordinary listening.
- Two exported media3 services advertise the same platform action. Each
  plugin connects by an explicit `ComponentName`, so the controller never
  reaches the wrong session; any future external controller must name its
  service too.
