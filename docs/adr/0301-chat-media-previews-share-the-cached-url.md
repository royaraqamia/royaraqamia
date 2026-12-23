# Chat media previews share the session's cached URL

**Status:** accepted 2026-12-23. Extends [ADR-0300](0300-chat-attachment-media-belongs-to-a-session.md)
and keeps the cached-byte rules of [ADR-0139](0139-an-image-is-a-prompt-so-the-page-bounds-it.md)
and [ADR-0247](0247-chat-audio-keeps-playing-in-the-background.md).

## Context

ADR-0300 gave pictures a synchronous path to the attachment media session; audio,
video and generated media still resolved through their own effect and painted a
loading pill while waiting. Re-entering a chat therefore showed a flash on those
cards even though the bytes were already on the device, and generated media
minted a fresh object URL on every mount instead of using the session.

## Decision

1. **One cached-URL hook for every preview.** Audio cards, video previews and
   pictures read the session synchronously on first render and skip their
   resolve effect when a cached copy exists. Voice notes already resolve
   through the same session-backed callback when played.
2. **The session owns generated media blob URLs too.** `mediaUrl` checks the
   session first, then the device media store, and remembers the blob in the
   session under the same `media:<url>` id the previews use.
3. **No loading pill in the media cards.** Cached copies paint immediately;
   fresh media keeps the reserved preview surface and reveals once ready. The
   inline `MediaLoadingPill` and its copy are removed.
4. **Rows never revoke shared URLs.** The session is the sole owner of its blob
   URLs and revokes them on identity takeover or `clear`; a row's resolver
   cleanup is gone.
5. **Two small session safety nets return:** concurrent resolves for the same
   attachment share one promise, and requesting a new identity's session clears
   the previous identity's blob URLs.

## Consequences

- Returning to a chat shows pictures, audio cards and video bubbles from their
  cached URLs without a loading state or a fresh resolve request.
- Generated media reuses one device-backed URL per item while it is in the
  session and no longer leaks object URLs across mounts.
- The removed pill, row-owned revoke paths and duplicated preview bookkeeping
  keep the shared client chunk under its existing budget.
