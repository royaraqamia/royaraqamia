# 0257. The profile is one page, and an intent is a confirmed pool

## Status

Proposed (2026-12-09). Extends [ADR-0249](0249-a-member-chooses-their-presence-wording.md)
(the member's gender is a wording choice) and applies
[ADR-0127](0127-a-hidden-member-is-a-row-nobody-lists.md) (a hidden member is not
listed). The work order is [docs/specs/matchmaking.md](../specs/matchmaking.md).

## Context

The product has one profile. It is the account card the member already edits
(`frontend/ui/account/profile-editor.tsx`) and the page other members see
(`app/u/[username]/page.tsx`) — name, handle, avatar, bio, presence. There is
no age, city, work history or marital status, because nothing needed them.

Matchmaking needs them, and it needs to know what a member is open to:
friendship, marriage, work, a business partnership. The obvious design is an
intent control on the profile ("أبحث عن: زواج / صداقة / عمل"), and the owner
refused it for a product reason that is right: a social profile never
interrogates its owner, and four checkboxes would make the app feel like a
dating form. The intent also changes over time; a column on the profile is
stale the moment life changes.

Two constraints follow. The profile has to stay one page that feels like any
social profile. And the member must not become discoverable for an intent they
never agreed to, because being listed is the exposure — not seeing a
suggestion.

## Decision

**One profile holds who the member is; a confirmed pool row holds what they are
open to; the two are never the same table.**

1. **One profile table.** `public.match_profiles` is one row per member with
   country, city, languages, birth date, gender, marital status, children,
   practice, education, occupation, industry, skills, experience, availability
   and interests. Basics stay on `public.users`. There is no intent column.
2. **Intent is inferred in conversation and confirmed once.**
   `public.match_pools (user_id, intent, state, source, confirmed_at)` is written
   by the server after the assistant states the pool and the member agrees. No
   client insert policy exists, so a pool cannot be created by a form post. A
   member may hold several pools and may pause or revoke any of them.
3. **The confirmation is a sentence, not a control.** «أفهم أنك منفتح على
   التعارف بغرض الزواج. أضيفك إلى هذه القائمة؟» A yes creates the row; a no
   creates nothing. The same thread turns it off.
4. **The profile is members-only, the basics are the crawl surface.** The
   extended profile renders for a signed-in member; the indexable HTML keeps
   name, avatar, bio and the follow controls, and the page does not carry birth
   date, practice or work history into the crawl. "Public" means visible to
   members once the member fills a field, not compulsory disclosure.
5. **Birth date is required before the first pool; only age is rendered.** The
   18+ rule is enforced in the matcher's SQL, not only in the assistant's words.
6. **Gender is `male` or `female`, and required only for marriage.** For
   friendship, employment and business it stays empty unless the member fills
   it, so nobody is forced to disclose and no third option is needed.
7. **Employment and business never filter on a protected field.** Gender,
   practice and marital status are visible on a public profile because the owner
   chose to fill them; they are not inputs to a job ranking. Public visibility
   does not make a discriminatory ranking lawful.

## Why not the alternatives

- **An intent control on the profile.** Refused by the owner and by the product:
  it turns a social profile into a form, and it freezes a decision that changes.
- **An `intent[]` column on `match_profiles`.** Rejected: it couples "who I am"
  with "what I am open to", so pausing marriage means editing the profile, and
  the consent record has nowhere to live.
- **Silent inference, no confirmation.** Rejected: a member can be listed as a
  marriage candidate, or shown to recruiters, because an assistant read a
  passing sentence. Suggestions are cheap to get wrong; discoverability is not.
- **Everything public, including religion and marital status.** Rejected: those
  are sensitive data in every market the app serves, and mandatory public
  disclosure is the one version of "public" that invites a complaint.
- **A separate matchmaking profile.** Rejected by the owner: two profiles is the
  friction the design exists to avoid, and the second one is always empty.

## Consequences

- The account card gains sections and one consent line; it does not gain a mode.
- The matcher reads pools, not profile intent, so pausing one intent is one row
  update and touches no profile data.
- The public profile page needs an auth-aware section; the crawler keeps the
  basics and never sees the sensitive fields.
- A new pool is a new intent policy in code, a confirmation line and a test.
