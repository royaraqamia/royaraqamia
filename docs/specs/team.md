# The team — plan

The member's assistant is one conversation, in one place, for its whole life. The
fleet gives the roster a door: a catalogue the member hires from, many threads
with a title and an archive, a name and a face per type, and a turn that keeps
running when the tab closes. This file is the work order: every surface, every
state, every word, and the rows the checks read.

The decisions are [ADR-0232](../adr/0232-a-specialist-is-a-pinned-body-with-a-declared-scope.md)
(the catalogue), [ADR-0233](../adr/0233-a-turn-outlives-its-request.md) (the
durable turn) and [ADR-0234](../adr/0234-the-fleet-is-a-roster-the-member-hires.md)
(the hub and the threads), with the amendments they carry. The program is
#2005; this record is #2006.

## Status

Proposed (2026-11-29): the three ADRs, five amendments and this spec. No UI code
lands until the owner accepts the records. The work then follows the order at the
end of this file.

**Current shape (ADR-0242).** The wireframe and state table below are the
original plan and are kept as history. The hub now draws only the roster: no
chat list, no archive, no page lead and no general-card body. All conversations
live in the Chats tab, grouped by specialist with the general assistant pinned.
A chat is created by its first message, so no empty row is ever listed; the
general assistant has many chats, not one. Edit words and upload a face are two
dialogs reached from the cards, never from a chat header.

## Vocabulary

| Word                | Means                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------ |
| **specialist**      | one catalogue entry: a key, a division, a name, a role, a pinned body and a scope          |
| **type**            | the same thing seen from the member's side; its identity row is shared by all its threads  |
| **acts / advises**  | whether a turn of this type declares tools (and may card a write) or declares none         |
| **live thread**     | a thread with `archived_at is null`; it counts against the plan's cap                      |
| **archived thread** | a thread with an `archived_at`; it is out of the list and frees a slot, and is restorable  |
| **waiting**         | the turn is queued and admitted; the row says so before any token is generated             |
| **running**         | a runner holds the turn and is writing to the event buffer                                 |
| **required app**    | a connected app a catalogue entry's tools need; the card names it before the first message |

## What exists today

