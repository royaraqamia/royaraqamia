# 0250. Comment typing is a post topic

## Status

Accepted (2026-12-07). Applies the presence rules of
[ADR-0167](0167-presence-is-a-conversation-topic.md) to a public surface.

## Context

Comments had no live state at all: the field showed a local spinner while its
own write was in flight, and a reader had no way to tell that somebody else was
writing a reply. Chat typing has a working shape — a private Realtime topic, a
short local expiry and one sentence in the shared copy — but its topic admits
only active members of an active direct thread, which is the wrong boundary for
a post that any signed-in member may read.

## Decision

1. The topic is `comment-presence:<post id>`. It belongs to the post, not to a
   page view or to a reader, so two people on the same post are in one
   conversation and a reload reclaims the same join.
2. Both `select` and `insert` on `realtime.messages` are limited to
   `authenticated` and to a post that is published, community-visible and not
   deleted. Realtime authorises a private JOIN against `select`, so a
   write-only subscription would not work; one topic carries both halves
   (ADR-0167).
3. The payload carries a member id and `typing` or `stop`, never draft text.
   Every reader drops their own id and expires another member's state after a
   short window; a closed tab cannot leave a line pinned for everyone.
4. The indicator uses the chat list's component and the post's own copy key,
   drawn above the comment field. The sentence is repeated in the post's copy
   source rather than importing the whole chat-thread copy object into the
   community route, which pushed that route over its runtime weight ceiling.

## Why not the alternatives

- **Guest joins.** Rejected: anonymous broadcast topics are trivially abused,
  and a guest has no identity to expire or drop. Guests still read comments.
- **A stored `typing` row.** Rejected: it needs cleanup, leaks into every read
  and turns a five-second fact into durable data (ADR-0113, ADR-0116).
- **Importing the entire chat copy object for one sentence.** Rejected: it
  widened the community route's initial chunk past its weight ceiling. The post
  owns one key with the same Arabic, and the generator keeps both clients in
  step.

## Consequences

- A migration adds two helpers and two policies; no schema table changes.
- The comment dock gains one live line while another member is writing.
- The chat header and the assistant's in-list line keep their own copies of the
  same state; none of them becomes a second live region (ADR-0173).
