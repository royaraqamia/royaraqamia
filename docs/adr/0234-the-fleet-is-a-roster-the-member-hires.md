# 0234. The fleet is a roster the member hires

## Status

Proposed (2026-11-29). Applies
[ADR-0113](./0113-a-chat-is-a-conversation-a-membership-and-a-message.md)
(one conversation model), [ADR-0182](./0182-memory-is-identity-facts-and-cited-recall.md)
(one memory), [ADR-0224](./0224-the-assistant-has-a-home-and-a-name-the-member-owns.md)
(the home and the keyed identity), [ADR-0228](./0228-the-assistants-face-and-voice-belong-to-the-member.md)
(face and voice), [ADR-0229](./0229-the-assistant-is-called-what-the-member-calls-it.md)
(the name belongs to the member), [ADR-0232](./0232-a-specialist-is-a-pinned-body-with-a-declared-scope.md)
(the catalogue) and [ADR-0233](./0233-a-turn-outlives-its-request.md) (the
durable turn). Amends ADR-0113, ADR-0219, ADR-0224 and ADR-0229 in the same pull
request. The work order is [docs/specs/team.md](../specs/team.md).

## Context

The assistant is one conversation for a member's whole life. `private.enforce_one_agent_thread()`
refuses a second `kind = 'agent'` row per creator
(`supabase/migrations/20261112160000_one_assistant_thread_per_member.sql`, #890),
`ChatService.startAssistant` answers with the existing thread, and the floating
panel and the notifications Chats tab both draw that same row. `/assistant` is
its settings page: a name, a face, a tone, a note, the grants and two links.

The catalogue (ADR-0232) changes what a specialist is: a thing the member hires,
with a pinned body, a name, a face and a declared scope. It has no door. There is
one thread, one name and one mark, and no way to see who exists, start a second
conversation with the same one, or put one away.

The identity is already shaped for this. `public.assistant_identities` is keyed
`(user_id, assistant_key)` with `'default'` from the first release, because
ADR-0224 decision 1 said "a second assistant is a row and not a migration". The
key exists; nothing reads or writes another value yet.

The roadmap's phase 5 treated the 283 bodies as a private router. This program
turns the roster into a catalogue the member hires from, and the router becomes
one path — the general assistant's — instead of the only one.

## Decision

1. **`/assistant` is «الفريق», the hub.**
   The page leads with the roster: a search field, the divisions, and a card per
   specialist with its mark, Arabic name, one-line role, `acts`/`advises` badge
   and required-app state. A card's action is «محادثة جديدة», which creates a
   thread and navigates to `/chats/[id]`. Under the roster sit the member's live
   threads and a collapsed archived section. The identity and the grants stay on
   the page as a section, so nothing the page does today is lost. The page's
   title is «الفريق», static (ADR-0229's amendment); the member's chosen name
   titles the general assistant's card and its thread, never the page.

2. **A specialist is a type the member hires; threads are instances.**
   A thread carries `specialist_key` (ADR-0232); many threads may share one key.
   The type's identity is one `assistant_identities` row, keyed by the specialist
   key, so two dentist chats share one name and one face. Editing either renames
   both, like the same colleague in two conversations. The general assistant is
   the `default` row, and its card is first.

3. **Threads multiply, with a title and an archive.**
   `chat_conversations` gains `archived_at timestamptz`; the general assistant
   stays unique by a partial index rather than the trigger (ADR-0113's
   amendment). A live thread cap is 20 on Free and 200 on Pro, the general thread
   does not count, and archiving frees a slot. Archive is a column, never a
   delete: messages, attachments, actions and reports stay, and the thread can be
   restored. The cap is a storage-and-attention cap, not the usage meter — the
   daily turn pool (10 Free / 50 Pro) is still what a turn costs.

4. **The Chats tab draws the fleet, ordered by who spoke.**
   The general assistant is pinned first; every specialist and people thread
   follows by `last_message_at desc nulls last`, with the cursor's existing tie
   rules. A row draws its mark, its projected name, the last line, the unread
   badge and the turn's phase (`جاري الرد` / `في الانتظار`), and an archived
   thread has no row. The name and mark are projected from the catalogue, not
   stored twice; `running`/`waiting` come from the conversation's projected
   `turn_phase` (ADR-0233), not from a member read of `agent_turns`.

5. **The identity is per type, and the chat header is its editor.**
   The pen beside a specialist's name in the chat header opens the same dialog
   `/assistant` uses for the general assistant: name, avatar, voice, tone and the
   120-character note, written as one row in one request. There is still no
   free-text personality and no model picker (ADR-0224 decision 7): the role is
   the catalogue's body, the member edits how it presents itself. `avatar_variant`
   stays unused (ADR-0228 decision 3); a specialist with no uploaded face draws
   its catalogue `markVariant`, and a member's upload wins. A name may not be
   reserved — «نور», «رؤية رقمية» and the site's other names are refused at the
   API, for every type.

6. **Memory is one store, tagged with the specialist; the summary is per
   thread.**
   `agent_memories` gains a nullable `specialist_key`. The member's facts remain
   one store: an account-scoped fact is visible to every specialist, and recall
   may prefer facts tagged with the current specialist but never hides the rest.
   The rolling summary stays per conversation (ADR-0182 decision 4), because it
   describes one thread's history and would be wrong in another.

7. **The hub stays a document surface.**
   `docs/mobile/screens.json` keeps `native: null` for `assistant`, with a new
   reason: the hub reads the catalogue and the member's own threads, and its only
   write is starting a thread whose surface is `/chats/[id]`. The app's door is
   the floating sheet's header, which already links here. The list and the thread
   are the ports (#2013), and they stay switched off until `check:visual` passes;
   the app opens the document for both in the meantime.

8. **A full list has an exit.**
   The live-thread cap refuses with a custom SQLSTATE carrying the cap in
   `detail` (the shape `private.enforce_chat_thread_size` already uses), so the
   hub can say the number instead of a generic failure. The cap state names the
   limit and offers the archived path: an «أرشفة» action in a thread's menu, and
   a restore in the hub's archived section. A disabled button with no reason is
   not a state.

9. **The hub reads a projection, not the catalogue module.**
   `GET /api/chats/specialists` returns the catalogue's public fields and, per
   entry, whether each required app is connected for this member; `no-store`,
   because the connection state is per member. The hub and the new-thread flow
   read it; the turn reads the code module directly. The archived thread read is
   the list's own function with the archived filter, so the hub and the tab
   cannot disagree about a row.

10. **Two copy sources, chosen by who draws them.**
    The hub is a document surface, so its own words stay in
    `frontend/ui/assistant/assistant-home-copy.ts` with no Kotlin object. The
    words the hub shares with the two ported surfaces — the identity dialog, the
    `acts`/`advises` badge, the scope line, the archive action and the phase
    labels — live in `shared/copy/chat-thread.json` and `shared/copy/chats-list.json`,
    are generated for both clients, and carry their parity rows. The hub imports
    the generated web module; it does not grow a second copy. This is the answer
    ADR-0224 decision 9 and its amendment left open.

## Why not the alternatives

- **A specialist profile page (`/assistant/[key]`).** A page per type would be a
  second settings site the member has to learn, and its only unique content is
  the identity dialog the chat header already opens. The hub is an index; the
  thread is where a type lives.
- **A picker in the floating panel.** The panel is one conversation's chrome
  (ADR-0143, ADR-0224 decision 4). A picker there would make the corner a hub
  with two homes. The panel keeps the general assistant; «الفريق» is the door to
  the rest.
- **Per-thread identity.** Two chats with the same specialist would have two
  names and two faces, and the member would have to rename a colleague in every
  conversation. The type is the row.
- **Archive as a status on the participant.** `chat_participants.status` already
  carries consent and membership; archiving one member's view is not leaving the
  thread, and a status would hide the row from the other side too. A column on
  the conversation, read per member, is the right place only because an agent
  thread has one member; the RLS still decides who reads it.
- **Delete instead of archive.** ADR-0113 decision 5 is explicit that a message
  is tombstoned and never hard-deleted, and a report's evidence snapshot is
  built from the real rows. A thread delete would take messages, attachments and
  actions with it and would need its own decision; this program gives a full
  list an exit without inventing one.
- **One global cap on assistant threads.** The general assistant is the product's
  front door and must never be counted out of existence; specialists are the
  member's own shelf. A partial index plus a counted cap keeps both true.
- **A separate memory store per specialist.** The member's facts are the
  member's; splitting them by role makes the dentist forget the allergy the
  doctor recorded. A tag is for recall ranking, not isolation.

## Consequences

- One migration: `specialist_key`, `archived_at`, `turn_phase`/`turn_phase_since`
  on `chat_conversations`; `specialist_key` on `agent_memories`; the partial
  unique index on the general thread; the drop of the one-thread trigger; the
  live-thread cap trigger; the archived list read. No backfill: every existing
  agent thread is the general one and every existing conversation is live.
- `startAssistant` becomes `startAssistantThread(userId, specialistKey | null)`
  and writes a title from the catalogue name plus a counter («طبيب أسنان — 2»,
  80 characters, ASCII digits).
- The Chats tab's row model gains `specialistKey`, a projected name and mark,
  `scope`, `archivedAt` and `turnPhase` in the shared contract, and the Kotlin
  state mirrors it; the screen stays switched off until `check:visual` passes.
- The hub's row in `docs/mobile/screens.json` and its row in
  `docs/mobile/parity-plan.json` are rewritten in the same pull request that
  adds the route change, and `docs/mobile/parity-plan.md` is regenerated.
- `assistant_identities` already allows the row; no schema change there. The
  avatar route takes the key and scopes its previous-object removal by it, so
  replacing a specialist's face cannot delete the general assistant's.
- The identity block still carries the name, voice, tone and note; for a
  specialist it parameterises the pinned body (ADR-0232) and never overrides its
  scope.
- The release note is required: the app's list, its copy object and the sheet's
  door change.
- No public URL, nothing enters the sitemap or the feed, and the member's copy
  remains owner-only.

## Amendment (2026-12-10) — the catalogue is a build artifact

Decision 9's read is split (#2328). The catalogue is the same bytes for every
member and changes only on deploy, so it is now emitted at build time to
`/catalogue/specialists.<hash>.json` — a content-addressed URL served
`public, max-age=31536000, immutable`, with a small `/catalogue.json` pointer
that must be re-read. `GET /api/chats/specialists` answers only the member's
half: the registry ids that member has connected, `no-store` as the decision
says, which stays the same size however far the roster grows. It reads two
sources because a card has two doors — the marketplace's connections and the
coding plane's installation. An OAuth client grant is not one of them: it says
an external client is using our tools, and its client name is chosen by that
client, so reading it would answer a different question and could mark an app
connected by naming itself after one.

The hub reads the document once per tab (`frontend/state/specialist-catalogue-cache.ts`)
and merges the connections on each open, so a hub → thread → back paints from
memory. The client never builds the projection: the server does not serialise
103 KB per visit for a roster a member has already downloaded.