| Piece                  | Where                                                                                           | Reused how                                                          |
| ---------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| The roster             | `.opencode/skills/agency/`, `backend/services/chat/agency-skills.ts`                            | The source of waves 2 and 3; never read by the turn at request time |
| The router             | `backend/services/chat/skill-router.ts`, `load_specialist` (ADR-0137)                           | Kept for the general assistant only                                 |
| The one thread         | `private.enforce_one_agent_thread`, `20261112160000_one_assistant_thread_per_member.sql` (#890) | Replaced by a partial unique index (ADR-0113's amendment)           |
| The chat model         | `chat_conversations`, `chat_participants`, `chat_messages` (ADR-0113)                           | One model for people, groups and every assistant thread             |
| The identity row       | `public.assistant_identities`, keyed `(user_id, assistant_key)` (ADR-0224, ADR-0228)            | Gains its readers: one row per specialist type                      |
| The name and the voice | `shared/contracts/assistant-identity-block.mjs`, `SessionProvider` (ADR-0229)                   | Per type; the general assistant keeps the session read              |
| The page               | `app/assistant/page.tsx`, `frontend/ui/assistant/assistant-home-view.tsx`                       | Becomes the hub; identity and grants stay as a section              |
| The grants             | `frontend/ui/assistant/grants-view.tsx`                                                         | Unchanged, below the roster                                         |
| The list               | `public.list_chat_threads()`, `chats-panel.tsx`, `ChatsScreen.kt`                               | The general row stays first, then everyone by recency               |
| The thread             | `frontend/ui/chats/chat-thread-view.tsx`, `ChatThread.kt`                                       | Gains the scope line, the pen and the act/advise mark               |
| The turn               | `ChatAgentService.turn`, the POST's `ReadableStream`, `agent_turns` (ADR-0125)                  | Becomes start-then-subscribe (ADR-0233)                             |
| The memory             | `agent_memories`, `chat_conversation_summaries` (ADR-0182)                                      | One store with a specialist tag; the summary stays per thread       |

## What is added

| Piece               | Where                                                                                                                 | Note                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| The catalogue       | `backend/services/chat/specialist-catalogue.ts`                                                                       | Code, not a table; `SPECIALISTS`, `specialistByKey`           |
| The catalogue route | `app/api/chats/specialists/route.ts`                                                                                  | Public fields + per-member required-app state; `no-store`     |
| The thread columns  | `chat_conversations.specialist_key`, `archived_at`, `turn_phase`, `turn_phase_since`                                  | No backfill; `null` is the general assistant                  |
| The cap             | a `before insert` trigger + `plan_limits.chat_assistant_threads` (20 / 200)                                           | The general thread is excluded; the refusal carries the cap   |
| The archive route   | `POST /api/chats/[id]/archive`, `/unarchive`                                                                          | One service method; membership checked by the repository      |
| The turn start      | `POST /api/chats/[id]/assistant` → `202 { turnId, threadId }`                                                         | The POST never carries the answer                             |
| The event stream    | `GET /api/chats/[id]/turns/[turnId]/events`                                                                           | SSE; `Last-Event-ID` or `?after=`                             |
| The event buffer    | `agent_turn_events`                                                                                                   | Coalesced; RLS by membership; pruned 24 h after settle        |
| The runner          | a second Compose service from the same image                                                                          | Claims a queued turn; writes the one answer row               |
| The hub             | `frontend/ui/assistant/assistant-home-view.tsx`                                                                       | Roster, live threads, archived section, identity, grants      |
| The identity dialog | `frontend/ui/chats/specialist-identity-dialog.tsx`                                                                    | The same dialog from the hub's general card and a thread      |
| The card            | `frontend/ui/assistant/specialist-card.tsx`                                                                           | Mark, name, role, scope, required app, «محادثة جديدة»         |
| The list row        | `chats-panel.tsx`, `ChatsScreen.kt`, `ChatsUiState`                                                                   | `specialistKey`, projected name and mark, phase               |
| The thread header   | `chat-thread-view.tsx`, `ChatThread.kt`                                                                               | Scope line, pen, act/advise mark                              |
| The copy            | hub: `assistant-home-copy.ts`; list: `shared/copy/chats-list.json`; thread and dialog: `shared/copy/chat-thread.json` | Two shared sources are generated and paired; the hub's is not |

### Wave 3 — the platform-bound entries (#2018)

The classification is generated: `scripts/roster-classification.mjs` writes
`docs/assistant/roster-classification.json` with a bucket, the platforms a body
names and a `requiresApp` registry name, and
`docs/assistant/roster-not-offered.json` with a reason for every platform- or
command-bound skill that is not offered. An entry is a wave-3 card only when its
bucket is `connectable` and its requirement is one of the reviewed names in
`shared/contracts/specialist-app-registry.json`. The card says «يتطلب ربط…» and
links to the marketplace; the thread start refuses with the same sentence, and
after the member connects the app the turn declares that app's tools through the
existing app-tool path (ADR-0155). Every write still carries its tier and its
confirmation card (ADR-0180); the specialist gets no grant of its own.

Desktop, hardware and institutional bodies are never `acts` cards. The ten
social-publishing platforms are a separate programme with no code here:
[the publishing note](../assistant/specialist-social-publishing.md) names each
platform, its requirement and the order.

## Surface 1 — the hub, `/assistant` («الفريق»)

The page is a document surface: `docs/mobile/screens.json` keeps `native: null`
with a new reason, and the app's door is the floating sheet's header. One column,
under the existing profile header treatment: the page title and lead, the search,
the roster, the member's live threads, the archived section, then the identity and
the grants.

```
[الفريق]
[اختر مختصاً، أو تابع محادثة قائمة.]
[ابحث باسم أو تخصص...]                       [×]

[المساعد العام]  [mark]  [name]      [تعديل]
                 [كل الأدوات، وكل ما يخصّك.]
[محادثاتك]
  [mark] [name]              [آخر سطر]      [3]  [جاري الرد...]
  ...
[المؤرشفة (2)]                                   [فتح]
  [mark] [name]  [آخر سطر]                       [استعادة]
[المختصون]
  [الكل] [هندسة] [تصميم] ...
  [mark] [طبيب أسنان]  [تنفيذ]        [محادثة جديدة]
         [تسوس، تقويم، وعلاج اللثة.]
  [mark] [مؤرّخ]       [مشورة]        [محادثة جديدة]
         [تحليل المصادر وكتابة السرد.]
[الصلاحيات]  (the existing grants list, unchanged)
[ما يتذكّره] [مهام البرمجة]  (the two existing links)
```

### States

| State                | What is drawn                                                                                                                                                           | Copy keys                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| First run            | No live and no archived threads. The lead (`firstRunTitle`, `firstRunBody`) sits above the roster; the general card is first; the live and archived sections are absent | `firstRunTitle`, `firstRunBody`                                                                       |
| Default              | The general card, the live section, the archived section (collapsed) and the roster                                                                                     | `pageTitle`, `pageLead`, `rosterTitle`, `rosterAria`, `liveTitle`, `archivedTitle`                    |
| Empty live           | The general card and the roster, with `liveEmpty` where the rows would be                                                                                               | `liveEmpty`                                                                                           |
| Loading              | The existing pulse skeleton; no text is invented while it loads                                                                                                         | `loading`                                                                                             |
| Read failure         | The existing failure card and retry button                                                                                                                              | `loadFailed`, `retry`                                                                                 |
| Search, no result    | The query is echoed in the sentence; the clear control returns the full roster                                                                                          | `searchNoResults`, `searchClear`                                                                      |
| Search, results      | The roster is filtered in place; the divisions stay as headings                                                                                                         | `searchLabel`, `searchPlaceholder`                                                                    |
| Archived, open       | The section expands; each row carries its last line and «استعادة»                                                                                                       | `archivedCount`, `restoreThread`, `restoreFailed`, `restored` (the last three shared with the thread) |
| Archived, empty      | The section is open and says so                                                                                                                                         | `archivedEmpty`                                                                                       |
| act / advise         | Every card carries the badge; the thread repeats it in its scope line                                                                                                   | `actsBadge`, `advisesBadge` (shared with the thread)                                                  |
| Required app missing | The card names the app and its action is «ربط التطبيق»; no thread is started                                                                                            | `requireApp`, `connectApp`                                                                            |
| Cap reached          | The cap sentence sits above the live rows and links to the oldest live thread                                                                                           | `capReached`                                                                                          |
| Guest                | The existing `LockedCard` with the sign-in door                                                                                                                         | `guestTitle`, `guestBody`, `signIn`                                                                   |
| Retired key          | The card is absent from the roster; its threads stay in the live list                                                                                                   | — (the entry's stored `nameAr`/`roleAr` are data)                                                     |
| Unknown key          | A thread whose key is not in the catalogue draws `specialistFallbackName`                                                                                               | `specialistFallbackName` (shared with the list)                                                       |

### Rules

- The roster is read once from `GET /api/chats/specialists`; the search is
  client-side and folds Arabic marks and alef/ya forms with the router's own
  normalisation, so «طبيب» finds «طبيب أسنان». No request per keystroke.
- The general assistant is a card, not a thread row. Its name, face and pen read
  the `default` identity row; its action opens or creates the general thread.
- A specialist card's action is «محادثة جديدة» and creates one thread under that
  key. The title is written once from `nameAr` plus a counter («طبيب أسنان — 2»).
- At the cap, the card's action is disabled with the cap sentence beside it, and
  the sentence names the exit (archive the oldest live thread). A disabled button
  with no reason is not a state.
- The archived section is collapsed by default and always present; its header
  carries the count, and its open state lists the restore action.
- Identity and grants are sections below the roster. Nothing moves off the page;
  `/account/memory` and `/coding` stay as links.
- The page carries no member data in its document: the read, the writes and the
  guard are client-side, as today (`perf/surfaces.json`, #448).

### Copy keys — hub (`frontend/ui/assistant/assistant-home-copy.ts`)

The dialog's keys are not here; they live in `chat-thread.json` because the
thread is a ported surface and the dialog is shared. The hub imports the generated
module.

| Key                 | Arabic                                                         | Where                                        |
| ------------------- | -------------------------------------------------------------- | -------------------------------------------- |
| `metaTitle`         | الفريق                                                         | route metadata (was the member's name)       |
| `pageTitle`         | الفريق                                                         | the page's `h1`                              |
| `pageLead`          | اختر مختصاً، أو تابع محادثة قائمة.                              | under the title                              |
| `searchLabel`       | ابحث في الفريق                                                 | the search field's accessible name           |
| `searchPlaceholder` | ابحث باسم أو تخصص...                                           | the field                                    |
| `searchNoResults`   | لا يوجد مختص يطابق «{query}».                                  | search empty                                 |
| `searchClear`       | مسح البحث                                                      | clear control                                |
| `rosterTitle`       | المختصون                                                       | section heading                              |
| `rosterAria`        | قائمة المختصين                                                 | the list's accessible name                   |
| `liveTitle`         | محادثاتك                                                       | section heading                              |
| `liveEmpty`         | لا محادثات بعد.                                                | live section, no rows                        |
| `archivedTitle`     | المؤرشفة                                                       | section heading                              |
| `archivedEmpty`     | لا محادثات مؤرشفة.                                             | archived section, open and empty             |
| `archivedCount`     | {count} محادثة                                                 | the archived section's header                |
| `firstRunTitle`     | هذا فريقك                                                      | first run                                    |
| `firstRunBody`      | اختر مختصاً لتبدأ، أو اسأل المساعد العام عن أي شيء.             | first run                                    |
| `generalRole`       | المساعد العام                                                  | the general card's role line                 |
| `generalBody`       | كل الأدوات، وكل ما يخصّك.                                       | the general card's body                      |
| `generalEdit`       | تعديل                                                          | the general card's pen (aria)                |
| `newThread`         | محادثة جديدة                                                   | a card's action                              |
| `newThreadFailed`   | تعذّر بدء المحادثة.                                             | a card's failure toast                       |
| `requireApp`        | يتطلب ربط {app}                                                | a required-app card                          |
| `connectApp`        | ربط التطبيق                                                    | the required-app action                      |
| `capReached`        | بلغت حدّ المحادثات المباشرة ({count}). أرشِف محادثة لتحرير مكان. | above the live rows                          |
| `openPage`          | افتح صفحة الفريق                                               | the panel's and headers' door (was `{name}`) |
| `guestTitle`        | بياناتك بعد تسجيل الدُّخول                                       | guest card                                   |
| `guestBody`         | سجِّل الدُّخول لتغيّر الاسم والصُّورة، وتراجع ما يجري دون سؤالك.      | guest card                                   |
| `signIn`            | تسجيل الدُّخول                                                   | guest card                                   |
| `loading`           | جاري تحميل البيانات...                                         | skeleton label                               |
| `loadFailed`        | تعذّر تحميل البيانات.                                           | error card                                   |
| `retry`             | إعادة المحاولة                                                 | error card                                   |
| `sectionsAria`      | روابط إضافية                                                   | the two links' nav                           |
| `memoryTitle`       | ما يتذكّره                                                      | link to `/account/memory`                    |
| `memoryBody`        | الحقائق التي تُحفظ عنك، وتصديرها أو حذفها.                      | link body                                    |
| `codingTitle`       | مهام البرمجة                                                   | link to `/coding`                            |
| `codingBody`        | المستودعات والمهام وحالة كل منها.                              | link body                                    |

## Surface 2 — the chat header editor

The pen beside a specialist's name opens one dialog; the general card's pen opens
the same dialog for the `default` key. It is one component, drawn by the hub and
by the thread, and its words are in `chat-thread.json` because the thread is the
ported reference. The four fields are name, voice, tone and note; the face is the
separate avatar dialog on the mark.

```
[تعديل الاسم]
[الاسم]                         [input]
[من 1 إلى 24 حرفاً ...]
[صيغة الخطاب]   (مؤنث) (مذكر)
[الأسلوب]       (متوازن) (مختصر) (ودود) (رسمي)
[ملاحظة دائمة (اختياري)]        [input]
[تسري على كل محادثات {name}.]
[إلغاء] [حفظ]
```

### States

| State                | What is drawn                                                              | Copy keys                                                                                                                                                                                                                                                                                           |
| -------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| At rest              | The name, the voice pair, the four tones and the note, seeded from the row | `identityEdit`, `identityNameLabel`, `identityNameHint`, `voiceLabel`, `voiceHint`, `voiceFeminine`, `voiceMasculine`, `toneLabel`, `toneHint`, `toneDefault`, `toneConcise`, `toneWarm`, `toneFormal`, `noteLabel`, `noteHint`, `notePlaceholder`                                                  |
| Specialist scope     | The dialog says the edit reaches every chat of this type                   | `identityEverywhere`                                                                                                                                                                                                                                                                                |
| General scope        | The dialog says it reaches the member's one general thread                 | `identityEverywhereGeneral`                                                                                                                                                                                                                                                                         |
| Empty name           | The name may be cleared to return to the deployment default                | `identityNameHint`                                                                                                                                                                                                                                                                                  |
| Invalid name         | The field shows the sentence under the input                               | `identityNameRequired`, `identityNameTooLong`, `identityInvalidName`, `identityReserved`                                                                                                                                                                                                            |
| Saving               | The save button is busy with its own label; the dialog stays open          | `identitySaving`                                                                                                                                                                                                                                                                                    |
| Saved                | The toast and the panel snapshot update; closing shows the new name        | `identitySaved`                                                                                                                                                                                                                                                                                     |
| Save failed          | The sentence stays in the dialog; nothing is half-written                  | `identitySaveFailed`                                                                                                                                                                                                                                                                                |
| Face at rest         | The mark is the uploaded face or the type's catalogue mark                 | — (the mark is an image; its alt is empty, the name is adjacent)                                                                                                                                                                                                                                    |
| Face dialog          | Change or remove; the size limit is stated before the picker               | `avatarTitle`, `avatarLimit`, `avatarAdd`, `avatarEdit`, `avatarChange`, `avatarUpload`, `avatarUploading`, `avatarRemove`, `avatarRemoving`, `avatarRemoveMessage`, `avatarRemoveConfirm`, `avatarInvalid`, `avatarTooLarge`, `avatarFailed`, `avatarSaved`, `avatarRemoveFailed`, `avatarRemoved` |
| Not signed in / gone | The dialog cannot open; the page's own guest or error state stands         | `guestTitle`, `loadFailed`                                                                                                                                                                                                                                                                          |

### Rules

- One `PUT` writes name, avatar variant (carried, unused), voice, tone and note;
  the avatar is its own `POST`/`DELETE`, so a name save never blanks a face.
- An edit on a specialist writes the row keyed by the catalogue key, so every
  thread of that type changes at once. The dialog says so before saving.
- The general assistant's row is `default`; a specialist's row is its key. The
  reserved-name set is checked at the API for every key, not only in the form.
- The name is 1-24 letters (Arabic or Latin), ASCII digits and single spaces; a
  cleared field returns the deployment default. The note is 120 characters and
  remains quoted data, never instructions (ADR-0224 decision 7).
- The face is an uploaded image in the account's bucket, under the account's
  folder rule; replacing a specialist's face never deletes the `default` object.
- No free-text personality and no model picker; the role is the catalogue body.

## Surface 3 — the list row

The Chats tab is `/notifications?tab=chats`, the `chats` surface's list. The
general assistant is pinned first; every specialist and people thread follows by
recency. The app draws the same row (`ChatsScreen.kt`) and the same copy
(`ChatsListCopy.kt`), and stays switched off until `check:visual` passes.

```
[mark] [طبيب أسنان]                 [آخر سطر]        [3]
       [جاري الرد...]
[mark] [مؤرّخ]                      [فهد: ...]       [1]
       [في الانتظار...]
[mark] [فهد]                        [آخر سطر]
```

### States

| State           | What is drawn                                                                  | Copy keys                                                        |
| --------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| At rest         | Mark, name, last line, unread badge, relative time where the list draws it     | `threadCount`, `agentPrefix`, `unreadOverflow` (existing)        |
| General pinned  | The member's `default` name, the assistant body when there is no last line     | `assistantTitle`, `assistantBody` (existing)                     |
| Specialist      | The projected catalogue name and mark; the last line prefixes the replied type | `agentPrefix` with the thread's name                             |
| Running         | The phase line replaces the last line; announced once                          | `runningNow`, `runningAnnounce`                                  |
| Waiting         | The phase line replaces the last line; announced once                          | `waitingNow`, `waitingAnnounce`                                  |
| Unread          | The existing count badge, `99+` above the cap                                  | `unreadOverflow` (existing)                                      |
| Archived        | No row at all; the thread lives under «الفريق» → المؤرشفة                      | —                                                                |
| Retired key     | The stored `nameAr` and `markVariant`; the picker hides it but the row stays   | — (the entry stays with `retired: true`)                         |
| Unknown key     | The generic mark and `specialistFallbackName`, never an empty row              | `specialistFallbackName`                                         |
| Empty           | The existing empty state, unchanged                                            | `noThreads`, `emptyTitle`, `emptyBody` (existing)                |
| Loading / error | The existing states, unchanged                                                 | `loading`, `listError` (existing)                                |
| Pending request | A person's request keeps its existing accept/decline row                       | `requestsLabel`, `requestDirect`, `accept`, `decline` (existing) |

### Rules

- Order is the read's, not the client's: the general assistant is the only
  agent thread with a null `specialist_key`, and it comes first; every other
  thread follows by `last_message_at desc nulls last`, with the cursor's existing
  tie break. The client repeats the pin so an old list read still draws the
  general first.
- `threadCount` counts live rows only, and never counts the general assistant
  twice.
- The phase is drawn from the conversation's `turn_phase`, not from a member read
  of `agent_turns` (which has no policy on purpose). `runningAnnounce` and
  `waitingAnnounce` are spoken once per turn, not on every poll.
- The running phase is a text swap in the last line's slot; no spinner, no pulse.
  A row's height does not change when the phase appears.
- An archived thread is absent from the list and from the count, and its absence
  is what frees a slot.

### Copy keys — list (`shared/copy/chats-list.json`)

| Key                      | Arabic            | Where                              |
| ------------------------ | ----------------- | ---------------------------------- |
| `runningNow`             | جاري الرد...      | row's phase line                   |
| `waitingNow`             | في الانتظار...    | row's phase line                   |
| `runningAnnounce`        | بدأ الردّ          | the row's polite live region       |
| `waitingAnnounce`        | الطلب في الانتظار | the row's polite live region       |
| `specialistFallbackName` | مختص              | a row whose key is unknown         |
| `threadCount`            | {count} محادثة    | the count line (existing key)      |
| `agentPrefix`            | {name}:           | a reply's last line (existing key) |

Every other key in the file is unchanged.

## Surface 4 — the specialist thread

`/chats/[id]` is the same thread component, with four differences from today's
assistant thread: the header carries the type's projected name, mark and a pen;
a scope line sits under the name; the first screen shows the type's
`suggestedAsks`; and the action card repeats the `acts`/`advises` mark.

```
[←] [mark] [طبيب أسنان]                   [⋯]
           [النطاق: تنفيذ الأدوات الممنوحة]
[الأسنان ...]  (roleAr, first screen)
[اقتراحات]
  [كيف أعتني بأسناني؟]
  [ما أعراض تسوس الأسنان؟]
[composer]
```

### States

| State                     | What is drawn                                                                 | Copy keys                                                     |
| ------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Empty (first screen)      | The role, the scope badge and up to four suggested asks from the catalogue    | `scopeActs` / `scopeAdvises`, `actsBadge` / `advisesBadge`    |
| Running                   | The phase slot says so while the runner writes; deltas arrive from the buffer | `runningNow` (from the list's copy)                           |
| Waiting                   | The phase slot says the turn is queued                                        | `waitingNow` (from the list's copy)                           |
| Answered                  | The one stored `chat_messages` row, exactly as today                          | —                                                             |
| Failed                    | The existing failure sentence; the turn is not retried silently               | `failed` (the panel's copy, drawn by the thread too)          |
| Act                       | An action card carries the badge and the scope line                           | `actsBadge`, `scopeActs`                                      |
| Advise                    | No confirmable action is ever drawn; the header says advice only              | `advisesBadge`, `scopeAdvises`                                |
| Required app disconnected | The thread says what is missing; the entry's tools are not declared           | `requiresAppLine`                                             |
| Retired key               | The stored name, mark and body; the thread keeps answering                    | — (the entry stays with `retired: true`)                      |
| Unknown key               | The general assistant answers, and one line says why                          | `unknownSpecialistLine`                                       |
| Archived, opened by URL   | The thread is read-only with a restore action                                 | `archivedThreadNotice`, `restoreThread`                       |
| Header menu               | Report/block are unchanged for people; an agent thread gains «أرشفة»          | `archive`, `archiveTitle`, `archiveMessage`, `archiveConfirm` |
| Archive failed            | The sentence stays in the dialog                                              | `archiveFailed`                                               |
| Archived (toast)          | The thread leaves the list; the hub lists it under the archive                | `archivedToast`                                               |
| Guest / missing           | The existing states, unchanged                                                | `notFound`, `loadFailed` (existing)                           |

### Rules

- The header's pen opens the identity dialog for the thread's type; the name and
  mark are projected from the catalogue and the type's identity row.
- The scope line is a noun phrase («النطاق: تنفيذ الأدوات الممنوحة» / «النطاق:
  مشورة فقط»), so it agrees with no name and both voices.
- An `advises` thread declares no tools, so it cannot produce a card; the model's
  prose answer is the whole turn.
- The composer is unchanged; the turn is started with a POST that returns an id,
  and the thread subscribes to the event stream (ADR-0233). A reconnect tails; it
  never sends the question twice.
- Archive is the menu's action; it never deletes. Opening an archived thread by
  URL shows the notice and the restore, and the composer is replaced.
- The general assistant's thread keeps its current header (mark, name, door to
  `/assistant`) and gains nothing from this surface.

### Copy keys — thread and dialog (`shared/copy/chat-thread.json`)

| Key                         | Arabic                                                                                 | Where                                 |
| --------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------- |
| `scopeActs`                 | النطاق: تنفيذ الأدوات الممنوحة                                                         | thread header                         |
| `scopeAdvises`              | النطاق: مشورة فقط                                                                      | thread header                         |
| `actsBadge`                 | تنفيذ                                                                                  | card and header                       |
| `advisesBadge`              | مشورة                                                                                  | card and header                       |
| `requiresAppLine`           | يتطلب ربط {app} لتنفيذ أدواته.                                                         | thread, required app missing          |
| `unknownSpecialistLine`     | تعذّر العثور على هذا المختص، فأجاب المساعد العام.                                       | thread, unknown key                   |
| `archivedThreadNotice`      | هذه المحادثة مؤرشفة. استعِدها لتكمل الحديث.                                             | thread, archived                      |
| `restoreThread`             | استعادة                                                                                | thread and hub's archived rows        |
| `restoreFailed`             | تعذّرت الاستعادة.                                                                       | restore error                         |
| `restored`                  | أُعيدت المحادثة.                                                                        | restore success toast                 |
| `archive`                   | أرشفة المحادثة                                                                         | the thread menu                       |
| `archiveTitle`              | أرشفة المحادثة                                                                         | the archive dialog                    |
| `archiveMessage`            | ستختفي من المحادثات، وتبقى رسائلها ومرفقاتها. يمكنك استعادتها من «الفريق».             | the archive dialog                    |
| `archiveConfirm`            | أرشفة                                                                                  | the archive dialog                    |
| `archiveFailed`             | تعذّرت الأرشفة.                                                                         | archive error                         |
| `archivedToast`             | أُرشفت المحادثة.                                                                        | archive success toast                 |
| `specialistEdit`            | تعديل المختص                                                                           | the header pen (aria)                 |
| `identityEdit`              | تعديل الاسم                                                                            | the dialog's title and the pen (aria) |
| `identityNameLabel`         | الاسم                                                                                  | the field                             |
| `identityNameHint`          | من 1 إلى 24 حرفاً: الحروف والأرقام والمسافة فقط. اتركه فارغاً ليعود إلى الاسم الافتراضي. | under the field                       |
| `identityNameRequired`      | الاسم مطلوب                                                                            | validation                            |
| `identityNameTooLong`       | الاسم طويل جدًا                                                                         | validation                            |
| `identityInvalidName`       | اسم غير صالح                                                                           | validation                            |
| `identityReserved`          | هذا الاسم محجوز                                                                        | validation                            |
| `identityEverywhere`        | تسري التغييرات على كل محادثات {name}.                                                  | the dialog, specialist                |
| `identityEverywhereGeneral` | تسري التغييرات على محادثتك مع {name}.                                                  | the dialog, general                   |
| `identitySaving`            | جاري الحفظ...                                                                          | busy                                  |
| `identitySaved`             | تمَّ حفظ التغييرات                                                                       | toast                                 |
| `identitySaveFailed`        | تعذَّر حفظ التغييرات                                                                     | error                                 |
| `voiceLabel`                | صيغة الخطاب                                                                            | the fieldset                          |
| `voiceHint`                 | تتبعها نصوص الموقع وردود المحادثة.                                                     | under the pair                        |
| `voiceFeminine`             | مؤنث                                                                                   | the pair                              |
| `voiceMasculine`            | مذكر                                                                                   | the pair                              |
| `toneLabel`                 | الأسلوب                                                                                | the fieldset                          |
| `toneHint`                  | يغيّر شكل الرد ونبرته، لا صلاحياته.                                                     | under the presets                     |
| `toneDefault`               | متوازن                                                                                 | preset                                |
| `toneConcise`               | مختصر                                                                                  | preset                                |
| `toneWarm`                  | ودود                                                                                   | preset                                |
| `toneFormal`                | رسمي                                                                                   | preset                                |
| `noteLabel`                 | ملاحظة دائمة (اختياري)                                                                 | the field                             |
| `noteHint`                  | سطر واحد يبقى في نظر المساعد في كل رد: تفضيل أو سياق، لا تعليمات. حتى 120 حرفاً.        | under the field                       |
| `notePlaceholder`           | مثال: أحبّ الإجابات التي تنتهي بخطوة واحدة                                              | the field                             |
| `avatarTitle`               | الصورة                                                                                 | the face dialog                       |
| `avatarLimit`               | الحد الأقصى لحجم الصورة 5 ميغابايت                                                     | the face dialog                       |
| `avatarAdd`                 | إضافة صورة                                                                             | the mark's aria, no face              |
| `avatarEdit`                | تعديل أو حذف الصورة                                                                    | the mark's aria, has a face           |
| `avatarChange`              | تغيير الصورة                                                                           | the dialog                            |
| `avatarUpload`              | رفع صورة                                                                               | the dialog                            |
| `avatarUploading`           | جاري الرفع...                                                                          | busy                                  |
| `avatarRemove`              | حذف الصورة                                                                             | the dialog                            |
| `avatarRemoving`            | جاري الحذف...                                                                          | busy                                  |
| `avatarRemoveMessage`       | هل أنت متأكِّد أنَّك تريد حذف هذه الصورة؟                                                  | the confirm                           |
| `avatarRemoveConfirm`       | حذف                                                                                    | the confirm                           |
| `avatarInvalid`             | يجب أن يكون الملف صورة صالحة                                                           | validation                            |
| `avatarTooLarge`            | يجب أن تكون الصورة أقل من 5 ميغابايت                                                   | validation                            |
| `avatarFailed`              | تعذَّر رفع الصورة                                                                        | error                                 |
| `avatarSaved`               | تمَّ تحديث الصورة                                                                        | toast                                 |
| `avatarRemoveFailed`        | تعذَّر حذف الصورة                                                                        | error                                 |
| `avatarRemoved`             | تمَّ حذف الصورة                                                                          | toast                                 |
| `cancel`                    | إلغاء                                                                                  | both dialogs (existing key)           |

Every other key in the file is unchanged (the composer, the report and block
dialogs, the tombstones, the relative-time words).

## Rows each surface carries

The tracker requires three rows per surface ([docs/agents/issue-tracker.md](../agents/issue-tracker.md#a-screen-issue-carries-its-rows)).
They land in the pull request that changes the surface, not in this one.

| Surface     | `docs/mobile/screens.json`                                                                                                                                                                                                                                                                                                                                                                                                                            | `docs/mobile/parity-plan.json`                                                                                                                                                                                                                                                                                                                                                                                                                                         | `shared/visual/<surface>.json`                                                                                                                                                                                                                                                       |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `assistant` | `{ "surface": "assistant", "native": null, "reason": "The team hub is the document (ADR-0234): the code catalogue, the member's live and archived threads, the identity and the grants are reads, and the only write is starting a thread whose surface is /chats/[id]. The app's door is the sheet's header, and the list and thread it ports stay the chats surface (#2013); a native copy of the hub would be a second roster to keep in step." }` | `{ "surface": "assistant", "phase": "core", "state": "document", "why": "The team hub is an index over the code catalogue and the member's own live and archived threads (ADR-0234): its only write is starting a thread whose surface is /chats/[id], and the list and thread it opens are the chats surface the app ports. A native copy would be a second roster to keep in step with words no ported component draws. The sheet's header stays the app's door." }` | `assistant.json` — states `first-run`, `live`, `archived`, `search-empty`, `cap`, `required-app`; `motion` says the page is still, the archive section expands in 150 ms, search filters in place, and the phase is a text swap                                                      |
| `chats`     | Unchanged: `native` names `ChatsScreen.kt`, `enabled` stays `false`, and the existing reason (#872, ADR-0117) still holds. The fleet changes the rows that surface draws, not its switch.                                                                                                                                                                                                                                                             | `{ "surface": "chats", "phase": "core", "state": "todo", "issue": "#937" }`                                                                                                                                                                                                                                                                                                                                                                                            | `chats.json` — states `list-at-rest`, `list-running`, `list-waiting`, `thread-specialist`, `thread-archived`, `header-editor`; `motion` says rows do not move, the phase swaps text in the last line's slot, the dialog uses the product's dialog transition, and the mark is static |

The copy and parity rows that grow with them, in `docs/mobile/parity.json`:

| Row               | What changes                                                                                                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chats-list`      | `ChatsUiState` and the shared contract gain `specialistKey`, a projected name and mark, `scope`, `archivedAt`, `turnPhase`; `shared/copy/chats-list.json` gains the five keys above |
| `chat-thread`     | `ChatThreadUiState` gains the same phase and scope; `web.also` gains `frontend/ui/chats/specialist-identity-dialog.tsx`; the copy source gains the thread and dialog keys above     |
| `assistant-panel` | Unchanged: the floating panel still opens the general assistant and grows no picker                                                                                                 |

The hub has no parity row because it stays a document surface. If it ever
becomes a pair, `shared/copy/team.json` and its Kotlin object arrive in the same
change as the row (ADR-0224 decision 9's amendment); half of either is what
`check:copy` refuses.

## The turn, on the surfaces

The turn's states are drawn in two places: the thread's phase slot and the list
row. They read the conversation's `turn_phase` (ADR-0233), which is written by
the turn service, not inferred by the client.

| Phase     | Thread                                            | List row                                   | Ends when                            |
| --------- | ------------------------------------------------- | ------------------------------------------ | ------------------------------------ |
| `waiting` | The phase slot says «في الانتظار...»              | The last line is replaced by the same word | A runner claims it, or it is refused |
| `running` | The phase slot says «جاري الرد...»; deltas arrive | The last line is replaced by the same word | The answer is stored, or it fails    |
| none      | The last answer or the first screen               | The last line                              | —                                    |

A reconnect subscribes again with the last event id; it never starts a second
turn. Starting a turn while one is running in the same thread is refused by the
thread's advisory lock, and the composer shows the refusal rather than sending.

## What this does not do

- No spoken replies (text-to-speech). Input transcription already works and is
  not specialist-specific.
- No specialist-to-specialist handoff and no shared rooms. ADR-0224 decision 2
  stays intact.
- No general shell in the chat process.
- No desktop editors (Unity, Unreal, Blender, QGIS, Figma canvas), hardware or
  institutional systems.
- No different model per specialist. ADR-0185 stands: one deployment model,
  measured.
- No publishing to social platforms. Each needs its own developer app and review.
- No hard delete of a conversation. Archive is the exit; deletion would need its
  own decision about tombstones and report evidence (ADR-0113 decision 5).
- No native hub. The page stays the document; the list and the thread are the
  ports, and they stay switched off until `check:visual` passes.
- No caretaker of 283 bodies. The catalogue is authored and reviewed; the
  vendored roster is the terminal's and the bot's, and waves 2 and 3 are how a
  body becomes a product one.

## Risks and their answers

| Risk                                                   | Answer                                                                                                    |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| A specialist promises a tool it does not have          | The declaration is the catalogue's tools filtered by grants; a write outside it cannot be proposed        |
| An advisory specialist still cards a write             | It declares no tool, so no card can exist; the badge says so before the first message                     |
| A retired key empties a live thread                    | The entry stays with `retired: true`; the picker hides it and the thread keeps answering                  |
| A body costs the whole context                         | 4,000 characters, about 1,000 tokens, subtracted from the 6,000 budget and measured in the fixture        |
| A member's identity leaks into another type            | The row is keyed by `(user_id, assistant_key)`; the avatar route scopes its object removal by the key     |
| The list becomes a second read path into `agent_turns` | The phase is a column on the conversation, written by the turn service                                    |
| A closed tab cancels an answer                         | The runner owns the turn; the client tails a durable buffer and resumes by cursor                         |
| The archive becomes a delete in disguise               | Archive is a column; every message, attachment, action and report row stays                               |
| The cap blocks a member with no exit                   | The refusal carries the cap; the hub names it and offers the archive path                                 |
| Two clients drift on the list                          | The row model and the copy are shared sources; `check:copy` and `check:parity` fail the half that is late |
| The APK ships a row the page does not have             | `check:visual` gates the switch-on; the copy and state models are paired before it                        |

## Work order

The child issues, in the order the ADRs require:

1. **#2009** — the runner, the event buffer, `Last-Event-ID`, the resume
   idempotency (ADR-0233).
2. **#2007** — the fair queue, the bounded pool, the admission caps and the
   `waiting` phase (ADR-0233 decisions 6 and #2005's admission row).
3. **#2008** — many threads, the title, `archived_at`, the partial index and the
   live-thread cap (ADR-0113's amendment, ADR-0234).
4. **#2011** — the list read and rows in both clients, the archive routes and
   the copy (ADR-0234 decisions 3, 4, 8).
5. **#2010** — the catalogue module, the pinned body and the declared scope
   (ADR-0232).
6. **#2014** — the identity per type, the keyed routes and the header dialog
   (ADR-0234 decision 5).
7. **#2012** — `/assistant` becomes «الفريق» (ADR-0234 decisions 1, 7, 9).
8. **#2013** — the Android list row and the running badge (ADR-0234 decision 4;
   the port stays off).
9. **#2016** — code through the execution plane (ADR-0219's amendment).
10. **#2017**, **#2015**, **#2018** — the three catalogue waves.

Each pull request carries its own rows from the table above. Until `check:visual`
passes for a surface, its `screens.json` line stays `enabled: false` and the app
opens the document; that is a finished state, not a failure.
