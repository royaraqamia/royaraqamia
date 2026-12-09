# Matchmaking — plan

The app already holds a profile, a follow graph, public writing and a
conversation with the assistant. This plan turns that material into suggestions
of people a member may want to know — for friendship, marriage, work or a
business partnership — without adding a second profile and without putting an
intent control in the interface.

Two rules shape everything below. **The member fills one social profile and
never sees a matchmaking form.** **An intent is a fact learned in conversation
and confirmed once, not a field on the profile.** The assistant derives the
intent, states it in one line, and records the pool membership only after the
member agrees.

The decisions are [ADR-0256](../adr/0256-the-matcher-is-one-purpose-bound-read.md)
(the matcher is one purpose-bound read, not the assistant),
[ADR-0257](../adr/0257-the-profile-is-one-page-and-an-intent-is-a-confirmed-pool.md)
(one profile, confirmed pools) and
[ADR-0258](../adr/0258-match-signals-are-derived-never-transcripts.md)
(derived signals, never transcripts). This file is the work order: schema,
surfaces, states, policy table, gates and phasing.

## Status

Proposed (2026-12-09). No code lands until the owner accepts these records. The
phasing at the end is the order the work then follows.

## Vocabulary

| Word                | Means                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| **profile**         | `public.match_profiles`: the member's own fields, one row, one page                              |
| **intent**          | one of `friendship`, `marriage`, `employment`, `business` — never a profile column               |
| **pool**            | `public.match_pools`: a member's confirmed availability for one intent                           |
| **signal**          | a derived match attribute, stored apart from the profile and visible to its owner                |
| **card**            | what one member sees of another before contact: the profile, minus the fields the intent forbids |
| **request**         | one member's expression of interest in another, and the other's accept or decline                |
| **matcher**         | the one service-role read that crosses members, and the only code allowed to do it               |
| **protected field** | gender, religion and marital status — used by marriage, never by employment or business          |

## What exists today

| Piece                          | Where                                                                   | Reused how                                                                      |
| ------------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| The account row                | `public.users`, `backend/repositories/users/user-profile-repository.ts` | The profile page's basics stay here; matchmaking fields go to a new table       |
| The public profile             | `app/u/[username]/page.tsx`, `frontend/ui/shared/profile-header.tsx`    | Draws the extended profile for signed-in members; basics stay the crawl surface |
| The profile editor             | `frontend/ui/account/profile-editor.tsx`, `profile-card-copy.ts`        | Gains the field sections and the one consent line                               |
| The presence wording           | `public.users.gender` (ADR-0249)                                        | Unchanged; the matchmaking gender is a separate column                          |
| The assistant turn             | `backend/services/chat/chat-agent-service.ts`, `turn-identity.ts`       | Gains the intent inference and the one confirmation line                        |
| The specialist catalogue       | `backend/services/chat/specialist-catalogue.ts` (ADR-0232)              | Gains one entry, `wasit`                                                        |
| The tool registry              | `backend/services/tools/registry.ts` (ADR-0183)                         | Gains the matcher's read tool and the interest write                            |
| Vectors and nearest neighbours | `agent_memory_embeddings_1024` (ADR-0185)                               | The pattern is copied, not the table: signals are their own generation          |
| Batch execution                | `agent_tasks`, `agent-task-runner-service.ts` (ADR-0032)                | Hosts the nightly signal rebuild                                                |
| Blocks and reports             | `public.blocks`, `chat-reports-admin-service.ts`                        | The matcher excludes both directions; a report is a human path                  |
| Memory controls                | the account memory page (ADR-0182)                                      | The derived-signal page is its sibling, not a second store                      |

## What is added

### Schema

```sql
-- One row per member, all optional except the basics. Owner-only RLS.
create table public.match_profiles (
  user_id          uuid primary key references auth.users (id) on delete cascade,
  country          text,
  city             text,
  languages        text[] not null default '{}',
  birth_date       date,                       -- required before any pool; age is displayed, never the date
  gender           text check (gender in ('male', 'female')),
  marital_status   text check (marital_status in ('single', 'married', 'divorced', 'widowed')),
  children         text check (children in ('none', 'yes')),
  practice         text check (practice in ('practicing', 'moderate', 'not_practicing')),
  education        text,
  occupation       text,
  industry         text,
  skills           text[] not null default '{}',
  experience_years integer check (experience_years between 0 and 70),
  availability     text,
  interests        text[] not null default '{}',
  consent_version  integer,                    -- null until the member accepts the line
  consented_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- Confirmed availability. No row exists before the chat confirmation.
create table public.match_pools (
  user_id      uuid not null references auth.users (id) on delete cascade,
  intent       text not null check (intent in ('friendship', 'marriage', 'employment', 'business')),
  state        text not null default 'active' check (state in ('active', 'paused', 'revoked')),
  source       text not null default 'chat' check (source in ('chat')),
  confirmed_at timestamptz not null default now(),
  paused_at    timestamptz,
  primary key (user_id, intent)
);

-- Derived match attributes, one row per member. Owner-readable, service-written.
create table public.match_signals (
  user_id           uuid primary key references auth.users (id) on delete cascade,
  values            text[] not null default '{}',
  lifestyle         text[] not null default '{}',
  communication     text[] not null default '{}',
  interests         text[] not null default '{}',
  dealbreakers      text[] not null default '{}',
  about_me_summary  text check (char_length(about_me_summary) <= 400),
  generated_at      timestamptz,
  model             text,
  consent_version   integer,
  stale             boolean not null default true
);

-- Its own vector generation: the memory table never holds a match signal.
create table public.match_signal_embeddings_1024 (
  user_id          uuid primary key references auth.users (id) on delete cascade,
  embedding        extensions.vector(1024) not null,
  source_updated_at timestamptz not null
);

create table public.match_requests (
  id           uuid primary key default gen_random_uuid(),
  asker_id     uuid not null references auth.users (id) on delete cascade,
  candidate_id uuid not null references auth.users (id) on delete cascade,
  intent       text not null,
  status       text not null default 'pending'
               check (status in ('pending', 'accepted', 'declined', 'withdrawn', 'expired')),
  created_at   timestamptz not null default now(),
  responded_at timestamptz,
  check (asker_id <> candidate_id)
);

create unique index match_requests_one_open_per_pair
  on public.match_requests (asker_id, candidate_id, intent)
  where status = 'pending';
```

`public.users.gender` keeps its meaning (the presence wording, ADR-0249) and is
never read by the matcher. The matchmaking gender is `match_profiles.gender`,
`male` or `female`, and it is required only for a marriage pool.

### RLS

- `match_profiles`: the owner selects, inserts, updates and deletes their own
  row. **No member selects another member's row.** A signed-in member sees
  another profile only through the server projection behind
  `app/u/[username]`, which drops `birth_date`, `consent_version` and
  `consented_at`.
- `match_pools`: the owner selects and may set `paused`/`revoked` on their own
  rows. No insert policy: a pool row is written by the service after the
  confirmation line, never by a client.
- `match_signals`: the owner selects their own row (the "what the assistant
  knows" page). No insert or update policy: only the derivation job writes it.
- `match_requests`: each party selects the rows where they are `asker_id` or
  `candidate_id`. Writes go through the service, so a request cannot be forged.
- `match_signal_embeddings_1024`: no member policy at all; service role only.

### Services

| Module                                       | Responsibility                                                                            |
| -------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `backend/services/match/profile-service.ts`  | Read and write the member's own profile, validate, stamp consent                          |
| `backend/services/match/intent-policy.ts`    | The four policies as code: filters, protected fields, age bands                           |
| `backend/services/match/matcher.ts`          | The one cross-member read: hard filters in SQL, then vector rank, then a fixed projection |
| `backend/services/match/signal-service.ts`   | Derive, store, mark stale and regenerate the member's signals                             |
| `backend/services/match/request-service.ts`  | Create, accept, decline, withdraw, expire                                                 |
| `backend/services/match/specialist-tools.ts` | `find_matches`, `explain_match`, `express_interest`                                       |

The intent policies are code, not a table, for the same reason the specialist
catalogue is (ADR-0232): the words and rules that reach the model are reviewed
in a pull request, and a policy cannot be edited in production.

### The specialist

One catalogue entry, `wasit` / «الوسيط», division `specialized`, scope `acts`:

- `find_matches` — tier 0, read. Args: `intent`, optional structured filters.
  Returns at most three cards; never a row.
- `explain_match` — tier 0, read. Returns the reasons for one candidate, from
  structured fields only.
- `express_interest` — tier 2, write. Proposes a request; the member confirms
  the card like any other write.

The specialist never gets a general query tool, an id argument or a handle it
can look up. `find_matches` takes the intent, not a member.

## The profile

One page, grouped, every field optional except `name`, `username` and
`birth_date`. It is the account's existing profile card with more sections, not
a second screen.

| Group     | Fields                                                            | Notes                                        |
| --------- | ----------------------------------------------------------------- | -------------------------------------------- |
| Basics    | name, username, avatar, bio                                       | Existing columns; the crawl surface          |
| Place     | country, city, languages                                          | City is coarse; no address is ever collected |
| About you | birth date, gender, marital status, children, practice            | Sensitive; empty until filled                |
| Work      | education, occupation, industry, skills, experience, availability | The employment and business material         |
| Interests | interests                                                         | The friendship material                      |

Display rules:

- **Age, never the date.** `birth_date` exists for the 18+ gate and the age
  band; the API and the card return `age`.
- **Members-only.** `app/u/[username]` still server-renders name, avatar, bio
  and the follow controls for the crawler; the extended profile renders for a
  signed-in member only and is not part of the indexable HTML. The rest of the
  page carries `noindex` for the fields it does not render.
- **Sensitive fields are optional.** "Public" means visible to members once the
  member fills them, not compulsory disclosure.
- **One consent line**, at the end of the section: «تستخدم هذه البيانات
  لاقتراح أشخاص متوافقين معك، بما فيها ما يستنتجه مساعدك من محادثاتك. لا
  يراها إلا الأعضاء، ويمكنك تعديلها أو حذفها في أي وقت.» Saving the section is
  the consent; `consent_version` and `consented_at` record it.

## The flow

1. The member fills the profile as they would any social profile. Nothing about
   matchmaking is asked.
2. In a conversation, the assistant recognises an intent ("أبحث عن شريك حياة"،
   "أبحث عن عمل"، "أريد أصدقاء في مدينتي").
3. It states the pool once and asks: «أفهم أنك منفتح على التعارف بغرض الزواج.
   أضيفك إلى هذه القائمة؟ يمكنك إيقافها في أي وقت.» A yes writes the pool row.
4. The matcher may now return that member as a candidate for that intent, and
   may suggest candidates to them.
5. A suggestion is a card. Interest → the other side sees «شخص مهتم» with the
   same card and accepts or declines.
6. Acceptance opens a thread. A decline is silent and permanent for that pair
   and intent.

A member can pause or revoke a pool from the same thread («أوقف اقتراحات
الزواج») or from account settings. Revoking deletes nothing from the profile.

## The matcher

```
hard filters (SQL)
  candidate pool active for intent
  candidate consented, 18+, not hidden
  neither side blocked the other
  no open request, no prior decline for this pair and intent
  intent policy filters
      marriage:   gender preference, age band, marital status, practice (optional)
      friendship: country/city and language when the member set them
      employment: skills, industry, experience — never gender, religion, marital status
      business:   industry, stage, role sought — never gender, religion, marital status
rank (pgvector)
  cosine over match_signal_embeddings_1024, plus structured boosts
re-rank (paid)
  the top 20, with reasons drawn from the structured fields only
project
  a fixed card: name, age, city, photo, bio, the fields the intent allows
```

The 18+ check lives in the SQL, not only in the assistant's words. A member
under 18 can hold a profile and a complete account; the matcher excludes them
from every pool, and the assistant says so once if they ask.

## Policy per intent

| Intent     | Protected fields used            | Required fields                                 | Trust bar           |
| ---------- | -------------------------------- | ----------------------------------------------- | ------------------- |
| Marriage   | gender, practice, marital status | birth date, gender                              | 18+, email-verified |
| Friendship | none                             | birth date                                      | 18+, email-verified |
| Employment | **none**                         | birth date, at least one skill or an occupation | 18+, email-verified |
| Business   | **none**                         | birth date, industry                            | 18+, email-verified |

Employment and business matching **must not filter or rank on gender, religion
or marital status**, even though those fields are visible on a public profile.
Public visibility does not make a discriminatory ranking lawful.

## Delivery

- **On demand.** The member asks the specialist; it returns at most three
  cards.
- **Proactive.** At most one suggestion a week and three candidates, only when
  the member has a pool, a consent, and enough signal; never a passed or
  declined pair; quiet hours from the member's time zone; one surface (the
  specialist thread) with push as an opt-in.
- **Rate limits** on both paths, per member and per pair.

## What the assistant may derive

One consent covers the profile and the assistant-derived signals. The
derivation writes a fixed schema — `values`, `lifestyle`, `communication`,
`interests`, `dealbreakers`, `about_me_summary` (400 characters at most) — and
never a transcript, a quote or a free summary. It reads only conversations
between the member and an assistant (no human counterpart), and it excludes
`agent_memories.kind in ('health', 'legal', 'financial')` by default.

The member sees the result on a «ما يعرفه مساعدك عنك» page beside the memory
page, can edit any line, and can delete the whole record. Editing or deleting a
memory marks the signals stale; the next batch regenerates them. The promise to
the member is **«لا يراها عضو آخر»** — not "no human can ever see it": the
operator, the model provider and a lawful request are outside that sentence.

## Gates

1. 18+ enforced in SQL for every pool.
2. `birth_date` required before the first pool; age rendered, date never.
3. One consent, versioned, revocable; deleting the profile deletes the pools,
   the signals and the vectors, and withdraws pending requests.
4. Email-verified accounts only (`users.verified`).
5. The matcher is the only cross-member read, with a fixed projection and an
   audit row per call.
6. Blocks exclude both directions; reports go to the existing human path.
7. No protected field in employment or business filters.
8. Rate limits and no bulk endpoint; enumeration is refused.
9. Copy says «لا يراها عضو آخر», never "no human".

## Phasing

| Phase | Content                                                                                     | Exit                                         |
| ----- | ------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 0     | This spec and the three ADRs                                                                | Owner accepts                                |
| 1     | Schema, profile sections, consent, visibility, 18+ gate                                     | A member can complete a profile; no matching |
| 2     | Signal batch (profile + public activity), filters, vector rank, `wasit` with `find_matches` | Friendship suggestions behind a flag         |
| 3     | Assistant-derived signals and the visible page; marriage and work policies                  | Each pool enabled behind its own flag        |
| 4     | Requests, cards, thread opening, blocks and reports                                         | Mutual introduction end to end               |
| 5     | Proactive scheduler, re-rank and explanation, eval, cost metering                           | Measured quality and cost                    |

## Cost

| Driver                     | Assumption                       | Order of magnitude |
| -------------------------- | -------------------------------- | ------------------ |
| Weekly snapshot embeddings | 100k members, ~250 tokens each   | $2–15 / month      |
| Assistant-derived signals  | 20k active opted-in, incremental | $50–100 / month    |
| Re-rank and explanation    | 5k requests/day, 20 candidates   | $1–2k / month      |
| Storage                    | profiles, signals, vectors       | cents              |

The deterministic and embedding stages are nearly free at the margin; the LLM
re-rank is the paid stage. The free/paid boundary is configuration, not code,
so it can move after a measurement: free keeps on-demand deterministic
suggestions, paid adds proactive delivery, explanations and advanced filters.

## Open items

- The paid boundary and the free caps (measure phase 2 before fixing them).
- The model provider and the data-residency decision for derivation and
  re-rank; the processing record and the DPIA.
- Whether `about_me_summary` is generated or member-written first, then
  improved.
- The visual design of the card and the requests inbox, which the parity plan
  carries when the web surface exists.
